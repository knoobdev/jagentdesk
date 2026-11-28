import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  type SecretStore,
  writeJsonFileAtomic,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// Connection records live in <home>/builtin-plugins/signoz/connections.json (no secrets). The
// token pair or API key of each connection is one entry `signoz.<id>` in the daemon's encrypted
// built-in secret store, written whole so a rotation never leaves half a pair on disk.

export const ConnectionRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  authMethod: z.enum(["browser", "api_key"]),
  role: z.enum(["viewer", "editor", "admin"]).nullable(),
  identity: z.string().nullable(),
  version: z.string().nullable(),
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
    kind: z.literal("browser"),
    accessToken: z.string(),
    refreshToken: z.string(),
    /** When SigNoz asks for a rotation (`expiresIn` of the last sign-in or rotation). */
    rotateAt_ms: z.number(),
  }),
  z.object({ kind: z.literal("api_key"), apiKey: z.string() }),
]);
export type ConnectionSecret = z.infer<typeof SecretSchema>;

export class SignozStore {
  private readonly file: string;
  private state: StoreFile = { version: 1, defaultId: null, connections: [] };
  private writes: Promise<void> = Promise.resolve();

  constructor(
    builtinDir: string,
    private readonly secrets: SecretStore,
  ) {
    this.file = path.join(builtinDir, "signoz", "connections.json");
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
    return this.state.connections.map((record) => ({ ...record }));
  }

  get(id: string): ConnectionRecord | null {
    const found = this.state.connections.find((record) => record.id === id);
    return found ? { ...found } : null;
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
    const raw = await this.secrets.get(secretKey(id));
    if (!raw) return null;
    try {
      const parsed = SecretSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async writeSecret(id: string, secret: ConnectionSecret): Promise<void> {
    await this.secrets.set(secretKey(id), JSON.stringify(secret));
  }

  async deleteSecret(id: string): Promise<void> {
    await this.secrets.delete(secretKey(id));
  }

  private persist(): Promise<void> {
    const snapshot = this.state;
    this.writes = this.writes.then(() => writeJsonFileAtomic(this.file, snapshot));
    return this.writes;
  }
}

function secretKey(id: string): string {
  return `signoz.${id}`;
}
