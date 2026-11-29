import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import type { Logger } from "pino";
import type {
  SentryConnection,
  SentryConnectionInput,
  SentryOAuthApp,
  SentryOrganizationRef,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import type { SecretStore } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { oauthSecret, SentryApi, type TokenResponse } from "./api.js";
import { SentryError } from "./errors.js";
import { normalizeBaseUrl, type SentryFetch } from "./http.js";
import { REDIRECT_URI, startBrowserFlow, type StartedFlow } from "./oauth.js";
import { type ConnectionRecord, type ConnectionSecret, SentryStore } from "./store.js";

// Daemon-wide Sentry connections (spec 44.1): records and secrets on disk, live status in memory.
// Status is derived again on every start by checking each connection, which also refreshes an
// OAuth token that came due while the daemon was off.

type Status =
  | "connected"
  | "needs_organization"
  | "sign_in_again"
  | "unauthorized"
  | "unreachable"
  | "checking";

interface LiveState {
  status: Status;
  lastError: string | null;
  lastCheckedAt_ms: number | null;
}

export interface ResolvedConnection {
  record: ConnectionRecord;
  api: SentryApi;
}

export interface BrowserFlowFinished {
  flowId: string;
  connectionId: string;
  ok: boolean;
  errorCode: string | null;
  error: string | null;
  connection: SentryConnection | null;
}

export interface SentryServiceOptions {
  /** `<home>/builtin-plugins`. */
  builtinDir: string;
  secrets: SecretStore;
  logger: Logger;
  fetch?: SentryFetch;
  /** Tests: shorter flow timeout / polling. */
  flowTimeoutMs?: number;
  minPollIntervalMs?: number;
}

interface ActiveFlow {
  connectionId: string;
  flow: StartedFlow;
}

/** Scopes a read-only connection needs (ADR-0070 §2). */
export const READ_SCOPES = ["org:read", "project:read", "team:read", "member:read", "event:read"];

export class SentryService {
  private readonly store: SentryStore;
  private readonly logger: Logger;
  private readonly fetchImpl: SentryFetch;
  private readonly live = new Map<string, LiveState>();
  private readonly apis = new Map<string, SentryApi>();
  private readonly listeners = new Set<() => void>();
  private readonly flowListeners = new Set<(event: BrowserFlowFinished) => void>();
  private readonly flows = new Map<string, ActiveFlow>();
  private loaded: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly options: SentryServiceOptions) {
    this.store = new SentryStore(options.builtinDir, options.secrets);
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
    for (const { flow } of this.flows.values()) flow.cancel();
    this.flows.clear();
    this.listeners.clear();
    this.flowListeners.clear();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onFlowFinished(listener: (event: BrowserFlowFinished) => void): () => void {
    this.flowListeners.add(listener);
    return () => this.flowListeners.delete(listener);
  }

  list(): { connections: SentryConnection[]; defaultId: string | null } {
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

  connection(id: string): SentryConnection | null {
    const record = this.store.get(id);
    return record ? this.toWire(record, this.store.defaultId()) : null;
  }

  /** By id, by name (case-insensitive), or the Default connection for null/undefined. */
  resolve(idOrName?: string | null): ResolvedConnection {
    const records = this.store.list();
    if (records.length === 0) {
      throw new SentryError(
        "no_connection",
        "No Sentry connection on this host. Add one in Settings → Host → Plugins → Sentry.",
      );
    }
    let record: ConnectionRecord | undefined;
    if (idOrName) {
      const wanted = idOrName.trim().toLowerCase();
      record =
        records.find((entry) => entry.id === idOrName) ??
        records.find((entry) => entry.name.toLowerCase() === wanted) ??
        records.find((entry) => entry.organization?.slug.toLowerCase() === wanted);
      if (!record) {
        throw new SentryError(
          "no_connection",
          `No Sentry connection named "${idOrName}". Connections: ${records.map((entry) => entry.name).join(", ")}`,
        );
      }
    } else {
      const defaultId = this.store.defaultId();
      record = records.find((entry) => entry.id === defaultId) ?? records[0];
    }
    return { record, api: this.apiFor(record) };
  }

  /** As `resolve`, but the connection must have an organization. */
  resolveWithOrganization(idOrName?: string | null): ResolvedConnection {
    const resolved = this.resolve(idOrName);
    if (!resolved.record.organization) {
      throw new SentryError(
        "no_organization",
        `Choose an organization for the Sentry connection "${resolved.record.name}" first`,
      );
    }
    return resolved;
  }

  // oxlint-disable-next-line complexity
  async save(input: SentryConnectionInput): Promise<SentryConnection> {
    await this.ready();
    if (input.authMethod !== "browser" && input.authMethod !== "token") {
      throw new SentryError("invalid_input", "authMethod must be browser or token");
    }
    const url = normalizeBaseUrl(input.url);
    const name = input.name.trim();
    if (!name) throw new SentryError("invalid_input", "Name is required");
    const existing = input.id ? this.store.get(input.id) : null;
    if (input.id && !existing) throw new SentryError("not_found", "No such Sentry connection");
    const lower = name.toLowerCase();
    if (
      this.store.list().some((entry) => entry.name.toLowerCase() === lower && entry.id !== input.id)
    ) {
      throw new SentryError("invalid_input", `A connection named "${name}" exists`);
    }
    const token = input.token?.trim();
    if (input.authMethod === "token" && existing?.authMethod !== "token" && !token)
      throw new SentryError("invalid_input", "Paste the auth token");
    const credentialsChanged =
      !existing ||
      existing.url !== url ||
      existing.authMethod !== input.authMethod ||
      (input.authMethod === "token" && token !== undefined);
    const keep = existing && !credentialsChanged ? existing : null;
    const organizationSlug = input.organization?.trim();
    const organization = chosenOrganization(organizationSlug, existing, keep, url);
    const record: ConnectionRecord = {
      id: existing?.id ?? `sty_${randomBytes(6).toString("hex")}`,
      name,
      url,
      authMethod: input.authMethod,
      organization,
      regionUrl:
        organization && organization === existing?.organization ? existing.regionUrl : null,
      access: keep?.access ?? null,
      orgRole: keep?.orgRole ?? null,
      scopes: keep?.scopes ?? [],
      identity: keep?.identity ?? null,
      showPiiToAgents: input.showPiiToAgents ?? existing?.showPiiToAgents ?? false,
      createdAt_ms: existing?.createdAt_ms ?? Date.now(),
    };
    await this.store.upsert(record);
    this.apis.delete(record.id);
    if (record.authMethod === "token" && token) {
      await this.store.writeSecret(record.id, { kind: "token", token });
    } else if (existing && (existing.url !== url || existing.authMethod !== record.authMethod)) {
      // A token for another URL or method does not carry over.
      await this.store.deleteSecret(record.id);
    }
    if (!this.live.has(record.id) || credentialsChanged) this.live.set(record.id, initialState());
    this.emit();
    if (record.authMethod === "token" || (await this.store.readSecret(record.id))) {
      await this.check(record.id);
    } else {
      this.setLive(record.id, { status: "sign_in_again", lastError: null });
    }
    return this.requireWire(record.id);
  }

  async remove(id: string): Promise<void> {
    await this.ready();
    if (!this.store.get(id)) throw new SentryError("not_found", "No such Sentry connection");
    this.cancelFlowsOf(id);
    await this.store.remove(id);
    this.live.delete(id);
    this.apis.delete(id);
    this.emit();
  }

  async setDefault(id: string): Promise<void> {
    await this.ready();
    if (!this.store.get(id)) throw new SentryError("not_found", "No such Sentry connection");
    await this.store.setDefault(id);
    this.emit();
  }

  /** Scopes, user, organization access and role; updates status. Never throws for auth/network. */
  async check(id: string): Promise<SentryConnection> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SentryError("not_found", "No such Sentry connection");
    try {
      const api = this.apiFor(record);
      const me = await readIndex(api);
      let organization = record.organization;
      if (!organization) {
        const organizations = await listOrganizations(api);
        if (organizations.length === 1) organization = { ...organizations[0] };
      }
      const patch: Partial<ConnectionRecord> = { scopes: me.scopes, identity: me.identity };
      if (!organization) {
        await this.store.patch(id, { ...patch, access: null, orgRole: null });
        this.setLive(id, { status: "needs_organization", lastError: null });
        return this.requireWire(id);
      }
      const detail = (await api.call(
        { method: "GET", path: `/api/0/organizations/${encodeURIComponent(organization.slug)}/` },
        "Reading the Sentry organization",
      )) as Record<string, unknown>;
      const access = Array.isArray(detail.access)
        ? detail.access.filter((scope): scope is string => typeof scope === "string")
        : [];
      const links = (detail.links ?? {}) as Record<string, unknown>;
      await this.store.patch(id, {
        ...patch,
        organization: {
          id: String(detail.id ?? organization.id),
          slug: String(detail.slug ?? organization.slug),
          name: String(detail.name ?? organization.name),
        },
        regionUrl: regionUrlFor(record.url, links.regionUrl),
        access: access.includes("event:write") ? "can_triage" : "read_only",
        orgRole: typeof detail.orgRole === "string" ? detail.orgRole : null,
      });
      this.apis.delete(id);
      this.setLive(id, { status: "connected", lastError: null });
    } catch (error) {
      this.recordFailure(id, error);
    }
    return this.requireWire(id);
  }

  /** Organizations the connection's token can see. */
  async organizations(id: string): Promise<SentryOrganizationRef[]> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SentryError("not_found", "No such Sentry connection");
    return listOrganizations(this.apiFor(record));
  }

  // ── API Application (OAuth client) ──────────────────────────────────

  async oauthApp(rawUrl: string): Promise<SentryOAuthApp> {
    const url = normalizeBaseUrl(rawUrl);
    const app = await this.store.readApp(url);
    return {
      url,
      configured: app !== null,
      clientId: app?.clientId ?? null,
      hasClientSecret: Boolean(app?.clientSecret),
      redirectUri: REDIRECT_URI,
      applicationsUrl: `${url}/settings/account/api/applications/`,
    };
  }

  async saveOAuthApp(
    rawUrl: string,
    clientId: string,
    clientSecret: string | undefined,
  ): Promise<SentryOAuthApp> {
    const url = normalizeBaseUrl(rawUrl);
    const id = clientId.trim();
    if (!id) throw new SentryError("invalid_input", "Paste the Client ID");
    const existing = await this.store.readApp(url);
    let secret: string | null = clientSecret?.trim() || null;
    if (clientSecret === undefined)
      secret = existing?.clientId === id ? existing.clientSecret : null;
    await this.store.writeApp(url, { clientId: id, clientSecret: secret });
    return this.oauthApp(url);
  }

  async deleteOAuthApp(rawUrl: string): Promise<void> {
    await this.store.deleteApp(normalizeBaseUrl(rawUrl));
  }

  // ── Sign in with browser ───────────────────────────────────────────

  async startBrowserSignIn(id: string): Promise<{
    flowId: string;
    mode: "device" | "loopback";
    openUrl: string;
    userCode: string | null;
    expiresAt_ms: number;
  }> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SentryError("not_found", "No such Sentry connection");
    if (record.authMethod !== "browser")
      throw new SentryError("invalid_input", "This connection uses an auth token");
    const app = await this.store.readApp(record.url);
    if (!app) {
      throw new SentryError(
        "invalid_input",
        "Create a Sentry app first: register an API Application in Sentry and paste its Client ID",
      );
    }
    this.cancelFlowsOf(id);
    const flow = await startBrowserFlow({
      baseUrl: record.url,
      client: { clientId: app.clientId, clientSecret: app.clientSecret },
      fetch: this.fetchImpl,
      timeoutMs: this.options.flowTimeoutMs,
      minPollIntervalMs: this.options.minPollIntervalMs,
    });
    const flowId = randomUUID();
    this.flows.set(flowId, { connectionId: id, flow });
    this.logger.info({ connectionId: id, mode: flow.mode }, "Sentry browser sign-in started");
    void flow.result.then(
      (token) => this.finishFlow(flowId, id, app.clientId, token),
      (error: unknown) => this.failFlow(flowId, id, error),
    );
    return {
      flowId,
      mode: flow.mode,
      openUrl: flow.openUrl,
      userCode: flow.userCode,
      expiresAt_ms: flow.expiresAt_ms,
    };
  }

  cancelBrowserSignIn(flowId: string): void {
    this.flows.get(flowId)?.flow.cancel();
  }

  private cancelFlowsOf(connectionId: string): void {
    for (const [flowId, active] of this.flows) {
      if (active.connectionId === connectionId) {
        active.flow.cancel();
        this.flows.delete(flowId);
      }
    }
  }

  private async finishFlow(
    flowId: string,
    id: string,
    clientId: string,
    token: TokenResponse,
  ): Promise<void> {
    this.flows.delete(flowId);
    try {
      const record = this.store.get(id);
      if (!record) throw new SentryError("not_found", "The Sentry connection was removed");
      const secret = oauthSecret(token, clientId);
      // Verify before storing: a token that cannot read `/api/0/` is not kept.
      const probe = this.probeApi(record, secret);
      await readIndex(probe);
      await this.store.writeSecret(id, secret);
      this.apis.delete(id);
      this.logger.info({ connectionId: id }, "Sentry browser sign-in stored");
      const connection = await this.check(id);
      this.emitFlow({
        flowId,
        connectionId: id,
        ok: true,
        errorCode: null,
        error: null,
        connection,
      });
    } catch (error) {
      this.failFlow(flowId, id, error);
    }
  }

  private failFlow(flowId: string, id: string, error: unknown): void {
    this.flows.delete(flowId);
    const code = error instanceof SentryError ? error.code : "sentry_error";
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn({ connectionId: id, code }, `Sentry browser sign-in failed: ${message}`);
    this.emitFlow({
      flowId,
      connectionId: id,
      ok: false,
      errorCode: code,
      error: message,
      connection: this.connection(id),
    });
  }

  async signOut(id: string): Promise<SentryConnection> {
    await this.ready();
    const record = this.store.get(id);
    if (!record) throw new SentryError("not_found", "No such Sentry connection");
    this.cancelFlowsOf(id);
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
    if (state && state.status !== "connected" && state.status !== "needs_organization")
      this.setLive(id, { status: "connected", lastError: null });
  }

  private probeApi(record: ConnectionRecord, secret: ConnectionSecret): SentryApi {
    return new SentryApi(record.url, record.authMethod, this.fetchImpl, {
      readSecret: async () => secret,
      writeSecret: async () => undefined,
      readApp: () => this.store.readApp(record.url),
      authLost: () => undefined,
      reachability: () => undefined,
    });
  }

  private apiFor(record: ConnectionRecord): SentryApi {
    const cached = this.apis.get(record.id);
    if (
      cached &&
      cached.baseUrl === record.url &&
      cached.authMethod === record.authMethod &&
      cached.organization === (record.organization?.slug ?? null) &&
      cached.regionUrl === record.regionUrl
    )
      return cached;
    const id = record.id;
    const api = new SentryApi(
      record.url,
      record.authMethod,
      this.fetchImpl,
      {
        readSecret: () => this.store.readSecret(id),
        writeSecret: (secret) => this.store.writeSecret(id, secret),
        readApp: () => this.store.readApp(record.url),
        authLost: (code, message) => this.setLive(id, { status: code, lastError: message }),
        reachability: (reachable, message) => {
          const state = this.live.get(id);
          if (!reachable) this.setLive(id, { status: "unreachable", lastError: message });
          else if (state?.status === "unreachable")
            this.setLive(id, { status: "checking", lastError: null });
        },
      },
      record.organization?.slug ?? null,
      record.regionUrl,
    );
    this.apis.set(id, api);
    return api;
  }

  private recordFailure(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof SentryError ? error.code : "sentry_error";
    const status = FAILURE_STATUS[code] ?? this.live.get(id)?.status ?? "unreachable";
    this.setLive(id, {
      status: status === "checking" ? "unreachable" : status,
      lastError: message,
    });
    this.logger.warn({ connectionId: id, code }, `Sentry check failed: ${message}`);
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

  private emitFlow(event: BrowserFlowFinished): void {
    if (this.disposed) return;
    for (const listener of this.flowListeners) listener(event);
  }

  private requireWire(id: string): SentryConnection {
    const wire = this.connection(id);
    if (!wire) throw new SentryError("not_found", "No such Sentry connection");
    return wire;
  }

  private toWire(record: ConnectionRecord, defaultId: string | null): SentryConnection {
    const state = this.live.get(record.id) ?? initialState();
    return {
      id: record.id,
      name: record.name,
      url: record.url,
      authMethod: record.authMethod,
      organization: record.organization,
      access: record.access,
      canTriage: record.access === "can_triage",
      orgRole: record.orgRole,
      scopes: record.scopes,
      status: state.status,
      isDefault: record.id === defaultId,
      identity: record.identity,
      showPiiToAgents: record.showPiiToAgents,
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
  no_organization: "needs_organization",
};

function initialState(): LiveState {
  return { status: "checking", lastError: null, lastCheckedAt_ms: null };
}

/** `GET /api/0/`: scopes stored on the token and the user it belongs to. */
async function readIndex(api: SentryApi): Promise<{ scopes: string[]; identity: string | null }> {
  const body = (await api.call(
    { method: "GET", path: "/api/0/" },
    "Reading the Sentry token",
  )) as Record<string, unknown> | null;
  const auth = (body?.auth ?? null) as { scopes?: unknown } | null;
  const user = (body?.user ?? null) as Record<string, unknown> | null;
  if (!auth && !user) {
    // `/api/0/` answers anonymous requests too; no auth means Sentry ignored the token.
    throw new SentryError("unauthorized", "Unauthorized: Sentry did not accept the token");
  }
  const scopes = Array.isArray(auth?.scopes)
    ? auth.scopes.filter((scope): scope is string => typeof scope === "string").sort()
    : [];
  const identity =
    (typeof user?.email === "string" && user.email) ||
    (typeof user?.username === "string" && user.username) ||
    (typeof user?.name === "string" && user.name) ||
    null;
  return { scopes, identity };
}

async function listOrganizations(api: SentryApi): Promise<SentryOrganizationRef[]> {
  const body = await api.call(
    { method: "GET", path: "/api/0/organizations/", query: { member: 1 } },
    "Listing Sentry organizations",
  );
  if (!Array.isArray(body)) return [];
  return body
    .map((entry) => entry as Record<string, unknown>)
    .filter((entry) => typeof entry.slug === "string")
    .map((entry) => ({
      id: String(entry.id ?? ""),
      slug: String(entry.slug),
      name: typeof entry.name === "string" ? entry.name : String(entry.slug),
    }));
}

/** The organization a save keeps or picks: a slug sets it, "" clears it, undefined keeps it. */
function chosenOrganization(
  slug: string | undefined,
  existing: ConnectionRecord | null,
  keep: ConnectionRecord | null,
  url: string,
): ConnectionRecord["organization"] {
  if (slug === "") return null;
  if (slug !== undefined) {
    if (existing?.organization?.slug === slug) return existing.organization;
    return { id: "", slug, name: slug };
  }
  if (keep) return keep.organization;
  return existing?.url === url ? existing.organization : null;
}

/** sentry.io serves organization routes from the organization's region (`us.sentry.io`). */
function regionUrlFor(baseUrl: string, regionUrl: unknown): string | null {
  if (typeof regionUrl !== "string" || !regionUrl) return null;
  try {
    const region = new URL(regionUrl);
    if (baseUrl !== "https://sentry.io" || !region.hostname.endsWith(".sentry.io")) return null;
    return region.origin === baseUrl ? null : region.origin;
  } catch {
    return null;
  }
}

/** Throws `read_only` unless the connection may triage. */
export function requireTriage(record: ConnectionRecord): void {
  if (record.access !== "can_triage") {
    throw new SentryError(
      "read_only",
      `The Sentry connection "${record.name}" is ${record.access === "read_only" ? "Read only" : "not checked yet"}; triage needs event:write and a role that allows it`,
    );
  }
}
