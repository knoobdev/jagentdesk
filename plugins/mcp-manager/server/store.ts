import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeJsonFileAtomic } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// Installed servers and each agent's "using" list, per host (ADR-0078 §2). Files under
// `<home>/mcp/`: `servers.json`, `agents.json`. No secret is ever written here: values live in
// the daemon secret store (secrets.ts).

const FieldSpecSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  kind: z.enum(["env", "header"]),
  required: z.boolean(),
  secret: z.boolean(),
  /** Header value template, `{value}` replaced (for example `Bearer {value}`). */
  format: z.string().nullable(),
});
export type FieldSpec = z.infer<typeof FieldSpecSchema>;

const LaunchSchema = z.discriminatedUnion("transport", [
  z.object({
    transport: z.literal("stdio"),
    command: z.string(),
    args: z.array(z.string()),
    /** Declared non-secret values (registry defaults). */
    env: z.record(z.string(), z.string()),
  }),
  z.object({
    transport: z.literal("remote"),
    url: z.string(),
    /** `auto` tries Streamable HTTP, then legacy SSE. */
    remoteTransport: z.enum(["streamable-http", "sse", "auto"]),
    headers: z.record(z.string(), z.string()),
  }),
]);
export type LaunchSpec = z.infer<typeof LaunchSchema>;

const CachedToolSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z
    .object({
      title: z.string().optional(),
      readOnlyHint: z.boolean().optional(),
      destructiveHint: z.boolean().optional(),
      idempotentHint: z.boolean().optional(),
      openWorldHint: z.boolean().optional(),
    })
    .optional(),
});
export type CachedTool = z.infer<typeof CachedToolSchema>;

const ServerRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  publisher: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceKind: z.enum(["registry", "link", "command", "url"]),
  official: z.boolean(),
  registryName: z.string().nullable(),
  version: z.string().nullable(),
  launch: LaunchSchema,
  fields: z.array(FieldSpecSchema),
  /** `oauth` is learned on the first 401 of a remote server. */
  authKind: z.enum(["none", "oauth", "api_key"]),
  description: z.string().nullable(),
  autoUseWhen: z.string(),
  userUseWhen: z.string().nullable(),
  tools: z.array(CachedToolSchema),
  instructions: z.string().nullable(),
  installedAt_ms: z.number(),
});
export type ServerRecord = z.infer<typeof ServerRecordSchema>;

const ServersFileSchema = z.object({ version: z.literal(1), servers: z.array(ServerRecordSchema) });
const AgentsFileSchema = z.object({
  version: z.literal(1),
  agents: z.record(z.string(), z.array(z.string())),
});

function readJson<T>(file: string, schema: z.ZodType<T>): T | null {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return schema.parse(JSON.parse(raw));
}

export class McpStore {
  private readonly servers = new Map<string, ServerRecord>();
  private readonly agents = new Map<string, string[]>();
  private writes: Promise<void> = Promise.resolve();

  constructor(readonly dir: string) {
    for (const record of readJson(this.serversFile, ServersFileSchema)?.servers ?? [])
      this.servers.set(record.id, record);
    for (const [agentId, ids] of Object.entries(
      readJson(this.agentsFile, AgentsFileSchema)?.agents ?? {},
    ))
      this.agents.set(
        agentId,
        ids.filter((id) => this.servers.has(id)),
      );
  }

  private get serversFile(): string {
    return path.join(this.dir, "servers.json");
  }
  private get agentsFile(): string {
    return path.join(this.dir, "agents.json");
  }

  /** The server's own working directory (`<home>/mcp/<id>/`). */
  serverDir(id: string): string {
    return path.join(this.dir, id);
  }

  list(): ServerRecord[] {
    return [...this.servers.values()];
  }
  get(id: string): ServerRecord | undefined {
    return this.servers.get(id);
  }
  ids(): Set<string> {
    return new Set(this.servers.keys());
  }

  put(record: ServerRecord): Promise<void> {
    this.servers.set(record.id, record);
    return this.flush();
  }

  update(id: string, patch: Partial<ServerRecord>): Promise<void> {
    const current = this.servers.get(id);
    if (!current) return Promise.resolve();
    this.servers.set(id, { ...current, ...patch });
    return this.flush();
  }

  /** Drops the server and removes it from every agent's list. */
  remove(id: string): Promise<void> {
    this.servers.delete(id);
    for (const [agentId, ids] of this.agents)
      if (ids.includes(id))
        this.agents.set(
          agentId,
          ids.filter((entry) => entry !== id),
        );
    return this.flush();
  }

  using(agentId: string): string[] {
    return (this.agents.get(agentId) ?? []).filter((id) => this.servers.has(id));
  }

  agentsUsing(id: string): string[] {
    return [...this.agents].filter(([, ids]) => ids.includes(id)).map(([agentId]) => agentId);
  }

  setUsing(agentId: string, ids: string[]): Promise<void> {
    if (ids.length) this.agents.set(agentId, ids);
    else this.agents.delete(agentId);
    return this.flush();
  }

  /** Resolves when queued writes are on disk. */
  settled(): Promise<void> {
    return this.writes;
  }

  private async writeFiles(servers: unknown, agents: unknown): Promise<void> {
    await writeJsonFileAtomic(this.serversFile, servers);
    await writeJsonFileAtomic(this.agentsFile, agents);
  }

  /** Serialized whole-file writes (temp + rename). */
  flush(): Promise<void> {
    const servers = { version: 1 as const, servers: this.list() };
    const agents = { version: 1 as const, agents: Object.fromEntries(this.agents) };
    const run = this.writes.then(() => this.writeFiles(servers, agents));
    this.writes = run.catch(() => undefined);
    return run;
  }
}
