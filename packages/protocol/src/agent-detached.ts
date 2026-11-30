import { z } from "zod";

// Detached processes of an agent (ADR-0073 §6–8, spec 04 §27g, A4.27g.4). An agent can start
// work with `nohup zsh launch.sh > /dev/null 2>&1 & disown`: the shell call returns at once, so
// no provider counts it as background work, and the process is reparented away from the agent's
// tree. Every such process still inherits the agent's `JAGENTDESK_AGENT_ID`. The daemon finds the
// current user's processes carrying it — reading that one variable and nothing else — that are
// not in a known process tree of the agent, and groups them by launcher.
// Gated on `server_info.features.agentDetached`.

/** How often a group's state (CPU, runtime, last log line) is sampled while someone watches. */
export const AGENT_DETACHED_SAMPLE_MS = 15_000;
/** How often the daemon recounts every agent's detached processes for the tracker pill. */
export const AGENT_DETACHED_COUNT_MS = 60_000;

/** One process of a detached group. */
export const AgentDetachedProcessSchema = z.object({
  pid: z.number().int(),
  ppid: z.number().int(),
  /** Masked command line, at most 200 characters, home written as `~`. */
  command: z.string(),
  cpuPercent: z.number(),
  memoryBytes: z.number(),
  elapsedSeconds: z.number(),
});

export type AgentDetachedProcess = z.infer<typeof AgentDetachedProcessSchema>;

/** A coder agent CLI running inside a group (`claude -p`, `codex exec`, `opencode run`…). */
export const AgentDetachedCoderSchema = z.object({
  pid: z.number().int(),
  /** "claude", "codex", "opencode", "gemini"… */
  cli: z.string(),
  command: z.string(),
  elapsedSeconds: z.number(),
  cpuPercent: z.number(),
});

export type AgentDetachedCoder = z.infer<typeof AgentDetachedCoderSchema>;

/** Processes under one launcher, plus orphans of the same process group. */
export const AgentDetachedGroupSchema = z.object({
  /** Stable while the launcher lives: its pid and start time. */
  id: z.string(),
  /** Short name: the script and its arguments (`launch-apply.sh X`), else the program. */
  label: z.string(),
  /** The launcher's masked command line. */
  command: z.string(),
  pid: z.number().int(),
  pgid: z.number().int().nullable(),
  startedAt: z.string(),
  elapsedSeconds: z.number(),
  /** Sum over the group's processes. */
  cpuPercent: z.number(),
  memoryBytes: z.number(),
  processCount: z.number().int().nonnegative(),
  coders: z.array(AgentDetachedCoderSchema),
  /** Name of the file the group's output goes to (a redirect in the command or the script). */
  logFile: z.string().nullable(),
  /** Last non-empty line of that file, masked and at most 200 characters. */
  lastLogLine: z.string().nullable(),
  lastLogAt: z.string().nullable(),
  /** At most 20, launcher first. */
  processes: z.array(AgentDetachedProcessSchema),
});

export type AgentDetachedGroup = z.infer<typeof AgentDetachedGroupSchema>;

export const AgentDetachedSchema = z.object({
  agentId: z.string(),
  // Open string: "available" or "unavailable" (Windows, or no way to read the variable).
  status: z.string(),
  /** Why the list is not available, shown as is ("Not available on Windows"). */
  unavailableReason: z.string().nullable(),
  groups: z.array(AgentDetachedGroupSchema),
  sampledAt: z.string().nullable(),
});

export type AgentDetached = z.infer<typeof AgentDetachedSchema>;

// While subscribed the daemon samples every AGENT_DETACHED_SAMPLE_MS and pushes
// `agent.detached.changed` whenever a group changes.
export const AgentDetachedSubscribeRequestSchema = z.object({
  type: z.literal("agent.detached.subscribe.request"),
  agentId: z.string(),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const AgentDetachedSubscribeResponseSchema = z.object({
  type: z.literal("agent.detached.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    agentId: z.string(),
    detached: AgentDetachedSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentDetachedUnsubscribeRequestSchema = z.object({
  type: z.literal("agent.detached.unsubscribe.request"),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const AgentDetachedUnsubscribeResponseSchema = z.object({
  type: z.literal("agent.detached.unsubscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    error: z.string().nullable(),
  }),
});

/** Push for a subscription; each push is the whole list. */
export const AgentDetachedChangedSchema = z.object({
  type: z.literal("agent.detached.changed"),
  payload: z.object({
    subscriptionId: z.string(),
    agentId: z.string(),
    detached: AgentDetachedSchema,
  }),
});

/**
 * Sends SIGTERM to every process of the group (re-checked to still carry the agent's id), and to
 * its process group when every member of that group belongs to it.
 */
export const AgentDetachedStopRequestSchema = z.object({
  type: z.literal("agent.detached.stop.request"),
  agentId: z.string(),
  groupId: z.string(),
  requestId: z.string(),
});

export const AgentDetachedStopResponseSchema = z.object({
  type: z.literal("agent.detached.stop.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    groupId: z.string(),
    /** Processes signalled. */
    signalled: z.number().int().nonnegative(),
    error: z.string().nullable(),
  }),
});

/**
 * ADR-0075 §3: Stop all on the pill, and the "Also stop N detached processes?" answer when the user
 * stops or archives the agent. Every group of the agent, as `agent.detached.stop.request` does one.
 * Gated on `server_info.features.agentDetachedStopAll`.
 */
export const AgentDetachedStopAllRequestSchema = z.object({
  type: z.literal("agent.detached.stop_all.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AgentDetachedStopAllResponseSchema = z.object({
  type: z.literal("agent.detached.stop_all.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    /** Processes signalled across every group. */
    signalled: z.number().int().nonnegative(),
    error: z.string().nullable(),
  }),
});

export const AgentDetachedRequestSchemas = [
  AgentDetachedSubscribeRequestSchema,
  AgentDetachedUnsubscribeRequestSchema,
  AgentDetachedStopRequestSchema,
  AgentDetachedStopAllRequestSchema,
] as const;

export const AgentDetachedResponseSchemas = [
  AgentDetachedSubscribeResponseSchema,
  AgentDetachedUnsubscribeResponseSchema,
  AgentDetachedChangedSchema,
  AgentDetachedStopResponseSchema,
  AgentDetachedStopAllResponseSchema,
] as const;
