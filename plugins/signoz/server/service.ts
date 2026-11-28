import { randomBytes } from "node:crypto";
import path from "node:path";
import type { Logger } from "pino";
import type {
  SignozConnection,
  SignozConnectionInput,
} from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { SecretStore } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { browserSecret, readIdentity, SignozApi, type TokenPair } from "./api.js";
import { SignozError } from "./errors.js";
import { normalizeBaseUrl, type SignozFetch, signozRequest } from "./http.js";
import { readVersion } from "./ops.js";
import { type ConnectionRecord, SignozStore } from "./store.js";

// Daemon-wide SigNoz connections (spec 43.1): records and secrets on disk, live status in
// memory. Status is derived again on every start by checking each connection, which also
// rotates a browser session whose access token aged past the rotation interval while the
// daemon was off.

type Status = "connected" | "sign_in_again" | "unauthorized" | "unreachable" | "checking";

interface LiveState {
  status: Status;
  lastError: string | null;
  lastCheckedAt_ms: number | null;
}

export interface ResolvedConnection {
  record: ConnectionRecord;
  api: SignozApi;
}

export interface SignozServiceOptions {
  /** `<home>/builtin-plugins`. */
  builtinDir: string;
  secrets: SecretStore;
  logger: Logger;
  fetch?: SignozFetch;
}

export class SignozService {
  private readonly store: SignozStore;
  private readonly logger: Logger;
  private readonly fetchImpl: SignozFetch;
  private readonly live = new Map<string, LiveState>();
  private readonly apis = new Map<string, SignozApi>();
  private readonly listeners = new Set<() => void>();
  private loaded: Promise<void> | null = null;
  private disposed = false;

  constructor(options: SignozServiceOptions) {
    this.store = new SignozStore(options.builtinDir, options.secrets);
    this.logger = options.logger;
    this.fetchImpl = options.fetch ?? fetch;
  }

  static builtinDir(home: string): string {
    return path.join(home, "builtin-plugins");
  }

  /** Loads records once; checks every connection in the background. */
  initialize(): Promise<void> {
    if (!this.loaded) {
      this.loaded = this.store.load().then(() => {
        for (const record of this.store.list()) this.live.set(record.id, initialState());
        for (const record of this.store.list()) void this.check(record.id).catch(() => undefined);
        return undefined;
      });
    }
    return this.loaded;
  }

  ready(): Promise<void> {
    return this.loaded ?? this.initialize();
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): { connections: SignozConnection[]; defaultId: string | null } {
    const defaultId = this.store.defaultId();
    return {
      connections: this.store.list().map((record) => this.toWire(record, defaultId)),
      defaultId,
    };
  }

  /** Records only (agent tools and launch hints read them synchronously). */
  records(): ConnectionRecord[] {
    return this.store.list();
  }

  status(id: string): Status | null {
    return this.live.get(id)?.status ?? null;
  }

  connection(id: string): SignozConnection | null {
    const record = this.store.get(id);
    return record ? this.toWire(record, this.store.defaultId()) : null;
  }

  /** By id, by name (case-insensitive), or the Default connection for null/undefined. */
  resolve(idOrName?: string | null): ResolvedConnection {
    const records = this.store.list();
    if (records.length === 0) {
      throw new SignozError(
        "no_connection",
        "No SigNoz connection on this host. Add one in Settings → SigNoz.",
      );
    }
    let record: ConnectionRecord | undefined;
    if (idOrName) {
      const wanted = idOrName.trim().toLowerCase();
      record =
        records.find((entry) => entry.id === idOrName) ??
        records.find((entry) => entry.name.toLowerCase() === wanted);
      if (!record) {
        throw new SignozError(
          "no_connection",
          `No SigNoz connection named "${idOrName}". Connections: ${records.map((entry) => entry.name).join(", ")}`,
        );
      }
    } else {
      const defaultId = this.store.defaultId();
      record = records.find((entry) => entry.id === defaultId) ?? records[0];
    }
    return { record, api: this.apiFor(record) };
  }

  async save(input: SignozConnectionInput): Promise<SignozConnection> {
    await this.ready();
    const { record, existing, credentialsChanged } = this.prepareSave(input);
    const { id, authMethod, url } = record;
    await this.store.upsert(record);
    this.apis.delete(id);
    if (authMethod === "api_key" && input.apiKey !== undefined) {
      await this.store.writeSecret(id, { kind: "api_key", apiKey: input.apiKey.trim() });
    } else if (existing && (existing.url !== url || existing.authMethod !== authMethod)) {
      // A session or key for another URL or method does not carry over.
      await this.store.deleteSecret(id);
    }
    if (!this.live.has(id) || credentialsChanged) this.live.set(id, initialState());
    this.emit();
    if (authMethod === "api_key") {
      await this.check(id);
    } else if (credentialsChanged) {
      this.setLive(id, { status: "sign_in_again", lastError: null });
      void this.refreshVersion(record);
    }
    return this.requireWire(id);
  }

  private prepareSave(input: SignozConnectionInput): {
    record: ConnectionRecord;
    existing: ConnectionRecord | null;
    credentialsChanged: boolean;
  } {
    const { authMethod, url, name, existing } = this.validateSave(input);
    const credentialsChanged =
      !existing ||
      existing.url !== url ||
      existing.authMethod !== authMethod ||
      (authMethod === "api_key" && input.apiKey !== undefined);
    const keep = existing && !credentialsChanged ? existing : null;
    return {
      existing,
      credentialsChanged,
      record: {
        id: existing?.id ?? `sgz_${randomBytes(6).toString("hex")}`,
        name,
        url,
        authMethod,
        role: keep?.role ?? null,
        identity: keep?.identity ?? null,
        version: existing?.url === url ? existing.version : null,
        createdAt_ms: existing?.createdAt_ms ?? Date.now(),
      },
    };
  }

  private validateSave(input: SignozConnectionInput): {
    authMethod: "browser" | "api_key";
    url: string;
    name: string;
    existing: ConnectionRecord | null;
  } {
    if (input.authMethod !== "api_key" && input.authMethod !== "browser") {
      throw new SignozError("invalid_input", "authMethod must be browser or api_key");
    }
    const url = normalizeBaseUrl(input.url);
    const name = input.name.trim();
    if (!name) throw new SignozError("invalid_input", "Name is required");
    const existing = input.id ? this.store.get(input.id) : null;
    if (input.id && !existing) throw new SignozError("not_found", "No such SigNoz connection");
    const lower = name.toLowerCase();
    const taken = this.store
      .list()
      .some((entry) => entry.name.toLowerCase() === lower && entry.id !== input.id);
    if (taken) throw new SignozError("invalid_input", `A connection named "${name}" exists`);
    const needsKey = input.authMethod === "api_key" && existing?.authMethod !== "api_key";
    if (needsKey && !input.apiKey?.trim())
      throw new SignozError("invalid_input", "Paste the API key");
    return { authMethod: input.authMethod, url, name, existing };
  }

  private async refreshVersion(record: ConnectionRecord): Promise<void> {
    try {
      const version = await readVersion(this.apiFor(record));
      if (version) await this.store.patch(record.id, { version });
      this.emit();
    } catch {
      // Shown again on the next check.
    }
  }

  async remove(id: string): Promise<void> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SignozError("not_found", "No such SigNoz connection");
    if (record.authMethod === "browser") await this.endRemoteSession(record);
    await this.store.remove(id);
    this.live.delete(id);
    this.apis.delete(id);
    this.emit();
  }

  async setDefault(id: string): Promise<void> {
    await this.ready();
    if (!this.store.get(id)) throw new SignozError("not_found", "No such SigNoz connection");
    await this.store.setDefault(id);
    this.emit();
  }

  /** Version, identity and role; updates status. Never throws for auth/network failures. */
  async check(id: string): Promise<SignozConnection> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SignozError("not_found", "No such SigNoz connection");
    const api = this.apiFor(record);
    try {
      const version = await readVersion(api);
      const identity = await readIdentity(api);
      await this.store.patch(id, { role: identity.role, identity: identity.identity, version });
      this.setLive(id, { status: "connected", lastError: null });
    } catch (error) {
      this.recordFailure(id, error);
    }
    return this.requireWire(id);
  }

  /** Stores the pair the desktop extracted after the SigNoz login page signed in. */
  async completeBrowserSignIn(id: string, pair: TokenPair): Promise<SignozConnection> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SignozError("not_found", "No such SigNoz connection");
    if (record.authMethod !== "browser") {
      throw new SignozError("invalid_input", "This connection uses an API key");
    }
    // Verify before storing: a pair that cannot read the user is not kept.
    const probe = new SignozApi(record.url, "browser", this.fetchImpl, {
      readSecret: async () => browserSecret(pair),
      writeSecret: async () => undefined,
      authLost: () => undefined,
      reachability: () => undefined,
    });
    const identity = await readIdentity(probe);
    const version = await readVersion(probe);
    await this.store.writeSecret(id, browserSecret(pair));
    await this.store.patch(id, { role: identity.role, identity: identity.identity, version });
    this.apis.delete(id);
    this.setLive(id, { status: "connected", lastError: null });
    this.logger.info({ connectionId: id, role: identity.role }, "SigNoz browser sign-in stored");
    return this.requireWire(id);
  }

  async signOut(id: string): Promise<SignozConnection> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SignozError("not_found", "No such SigNoz connection");
    if (record.authMethod === "browser") await this.endRemoteSession(record);
    await this.store.deleteSecret(id);
    this.apis.delete(id);
    this.setLive(id, {
      status: record.authMethod === "browser" ? "sign_in_again" : "unauthorized",
      lastError: null,
    });
    return this.requireWire(id);
  }

  /** Marks the outcome of a data call made outside `check` (tools, cockpit). */
  noteSuccess(id: string): void {
    const state = this.live.get(id);
    if (state && state.status !== "connected")
      this.setLive(id, { status: "connected", lastError: null });
  }

  private async endRemoteSession(record: ConnectionRecord): Promise<void> {
    const secret = await this.store.readSecret(record.id);
    if (secret?.kind !== "browser") return;
    try {
      await signozRequest(this.fetchImpl, record.url, {
        method: "DELETE",
        path: "/api/v2/sessions",
        headers: { Authorization: `Bearer ${secret.accessToken}` },
        timeoutMs: 5_000,
      });
    } catch {
      // Best effort: the local tokens are dropped either way.
    }
  }

  private apiFor(record: ConnectionRecord): SignozApi {
    const cached = this.apis.get(record.id);
    if (cached && cached.baseUrl === record.url && cached.authMethod === record.authMethod)
      return cached;
    const id = record.id;
    const api = new SignozApi(record.url, record.authMethod, this.fetchImpl, {
      readSecret: () => this.store.readSecret(id),
      writeSecret: (secret) => this.store.writeSecret(id, secret),
      authLost: (code, message) => this.setLive(id, { status: code, lastError: message }),
      reachability: (reachable, message) => {
        const state = this.live.get(id);
        if (!reachable) this.setLive(id, { status: "unreachable", lastError: message });
        else if (state?.status === "unreachable")
          this.setLive(id, { status: "checking", lastError: null });
      },
    });
    this.apis.set(id, api);
    return api;
  }

  private recordFailure(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof SignozError ? error.code : "signoz_error";
    const status = FAILURE_STATUS[code] ?? this.live.get(id)?.status ?? "unreachable";
    this.setLive(id, {
      status: status === "checking" ? "unreachable" : status,
      lastError: message,
    });
    this.logger.warn({ connectionId: id, code }, `SigNoz check failed: ${message}`);
  }

  private setLive(id: string, patch: { status: Status; lastError: string | null }): void {
    if (!this.store.get(id)) return;
    const previous = this.live.get(id);
    const next: LiveState = { ...patch, lastCheckedAt_ms: Date.now() };
    this.live.set(id, next);
    if (previous?.status !== next.status || previous?.lastError !== next.lastError) this.emit();
  }

  private emit(): void {
    if (this.disposed) return;
    for (const listener of this.listeners) listener();
  }

  private requireWire(id: string): SignozConnection {
    const wire = this.connection(id);
    if (!wire) throw new SignozError("not_found", "No such SigNoz connection");
    return wire;
  }

  private toWire(record: ConnectionRecord, defaultId: string | null): SignozConnection {
    const state = this.live.get(record.id) ?? initialState();
    return {
      id: record.id,
      name: record.name,
      url: record.url,
      authMethod: record.authMethod,
      role: record.role,
      canWrite: record.role === "editor" || record.role === "admin",
      status: state.status,
      isDefault: record.id === defaultId,
      identity: record.identity,
      version: record.version,
      lastError: state.lastError,
      lastCheckedAt_ms: state.lastCheckedAt_ms,
      createdAt_ms: record.createdAt_ms,
    };
  }
}

const FAILURE_STATUS: Partial<Record<string, Status>> = {
  sign_in_again: "sign_in_again",
  unauthorized: "unauthorized",
  unreachable: "unreachable",
};

function initialState(): LiveState {
  return { status: "checking", lastError: null, lastCheckedAt_ms: null };
}

export function requireWrite(record: ConnectionRecord): void {
  if (record.role !== "editor" && record.role !== "admin") {
    throw new SignozError(
      "read_only",
      `The SigNoz account of "${record.name}" is ${record.role ?? "not checked yet"}; this needs an Editor or Admin account`,
    );
  }
}
