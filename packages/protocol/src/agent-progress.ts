import { z } from "zod";

// Agent progress board (ADR-0073, spec 04 §27g). Two parts:
// - the board the agent writes itself with the `report_progress` tool (pushed at once);
// - what the daemon infers without a model: the session ledger, coder agents the agent started
//   from its shell (`claude -p`, `codex exec`…), and what a waiting background task waits for.
// Coder state is sampled every `AGENT_PROGRESS_SAMPLE_MS` only while a client is subscribed.
// Gated on `server_info.features.agentProgress`.

/** How often coder state (alive, last log line, new commits) is sampled while someone watches. */
export const AGENT_PROGRESS_SAMPLE_MS = 15_000;
/** A board older than this while work runs gets a one-line reminder in the agent's next tool result. */
export const AGENT_PROGRESS_STALE_MS = 10 * 60 * 1000;

export const AGENT_PROGRESS_ITEM_STATUSES = [
  "todo",
  "doing",
  "waiting",
  "done",
  "blocked",
  "failed",
] as const;

export const AgentProgressItemStatusSchema = z.enum(AGENT_PROGRESS_ITEM_STATUSES);
export type AgentProgressItemStatus = z.infer<typeof AgentProgressItemStatusSchema>;

export const AgentProgressCountSchema = z.object({
  current: z.number().int().nonnegative(),
  total: z.number().int().positive(),
});

/** One part of the work, as the agent wrote it. */
export const AgentProgressItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** What is finished in this part. */
  done: z.string().optional(),
  /** What the agent does in it now. */
  doing: z.string().optional(),
  /** What it waits for. */
  waitingOn: z.string().optional(),
  // Open string: one of AGENT_PROGRESS_ITEM_STATUSES. Clients show unknown values as "todo".
  status: z.string(),
  progress: AgentProgressCountSchema.optional(),
});

export type AgentProgressItem = z.infer<typeof AgentProgressItemSchema>;

export const AgentProgressBoardSchema = z.object({
  title: z.string().nullable(),
  items: z.array(AgentProgressItemSchema),
  next: z.array(z.string()),
  updatedAt: z.string(),
  /** Counts every report since the agent was created. */
  revision: z.number().int().positive(),
});

export type AgentProgressBoard = z.infer<typeof AgentProgressBoardSchema>;

/** An earlier board, newest first. */
export const AgentProgressHistoryEntrySchema = z.object({
  revision: z.number().int().positive(),
  updatedAt: z.string(),
  title: z.string().nullable(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export type AgentProgressHistoryEntry = z.infer<typeof AgentProgressHistoryEntrySchema>;

/** Spec 42: the ledger's goal, open items and next step. */
export const AgentProgressLedgerSchema = z.object({
  goal: z.string().nullable(),
  openItems: z.array(z.string()),
  nextStep: z.string().nullable(),
});

export const AgentProgressCommitSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  at: z.string(),
});

/** A coder agent CLI the agent started from its own shell command. */
export const AgentProgressCoderSchema = z.object({
  id: z.string(),
  /** The tool call's description, else the prompt file's name, else the CLI and its prompt. */
  label: z.string(),
  /** "claude", "codex", "opencode", "gemini"… */
  cli: z.string(),
  /** The command that started it, masked and at most 200 characters. */
  command: z.string(),
  startedAt: z.string(),
  // Open string: "running", "exited" or "unknown" (not seen yet). Clients show unknown values as
  // "unknown".
  state: z.string(),
  exitCode: z.number().int().nullable(),
  /** Name of the file its output is redirected to. */
  logFile: z.string().nullable(),
  /** Last non-empty line of that file, masked and at most 200 characters. */
  lastLogLine: z.string().nullable(),
  lastLogAt: z.string().nullable(),
  /** Folder name it works in (its worktree), when the command says so. */
  workdir: z.string().nullable(),
  branch: z.string().nullable(),
  /** Commits made in that folder since it started, newest first (at most 5). */
  commits: z.array(AgentProgressCommitSchema),
  /**
   * Set when the coder was found as a detached process (ADR-0073 §7) rather than in the agent's
   * own command: the `agent.detached` group it runs in.
   */
  detachedGroupId: z.string().optional(),
});

export type AgentProgressCoder = z.infer<typeof AgentProgressCoderSchema>;

/** What a waiting background task waits for, read from its loop (ADR-0064 §2). */
export const AgentProgressWaitConditionSchema = z.object({
  // Open string: "file-exists", "file-missing", "process-exit", "log-match", "command".
  // Clients show unknown kinds by `target`.
  kind: z.string(),
  /** The file name, pid, or command the loop checks. */
  target: z.string(),
  /** For "log-match": the text searched for. */
  pattern: z.string().optional(),
});

export const AgentProgressWaitSchema = z.object({
  /** The background work item. */
  itemId: z.string(),
  label: z.string(),
  condition: AgentProgressWaitConditionSchema.nullable(),
  intervalSeconds: z.number().nullable(),
  /** Checks so far: one at start plus one per interval elapsed. */
  checks: z.number().int().nonnegative().nullable(),
  startedAt: z.string(),
  nextCheckAt: z.string().nullable(),
});

export type AgentProgressWait = z.infer<typeof AgentProgressWaitSchema>;

export const AgentProgressInferredSchema = z.object({
  ledger: AgentProgressLedgerSchema.nullable(),
  coders: z.array(AgentProgressCoderSchema),
  waits: z.array(AgentProgressWaitSchema),
  /** When coder state was last sampled; null before the first sample. */
  sampledAt: z.string().nullable(),
});

export type AgentProgressInferred = z.infer<typeof AgentProgressInferredSchema>;

export const AgentProgressSchema = z.object({
  agentId: z.string(),
  board: AgentProgressBoardSchema.nullable(),
  history: z.array(AgentProgressHistoryEntrySchema),
  inferred: AgentProgressInferredSchema,
});

export type AgentProgress = z.infer<typeof AgentProgressSchema>;

/** On the agent payload, for the tracker pill. */
export const AgentProgressSummarySchema = z.object({
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** When the agent last reported; null when only inferred parts exist. */
  updatedAt: z.string().nullable(),
  /** Coders and waits the daemon inferred. */
  inferred: z.number().int().nonnegative().optional(),
  /**
   * ADR-0073 §7: groups of detached processes carrying the agent's id, recounted every 60 s.
   * Carried here rather than as its own payload field to keep the outbound union serializable.
   */
  detached: z.number().int().nonnegative().optional(),
});

export type AgentProgressSummary = z.infer<typeof AgentProgressSummarySchema>;

export const AgentProgressGetRequestSchema = z.object({
  type: z.literal("agent.progress.get.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const AgentProgressGetResponseSchema = z.object({
  type: z.literal("agent.progress.get.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    progress: AgentProgressSchema.nullable(),
    error: z.string().nullable(),
  }),
});

// While subscribed the daemon samples coder state every AGENT_PROGRESS_SAMPLE_MS and pushes
// `agent.progress.changed` whenever the board, the ledger, a coder or a wait changes.
export const AgentProgressSubscribeRequestSchema = z.object({
  type: z.literal("agent.progress.subscribe.request"),
  agentId: z.string(),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const AgentProgressSubscribeResponseSchema = z.object({
  type: z.literal("agent.progress.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    agentId: z.string(),
    progress: AgentProgressSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const AgentProgressUnsubscribeRequestSchema = z.object({
  type: z.literal("agent.progress.unsubscribe.request"),
  subscriptionId: z.string(),
  requestId: z.string(),
});

export const AgentProgressUnsubscribeResponseSchema = z.object({
  type: z.literal("agent.progress.unsubscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    error: z.string().nullable(),
  }),
});

/** Push for a progress subscription; each push is the whole progress. */
export const AgentProgressChangedSchema = z.object({
  type: z.literal("agent.progress.changed"),
  payload: z.object({
    subscriptionId: z.string(),
    agentId: z.string(),
    progress: AgentProgressSchema,
  }),
});

export const AgentProgressRequestSchemas = [
  AgentProgressGetRequestSchema,
  AgentProgressSubscribeRequestSchema,
  AgentProgressUnsubscribeRequestSchema,
] as const;

export const AgentProgressResponseSchemas = [
  AgentProgressGetResponseSchema,
  AgentProgressSubscribeResponseSchema,
  AgentProgressUnsubscribeResponseSchema,
  AgentProgressChangedSchema,
] as const;

/** `report_progress` input (ADR-0073 §1). Replaces the current board. */
export const ReportProgressItemInputSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(200),
  done: z.string().max(500).optional(),
  doing: z.string().max(500).optional(),
  waitingOn: z.string().max(500).optional(),
  status: AgentProgressItemStatusSchema,
  progress: AgentProgressCountSchema.optional(),
});

export const ReportProgressInputSchema = z.object({
  title: z.string().max(200).optional(),
  items: z.array(ReportProgressItemInputSchema).min(1).max(50),
  next: z.array(z.string().max(300)).max(10).optional(),
});

export type ReportProgressInput = z.infer<typeof ReportProgressInputSchema>;
