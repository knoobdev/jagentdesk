import { createHash } from "node:crypto";
import type { JsonValue } from "@jagentdesk/protocol/agent-types";
import type {
  ProviderCatalog,
  ProviderCatalogOptions,
  ProviderCatalogRefreshMode,
  ProviderCommand,
  ProviderConfigState,
  ProviderError,
  ProviderMode,
  ProviderNotice,
  ProviderPersistence,
  ProviderRegistration,
  ProviderTimelineItem,
  ProviderToolCallDetail,
} from "./provider.js";
import { createAcpProviderConnection } from "./acp-internal/connection.js";

interface RunAcpProviderBaseOptions {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  catalogRefresh?: ProviderCatalogRefreshMode;
  acpOptions?: AcpOptions;
  transformers?: readonly AcpTransformer[];
}

export type RunAcpProviderOptions = RunAcpProviderBaseOptions &
  (
    | { command: readonly [string, ...string[]]; connector?: never }
    | { connector: AcpConnector; command?: never }
  );

export type AcpStreamMessage =
  | { jsonrpc: "2.0"; id: string | number | null; method: string; params?: unknown }
  | { jsonrpc: "2.0"; method: string; params?: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | {
      jsonrpc: "2.0";
      id: string | number | null;
      error: { code: number; message: string; data?: unknown };
    };

export interface AcpStream {
  writable: WritableStream<AcpStreamMessage>;
  readable: ReadableStream<AcpStreamMessage>;
}

export type AcpConnector = () => AcpStream | Promise<AcpStream>;

export interface AcpOptions {
  deferTurnOnRunningTools?: {
    settleDelayMs?: number;
    quietLimitMs?: number;
    keepsTurnOpen?: (toolCall: AcpToolCallSnapshot) => boolean;
  };

  /** Global discovery returns an empty catalog without spawning a process or opening a session. */
  workspaceOnlyCatalog?: boolean;
  /**
   * For an agent that lists thinking options only for the selected model: discovery selects each
   * model in turn and records the thinking options the agent lists for it, or none.
   */
  perModelThinkingOptions?: boolean;
  /** Publish session readiness after this much quiet time following replayed history. */
  loadReplayQuietPeriodMs?: number;
  /**
   * Predicate deciding whether a tool call belongs in the session's timeline, asked once per call
   * on its first update. An excluded call still backs permission requests, but adds no timeline
   * row, does not end the streamed message, does not clear `lastAssistantMessage`, and does not
   * keep the turn open. Defaults to all tool calls.
   */
  includeToolCall?: (toolCall: AcpToolCallSnapshot) => boolean;
  autoAcceptMode?: {
    mode: Omit<ProviderMode, "isUnattended">;
    nativeMode: string;
    default?: boolean;
  };
  protocol?: "auto" | "v1";
  startupTimeoutMs?: number;
  /** How long Stop waits for an in-flight prompt to settle after `session/cancel` before retiring the process. Defaults to 10_000ms. */
  interruptGraceMs?: number;
  /** How long forced process termination waits after SIGTERM before sending SIGKILL. Defaults to 2_000ms. */
  interruptKillGraceMs?: number;
  waitForInitialCommands?: boolean;
  initialCommandsTimeoutMs?: number;
}

export interface AcpContext {
  sessionId: string;
}

export interface AcpTurnEndContext extends AcpContext {
  /** The ACP `stopReason` of the reply. */
  stopReason: string;
  /**
   * Text of the assistant message that ended the reply. Absent when a tool call, tool call update,
   * thought or plan came after the last message, or when the reply had no message.
   */
  lastAssistantMessage?: string;
}

export interface AcpConfigAccess {
  read(): Promise<Readonly<Record<string, JsonValue>>>;
  set(id: string, value: JsonValue): Promise<void>;
}

export type AcpRequest = (method: string, params: JsonValue) => Promise<JsonValue>;

export interface AcpDiscoveryContext extends AcpContext {
  config: AcpConfigAccess;
  request: AcpRequest;
}

export interface AcpConfigureContext extends AcpContext {
  catalog(): ProviderCatalog;
  apply(change: AcpConfigChange): Promise<void>;
  config: AcpConfigAccess;
  request: AcpRequest;
}

export type AcpConfigChange =
  | { target: "model"; value: string | null }
  | { target: "mode"; value: string | null }
  | { target: "thinking"; value: string | null }
  | { target: "setting"; id: string; value: JsonValue };

export interface AcpToolCallSnapshot {
  id: string;
  name?: string;
  title: string;
  kind?: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  /** The call's ACP `rawInput`. */
  input: JsonValue;
  /** The call's ACP `rawOutput`. */
  output: JsonValue;
  /** The call's ACP `content` blocks. An update that sends `content` replaces them. */
  content?: JsonValue;
  locations: readonly string[];
  /** The row JAgentDesk shows. Without it, JAgentDesk builds the standard row for the call's ACP `kind`. */
  detail?: ProviderToolCallDetail;
}

export type AcpVendorUpdate =
  | { type: "commands"; commands: readonly ProviderCommand[] }
  | { type: "config"; config: ProviderConfigState }
  | { type: "timeline"; item: ProviderTimelineItem }
  | { type: "notice"; notice: ProviderNotice };

export interface AcpTransformer {
  /** Decode an older saved session and supply extension metadata for session/new or session/load. */
  sessionOpen?(context: {
    persistence?: ProviderPersistence;
    systemPrompt?: string;
    agentMetadata: JsonValue;
  }): { sessionId?: string; metadata?: Readonly<Record<string, JsonValue>> };

  discover?(
    catalog: ProviderCatalog,
    context: AcpDiscoveryContext,
  ): Promise<ProviderCatalog> | ProviderCatalog;
  configure?(change: AcpConfigChange, context: AcpConfigureContext): Promise<"handled" | "pass">;
  /** Rewrites every session config snapshot before JAgentDesk sees it. */
  config?(state: ProviderConfigState, context: AcpContext): ProviderConfigState;
  /** Rewrites each advertised ACP slash command before JAgentDesk sees it. */
  command?(command: ProviderCommand, context: AcpContext): ProviderCommand;
  notification?(
    notification: { method: string; params: JsonValue },
    context: AcpContext,
  ): AcpVendorUpdate | readonly AcpVendorUpdate[] | null;
  /** Rewrites each update of a tool call, merged with the call's earlier updates. */
  toolCall?(
    toolCall: AcpToolCallSnapshot,
    context: AcpContext & {
      mcpServerNames?: readonly string[];
      /** The call as JAgentDesk last presented it, after every transformer. Absent on its first update. */
      previous?: AcpToolCallSnapshot;
    },
  ): AcpToolCallSnapshot;
  /**
   * Inspects an agent reply that resolved without being canceled, before JAgentDesk accepts it.
   * Return `{ state: "failed", error }` to report it as a failure. It can run more than once
   * in a turn, so keep it free of side effects.
   */
  turnEnd?(
    context: AcpTurnEndContext,
  ): { state: "failed"; error: ProviderError } | null | undefined;
}

function buildDefaultAcpCatalogCacheKey(options: ProviderCatalogOptions): string {
  if (!options.launch) return "acp:connector";
  const env = Object.entries(options.launch.env).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256")
    .update(JSON.stringify(["acp:global/1", options.launch.command, options.launch.args, env]))
    .digest("hex");
}

export function runAcpProvider(options: RunAcpProviderOptions): ProviderRegistration {
  const hasCommand = options.command !== undefined;
  const hasConnector = options.connector !== undefined;
  if (hasCommand === hasConnector) {
    throw new Error("ACP provider requires exactly one command or SDK connector");
  }
  if (options.command && (options.command.length === 0 || options.command[0].trim().length === 0)) {
    throw new Error("ACP provider command must contain an executable");
  }
  const workspaceOnlyCatalog = options.acpOptions?.workspaceOnlyCatalog === true;
  return {
    id: options.id,
    label: options.label,
    description: options.description,
    icon: options.icon,
    command: options.command,
    catalogRefresh: options.catalogRefresh ?? "on_demand",
    ...(workspaceOnlyCatalog
      ? {}
      : {
          async getCatalogCacheKey(catalogOptions) {
            return buildDefaultAcpCatalogCacheKey(catalogOptions);
          },
        }),
    // Each command-based session spawns its own process, so it can run behind that session's wrap.
    ...(hasCommand ? { launchWrap: true } : {}),
    connect(request) {
      return createAcpProviderConnection(options, request);
    },
  };
}
