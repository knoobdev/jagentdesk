import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  type SecretStore,
  writeJsonFileAtomic,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// Connection records live in <home>/builtin-plugins/sentry/connections.json (no secrets). The
// token set of each connection is one entry `sentry.<id>` in the daemon's encrypted built-in
// secret store, written whole so a refresh never leaves half a pair on disk. The API Application
// of each Sentry URL (Client ID + optional secret) is `sentry.app.<sha256(url)[:16]>`.

export const ConnectionRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  authMethod: z.enum(["browser", "token"]),
  organization: z.object({ id: z.string(), slug: z.string(), name: z.string() }).nullable(),
  /** Origin for organization routes (sentry.io region URL); null = `url`. */
  regionUrl: z.string().nullable(),
  access: z.enum(["read_only", "can_triage"]).nullable(),
  orgRole: z.string().nullable(),
  scopes: z.array(z.string()),
  identity: z.string().nullable(),
  showPiiToAgents: z.boolean(),
  createdAt_ms: z.number(),
});
export type ConnectionRecord = z.infer<typeof ConnectionRecordSchema>;

const FileSchema = z.object({
  version: z.literal(1),
  defaultId: z.string().nullable(),
  connections: z.array(ConnectionRecordSchema),
});
type StoreFile = z.infer<typeof FileSchema>;

export const SecretSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("oauth"),
    accessToken: z.string(),
    refreshToken: z.string().nullable(),
    /** Null when Sentry issued a token without expiry. */
    expiresAt_ms: z.number().nullable(),
    /** The Client ID the token was issued to (refresh needs it). */
    clientId: z.string(),
  }),
  z.object({ kind: z.literal("token"), token: z.string() }),
]);
export type ConnectionSecret = z.infer<typeof SecretSchema>;

export const AppSecretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string().nullable(),
});
export type AppSecret = z.infer<typeof AppSecretSchema>;

export class SentryStore {
  private readonly file: string;
  private state: StoreFile = { version: 1, defaultId: null, connections: [] };
  private writes: Promise<void> = Promise.resolve();

  constructor(
    builtinDir: string,
    private readonly secrets: SecretStore,
  ) {
    this.file = path.join(builtinDir, "sentry", "connections.json");
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8")) as unknown;
      const parsed = FileSchema.safeParse(raw);
      if (parsed.success) this.state = parsed.data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  list(): ConnectionRecord[] {
    return this.state.connections.map((record) => structuredClone(record));
  }

  get(id: string): ConnectionRecord | null {
    const found = this.state.connections.find((record) => record.id === id);
    return found ? structuredClone(found) : null;
  }

  defaultId(): string | null {
    const { defaultId, connections } = this.state;
    if (defaultId && connections.some((record) => record.id === defaultId)) return defaultId;
    return connections[0]?.id ?? null;
  }

  async upsert(record: ConnectionRecord): Promise<void> {
    const index = this.state.connections.findIndex((entry) => entry.id === record.id);
    const connections = [...this.state.connections];
    if (index >= 0) connections[index] = record;
    else connections.push(record);
    this.state = { ...this.state, connections };
    await this.persist();
  }

  async patch(id: string, patch: Partial<Omit<ConnectionRecord, "id">>): Promise<void> {
    const current = this.get(id);
    if (!current) return;
    await this.upsert({ ...current, ...patch });
  }

  async remove(id: string): Promise<void> {
    this.state = {
      ...this.state,
      connections: this.state.connections.filter((record) => record.id !== id),
      defaultId: this.state.defaultId === id ? null : this.state.defaultId,
    };
    await this.persist();
    await this.secrets.delete(secretKey(id));
  }

  async setDefault(id: string): Promise<void> {
    this.state = { ...this.state, defaultId: id };
    await this.persist();
  }

  async readSecret(id: string): Promise<ConnectionSecret | null> {
    return parseSecret(await this.secrets.get(secretKey(id)), SecretSchema);
  }

  async writeSecret(id: string, secret: ConnectionSecret): Promise<void> {
    await this.secrets.set(secretKey(id), JSON.stringify(secret));
  }

  async deleteSecret(id: string): Promise<void> {
    await this.secrets.delete(secretKey(id));
  }

  async readApp(url: string): Promise<AppSecret | null> {
    return parseSecret(await this.secrets.get(appKey(url)), AppSecretSchema);
  }

  async writeApp(url: string, app: AppSecret): Promise<void> {
    await this.secrets.set(appKey(url), JSON.stringify(app));
  }

  async deleteApp(url: string): Promise<void> {
    await this.secrets.delete(appKey(url));
  }

  private persist(): Promise<void> {
    const snapshot = this.state;
    this.writes = this.writes.then(() => writeJsonFileAtomic(this.file, snapshot));
    return this.writes;
  }
}

function parseSecret<T>(raw: string | null, schema: z.ZodType<T>): T | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function secretKey(id: string): string {
  return `sentry.${id}`;
}

function appKey(url: string): string {
  return `sentry.app.${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;
}
