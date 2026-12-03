// MCP servers a built-in ships with (spec 46, spec 48.4). A feature registers one while it is on
// (FigCraft's `figcraft-cli mcp --headless`); MCP Manager lists it as a built-in server whose
// command cannot be edited and gives its tools (`mcp__<id>__<tool>`) to every agent. The feature
// owns the processes: it decides how many run (FigCraft: one per agent, confined to the agent's
// workspace, stopped after five idle minutes). Features never import each other, so this
// registry is the core-declared meeting point. One registry per daemon, keyed by its config.
// FigCraft also registers `figma` (ADR-0086 §2b): Figma's Remote MCP proxied through its own
// Codex transport, so agents of every provider get the same Figma tools.

export interface PluginMcpTool {
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface PluginMcpCallResult {
  content: unknown[];
  structuredContent?: unknown;
  isError?: boolean;
}

export interface PluginMcpServer {
  /** Stable id; tools reach agents as `mcp__<id>__<tool>`. */
  id: string;
  name: string;
  /** The built-in that ships it. */
  pluginId: string;
  description: string;
  /** The command shown in MCP Manager (read-only). */
  command: string;
  /** When an agent should use it, for the agent's instructions. */
  useWhen: string;
  /**
   * Risky tools (not read-only by their annotations or name) go through MCP Manager's permission
   * card first, as installed servers' do (spec 46.5). FigCraft's `figma` proxy sets it: its tools
   * change real Figma files.
   */
  askBeforeRiskyCalls?: boolean;
  tools(): PluginMcpTool[];
  /** `running` while at least one process is up, else `stopped`. */
  status(): { status: string; processes: number; lastError: string | null };
  callTool(input: {
    agentId: string;
    cwd: string | null;
    tool: string;
    args: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<PluginMcpCallResult>;
}

export class PluginMcpServers {
  private readonly servers = new Map<string, PluginMcpServer>();
  private readonly listeners = new Set<() => void>();

  /** Registers a server; the returned function removes it. */
  register(server: PluginMcpServer): () => void {
    this.servers.set(server.id, server);
    this.emit();
    return () => {
      if (this.servers.get(server.id) === server) {
        this.servers.delete(server.id);
        this.emit();
      }
    };
  }

  list(): PluginMcpServer[] {
    return [...this.servers.values()];
  }

  get(id: string): PluginMcpServer | undefined {
    return this.servers.get(id);
  }

  /** Tools changed (a server registered, left, or learned its tool list). */
  changed(): void {
    this.emit();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

const registries = new WeakMap<object, PluginMcpServers>();

/** The daemon's registry; `services.config` identifies the daemon (several run in one test). */
export function pluginMcpServers(services: { config: object }): PluginMcpServers {
  let registry = registries.get(services.config);
  if (!registry) {
    registry = new PluginMcpServers();
    registries.set(services.config, registry);
  }
  return registry;
}
