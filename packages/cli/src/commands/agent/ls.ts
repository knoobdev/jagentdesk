import { fetchAllAgents } from "../../utils/agent-directory.js";
import type { Command } from "commander";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { connectToDaemon, describeDaemonAuthFailure, getDaemonHost } from "../../utils/client.js";
import type { CommandOptions, ListResult, OutputSchema, CommandError } from "../../output/index.js";
import { collectMultiple } from "../../utils/command-options.js";
import { isSameOrDescendantPath } from "../../utils/paths.js";
import { resolveDisplayModel } from "./display-model.js";

type FetchAgentsOptions = NonNullable<
  Parameters<Awaited<ReturnType<typeof connectToDaemon>>["fetchAgents"]>[0]
>;

export function addLsOptions(cmd: Command): Command {
  return cmd
    .description("List agents. By default excludes archived agents.")
    .option("-a, --all", "Include archived agents")
    .option("-g, --global", "List agents across all directories")
    .option("--background", "Include background agents and agents in background workspaces")
    .option(
      "--label <key=value>",
      "Filter by label (can be used multiple times)",
      collectMultiple,
      [],
    )
    .option("--thinking <id>", "Filter by thinking option ID");
}

/** Agent list item for structured output and table display. */
export interface AgentListItem extends Pick<
  AgentSnapshotPayload,
  "createdAt" | "updatedAt" | "lastUserMessageAt" | "archivedAt" | "backgroundWork"
> {
  id: string;
  shortId: string;
  name: string;
  provider: string;
  thinking: string;
  status: string;
  cwd: string;
  created: string;
  labels: Record<string, string>;
  workspaceId: string | null;
  background: boolean;
}

/** Helper to get relative time string */
function relativeTime(date: Date | string): string {
  const now = Date.now();
  const then = new Date(date).getTime();
  const seconds = Math.floor((now - then) / 1000);

  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`;
  return `${Math.floor(seconds / 86400)} days ago`;
}

/** Shorten home directory in path */
function shortenPath(path: string): string {
  const home = process.env.HOME;
  if (home && path.startsWith(home)) {
    return "~" + path.slice(home.length);
  }
  return path;
}

/** Schema for agent ls output */
export const agentLsSchema: OutputSchema<AgentListItem> = {
  idField: "shortId",
  columns: [
    { header: "AGENT ID", field: "shortId", width: 12 },
    { header: "NAME", field: "name", width: 20 },
    { header: "PROVIDER", field: "provider", width: 15 },
    { header: "THINKING", field: "thinking", width: 12 },
    {
      header: "STATUS",
      field: "status",
      width: 10,
      color: (value) => {
        if (value === "running") return "green";
        if (value === "idle") return "yellow";
        if (value === "error") return "red";
        return undefined;
      },
    },
    { header: "CWD", field: "cwd", width: 30 },
    { header: "CREATED", field: "created", width: 15 },
  ],
};

/** Inclusive listings mark background agents so they read apart from visible ones. */
const agentLsInclusiveSchema: OutputSchema<AgentListItem> = {
  ...agentLsSchema,
  columns: [
    ...agentLsSchema.columns,
    { header: "BACKGROUND", field: (item) => (item.background ? "yes" : "-"), width: 10 },
  ],
};

/** Transform agent snapshot to AgentListItem */
function toListItem(agent: AgentSnapshotPayload): AgentListItem {
  const model = resolveDisplayModel(agent);
  return {
    id: agent.id,
    shortId: agent.id.slice(0, 7),
    name: agent.title ?? "-",
    provider: model ? `${agent.provider}/${model}` : agent.provider,
    thinking: agent.effectiveThinkingOptionId ?? "auto",
    status: agent.status,
    cwd: shortenPath(agent.cwd),
    created: relativeTime(agent.createdAt),
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    lastUserMessageAt: agent.lastUserMessageAt,
    archivedAt: agent.archivedAt,
    backgroundWork: agent.backgroundWork,
    labels: agent.labels,
    workspaceId: agent.workspaceId ?? null,
    background: agent.background === true,
  };
}

export type AgentLsResult = ListResult<AgentListItem>;

function daemonConnectionFailure(host: string, cause: unknown): CommandError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  const authFailure = describeDaemonAuthFailure(cause);
  if (authFailure) {
    return {
      code: authFailure.code,
      message: `Cannot reach the daemon at ${host}: ${reason}`,
      details: authFailure.details,
    };
  }
  const isSsh = host.trim().startsWith("ssh://");
  return {
    code: "DAEMON_NOT_RUNNING",
    message: `Cannot reach the daemon at ${host}: ${reason}`,
    details: isSsh
      ? "Start the JAgentDesk daemon on the SSH host; SSH transport does not install or start it."
      : [
          "Start a local daemon with: jagentdesk daemon start",
          "To use another daemon, pass --host <host:port> or set JAGENTDESK_HOST.",
        ].join("\n"),
  };
}

export interface AgentLsOptions extends CommandOptions {
  /** -a: Include archived agents */
  all?: boolean;
  /** -g: List agents across all directories */
  global?: boolean;
  /** Filter by specific status */
  status?: string;
  /** Filter by specific cwd */
  cwd?: string;
  /** Filter by labels (key=value format) */
  label?: string[];
  /** Filter by thinking option ID */
  thinking?: string;
}

function parseLabelFilters(labels: string[] | undefined): Record<string, string> {
  return Object.fromEntries(
    (labels ?? []).map((label) => {
      const separator = label.indexOf("=");
      const key = label.slice(0, separator);
      if (separator === -1 || !key.trim()) {
        throw {
          code: "INVALID_LABEL",
          message: `Invalid label format: ${label}`,
          details: "Labels must include a non-empty key in key=value format",
        } satisfies CommandError;
      }
      return [key, label.slice(separator + 1)];
    }),
  );
}

export function buildAgentLsFetchOptions(
  options: Pick<AgentLsOptions, "all" | "global" | "label" | "thinking">,
): FetchAgentsOptions {
  const labelFilters = parseLabelFilters(options.label);
  const normalizedThinkingOptionId = options.thinking?.trim();
  const daemonFilter: NonNullable<FetchAgentsOptions["filter"]> = {};

  if (options.all) {
    daemonFilter.includeArchived = true;
  }
  if (Object.keys(labelFilters).length > 0) {
    daemonFilter.labels = labelFilters;
  }
  if (normalizedThinkingOptionId) {
    daemonFilter.thinkingOptionId = normalizedThinkingOptionId;
  }

  const fetchOptions: FetchAgentsOptions = {};
  if (!options.global) {
    fetchOptions.scope = "active";
  }
  if (Object.keys(daemonFilter).length > 0) {
    fetchOptions.filter = daemonFilter;
  }
  return fetchOptions;
}

interface AgentLsClient {
  fetchAgents(options?: FetchAgentsOptions): Promise<{
    entries: { agent: AgentSnapshotPayload }[];
    pageInfo: { nextCursor: string | null };
  }>;
  close(): Promise<void>;
}

/**
 * Agent ls command semantics:
 * - `jagentdesk agent ls`    → active non-archived agents
 * - `jagentdesk agent ls -g` → global non-archived agents
 * - `jagentdesk agent ls -a` → active agents, including archived
 * - `jagentdesk agent ls -ag` → global agents, including archived
 */
export async function runLsCommand(
  options: AgentLsOptions,
  _command: Command,
): Promise<AgentLsResult> {
  return listAgents(options);
}

export async function listAgents(
  options: AgentLsOptions,
  connect: (
    options: Parameters<typeof connectToDaemon>[0],
  ) => Promise<AgentLsClient> = connectToDaemon,
): Promise<AgentLsResult> {
  const fetchOptions = buildAgentLsFetchOptions(options);
  const host = getDaemonHost({ host: options.host });

  let client;
  try {
    client = await connect({ host: options.host });
  } catch (err) {
    throw daemonConnectionFailure(host, err);
  }

  try {
    const normalizedThinkingOptionId = options.thinking?.trim();
    if (options.thinking !== undefined && !normalizedThinkingOptionId) {
      const error: CommandError = {
        code: "INVALID_THINKING_OPTION",
        message: "--thinking cannot be empty",
      };
      throw error;
    }

    let agents = await fetchAllAgents(client, fetchOptions);

    // By default, exclude archived agents. `-a` includes them.
    if (!options.all) {
      agents = agents.filter((a) => !a.archivedAt);
    }

    // If explicit status filter is provided, apply it.
    if (options.status) {
      agents = agents.filter((a) => a.status === options.status);
    }

    // Optional cwd filter.
    if (options.cwd) {
      agents = agents.filter((a) => isSameOrDescendantPath(options.cwd!, a.cwd));
    }

    // Apply label filtering only when explicitly requested.
    const labelFilters = fetchOptions.filter?.labels;
    if (labelFilters) {
      agents = agents.filter((a) => {
        const agentLabels = a.labels;
        for (const [key, value] of Object.entries(labelFilters)) {
          if (agentLabels[key] !== value) {
            return false;
          }
        }
        return true;
      });
    }

    await client.close();

    // Sort agents: running first, then idle, then others; within each group, most recent first
    const statusOrder = { running: 0, idle: 1 } as Record<string, number>;
    agents.sort((a, b) => {
      // Primary sort: by status
      const aOrder = statusOrder[a.status] ?? 999;
      const bOrder = statusOrder[b.status] ?? 999;
      if (aOrder !== bOrder) return aOrder - bOrder;

      // Secondary sort: by creation time (most recent first)
      const aTime = new Date(a.createdAt).getTime();
      const bTime = new Date(b.createdAt).getTime();
      return bTime - aTime;
    });

    const items = agents.map(toListItem);

    return {
      type: "list",
      data: items,
      schema: options.all || options.background ? agentLsInclusiveSchema : agentLsSchema,
    };
  } catch (err) {
    await client.close().catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    const error: CommandError = {
      code: "LIST_AGENTS_FAILED",
      message: `Failed to list agents: ${message}`,
    };
    throw error;
  }
}
