import { z } from "zod";

// Worktree management (ADR-0067, spec 03 §18): every git worktree of the projects a daemon knows,
// who created it, whether anything still uses it, and how much disk it takes. Requests use the
// `worktrees.` namespace and are gated on `server_info.features.worktreeManagement`.

/**
 * Statuses the daemon computes; several can hold at once. The wire field is a plain string so a
 * newer daemon can add one without breaking older clients, which skip statuses they do not know.
 */
export const WORKTREE_STATUSES = ["in_use", "idle", "uncommitted", "unpushed", "missing"] as const;
export type WorktreeStatus = (typeof WORKTREE_STATUSES)[number];

/** Who created a worktree. `kind` is a plain string for the same reason as the statuses. */
export const WORKTREE_CREATOR_KINDS = ["agent", "bot", "schedule", "user"] as const;
export type WorktreeCreatorKind = (typeof WORKTREE_CREATOR_KINDS)[number];

export const WorktreeCreatorSchema = z.object({
  kind: z.string(),
  /** The agent to open from the "Created by" cell: the creating agent, or the first agent of a bot/schedule worktree. */
  agentId: z.string().nullable().optional(),
  agentTitle: z.string().nullable().optional(),
  botId: z.string().nullable().optional(),
  botName: z.string().nullable().optional(),
  scheduleId: z.string().nullable().optional(),
  scheduleName: z.string().nullable().optional(),
});

export const WorktreeSizeSchema = z.object({
  /** Null until the first background walk finishes. */
  bytes: z.number().nullable(),
  /** Bytes inside dependency and build directories (`node_modules`, `dist`, `build`, …). */
  dependencyBytes: z.number().nullable(),
  computedAtMs: z.number().nullable(),
  /** A walk for this worktree is queued or running. */
  pending: z.boolean(),
  /** The walk hit its time limit; `bytes` is a lower bound. */
  partial: z.boolean().optional(),
});

export const WorktreeAgentRefSchema = z.object({
  agentId: z.string(),
  title: z.string().nullable(),
  status: z.string(),
});

export const WorktreeEntrySchema = z.object({
  /** Absolute worktree path; the id of the row. */
  path: z.string(),
  name: z.string(),
  repoRoot: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  branch: z.string().nullable(),
  head: z.string().nullable(),
  /** False for worktrees JAgentDesk did not create ("Not created by JAgentDesk"). */
  createdByJAgentDesk: z.boolean(),
  createdBy: WorktreeCreatorSchema.nullable(),
  /** Active workspaces backed by this worktree, oldest first. */
  workspaceIds: z.array(z.string()),
  /** Non-archived agents attached to those workspaces. */
  agents: z.array(WorktreeAgentRefSchema),
  /** Agents whose turn is running; a worktree with any of these cannot be deleted. */
  runningAgentIds: z.array(z.string()),
  statuses: z.array(z.string()),
  uncommittedFiles: z.number().int(),
  unpushedCommits: z.number().int(),
  /** The branch is merged into the default branch or present on the remote. */
  branchSafeToDelete: z.boolean(),
  size: WorktreeSizeSchema,
  createdAtMs: z.number().nullable(),
  lastUsedAtMs: z.number().nullable(),
});

/** A repository inside a project folder that is not a repository itself (spec 03 §18). */
export const WorktreeRepoSummarySchema = z.object({
  repoRoot: z.string(),
  name: z.string(),
  count: z.number().int(),
});

export const WorktreeProjectSummarySchema = z.object({
  projectId: z.string().nullable(),
  name: z.string(),
  repoRoot: z.string(),
  count: z.number().int(),
  /**
   * Repositories found inside a non-git project folder, each with its worktree count; the page
   * groups the project's rows by these. Absent for a project that is one repository.
   */
  repos: z.array(WorktreeRepoSummarySchema).optional(),
});

export const WorktreesListRequestSchema = z.object({
  type: z.literal("worktrees.list.request"),
  requestId: z.string(),
  projectId: z.string().optional(),
  /** Only worktrees this agent or its child agents created (spec 03 §18 "Trong agent"). */
  agentId: z.string().optional(),
});

export const WorktreesListResponseSchema = z.object({
  type: z.literal("worktrees.list.response"),
  payload: z.object({
    requestId: z.string(),
    worktrees: z.array(WorktreeEntrySchema),
    /** Every project with worktrees, for the page's left column; ignores the request's filters. */
    projects: z.array(WorktreeProjectSummarySchema),
    error: z.string().nullable(),
  }),
});

export const WorktreesSizeRefreshRequestSchema = z.object({
  type: z.literal("worktrees.size.refresh.request"),
  requestId: z.string(),
  /** Worktree paths to re-measure; all known worktrees when absent. */
  paths: z.array(z.string()).optional(),
});

export const WorktreesSizeRefreshResponseSchema = z.object({
  type: z.literal("worktrees.size.refresh.response"),
  payload: z.object({
    requestId: z.string(),
    queued: z.number().int(),
    error: z.string().nullable(),
  }),
});

/** Why a remove did not happen. Plain string on the wire; see `WORKTREE_REMOVE_BLOCKERS`. */
export const WORKTREE_REMOVE_BLOCKERS = [
  "agent_running",
  "needs_confirmation",
  "not_found",
  "main_worktree",
  "not_eligible",
  "failed",
] as const;
export type WorktreeRemoveBlocker = (typeof WORKTREE_REMOVE_BLOCKERS)[number];

export const WorktreesRemoveRequestSchema = z.object({
  type: z.literal("worktrees.remove.request"),
  requestId: z.string(),
  path: z.string(),
  /** Set after the user confirmed uncommitted files or unpushed commits ("Delete anyway"). */
  force: z.boolean().optional(),
  /** "Also delete branch"; refused unless the branch is merged or pushed. */
  deleteBranch: z.boolean().optional(),
});

export const WorktreesRemoveResponseSchema = z.object({
  type: z.literal("worktrees.remove.response"),
  payload: z.object({
    requestId: z.string(),
    path: z.string(),
    removed: z.boolean(),
    deletedBranch: z.string().nullable(),
    archivedWorkspaceIds: z.array(z.string()),
    blocker: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const WorktreesCleanupIdleRequestSchema = z.object({
  type: z.literal("worktrees.cleanup_idle.request"),
  requestId: z.string(),
  projectId: z.string().optional(),
  /** Only this repository of a non-git project folder (spec 03 §18). */
  repoRoot: z.string().optional(),
});

export const WorktreesCleanupIdleResponseSchema = z.object({
  type: z.literal("worktrees.cleanup_idle.response"),
  payload: z.object({
    requestId: z.string(),
    removedPaths: z.array(z.string()),
    failed: z.array(z.object({ path: z.string(), error: z.string() })),
    error: z.string().nullable(),
  }),
});

export const WorktreesPruneRequestSchema = z.object({
  type: z.literal("worktrees.prune.request"),
  requestId: z.string(),
  /** Repository whose `git worktree prune` runs. */
  repoRoot: z.string(),
});

export const WorktreesPruneResponseSchema = z.object({
  type: z.literal("worktrees.prune.response"),
  payload: z.object({
    requestId: z.string(),
    prunedPaths: z.array(z.string()),
    error: z.string().nullable(),
  }),
});

/**
 * Pushed to sessions subscribed to `worktrees.changed`: new sizes after a background walk, or
 * `listChanged` when worktrees were removed or pruned and the list should be read again.
 */
export const WorktreesChangedMessageSchema = z.object({
  type: z.literal("worktrees.changed"),
  payload: z.object({
    sizes: z.array(z.object({ path: z.string(), size: WorktreeSizeSchema })).optional(),
    listChanged: z.boolean().optional(),
  }),
});

export const WorktreesRequestSchemas = [
  WorktreesListRequestSchema,
  WorktreesSizeRefreshRequestSchema,
  WorktreesRemoveRequestSchema,
  WorktreesCleanupIdleRequestSchema,
  WorktreesPruneRequestSchema,
] as const;

export const WorktreesResponseSchemas = [
  WorktreesListResponseSchema,
  WorktreesSizeRefreshResponseSchema,
  WorktreesRemoveResponseSchema,
  WorktreesCleanupIdleResponseSchema,
  WorktreesPruneResponseSchema,
  WorktreesChangedMessageSchema,
] as const;

export type WorktreeCreator = z.infer<typeof WorktreeCreatorSchema>;
export type WorktreeSize = z.infer<typeof WorktreeSizeSchema>;
export type WorktreeAgentRef = z.infer<typeof WorktreeAgentRefSchema>;
export type WorktreeEntry = z.infer<typeof WorktreeEntrySchema>;
export type WorktreeRepoSummary = z.infer<typeof WorktreeRepoSummarySchema>;
export type WorktreeProjectSummary = z.infer<typeof WorktreeProjectSummarySchema>;
export type WorktreesListPayload = z.infer<typeof WorktreesListResponseSchema>["payload"];
export type WorktreesSizeRefreshPayload = z.infer<
  typeof WorktreesSizeRefreshResponseSchema
>["payload"];
export type WorktreesRemovePayload = z.infer<typeof WorktreesRemoveResponseSchema>["payload"];
export type WorktreesCleanupIdlePayload = z.infer<
  typeof WorktreesCleanupIdleResponseSchema
>["payload"];
export type WorktreesPrunePayload = z.infer<typeof WorktreesPruneResponseSchema>["payload"];
export type WorktreesChangedPayload = z.infer<typeof WorktreesChangedMessageSchema>["payload"];
