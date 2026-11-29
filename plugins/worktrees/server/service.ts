import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type {
  WorktreeAgentRef,
  WorktreeCreator,
  WorktreeEntry,
  WorktreeProjectSummary,
  WorktreeRemoveBlocker,
  WorktreeSize,
  WorktreesCleanupIdlePayload,
  WorktreesListPayload,
  WorktreesPrunePayload,
  WorktreesRemovePayload,
} from "@jagentdesk/protocol/worktrees";
import { PARENT_AGENT_ID_LABEL } from "@jagentdesk/protocol/agent-labels";
import type {
  BuiltinWorktreeAccess,
  BuiltinWorktreeProject,
  BuiltinWorktreeWorkspace,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  canonicalPath,
  inspectWorktreeGit,
  listRepoWorktrees,
  resolveRepoRoot,
  type RepoWorktree,
} from "./git.js";
import type { WorktreeCreations } from "./creations.js";
import { discoverChildRepos } from "./discovery.js";
import { measureDirectorySize } from "./size.js";

/** Sizes stay valid this long (ADR-0067 §3); "Refresh sizes" drops them early. */
export const SIZE_CACHE_TTL_MS = 10 * 60 * 1000;
/** One worktree's walk stops here and reports a lower bound. */
export const SIZE_WALK_LIMIT_MS = 60 * 1000;
const SIZE_BROADCAST_DELAY_MS = 300;
/** Child repositories of a non-git project are searched again after this long, or on Refresh. */
export const DISCOVERY_TTL_MS = 10 * 60 * 1000;
/**
 * A recorded command creation older than the worktree folder by more than this is stale: the
 * worktree was removed and created again by someone else.
 */
const CREATION_CLOCK_SLACK_MS = 60 * 1000;

/** An agent record as the service reads it; archived agents included. */
export interface WorktreeAgentRecord {
  id: string;
  workspaceId?: string;
  title?: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivityAt?: string;
  archivedAt?: string | null;
  labels: Record<string, string>;
  /** The agent's working folder; relative paths in its shell commands resolve against it. */
  cwd?: string | null;
}

export interface WorktreeAgents {
  list(): Promise<WorktreeAgentRecord[]>;
  /** Live lifecycle (`running`, `idle`, …) of a loaded agent; null when not loaded. */
  status(agentId: string): string | null;
}

export interface WorktreeLogger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

export interface WorktreeServiceDeps {
  access: BuiltinWorktreeAccess;
  agents: WorktreeAgents;
  logger: WorktreeLogger;
  /** Pushes `worktrees.changed` to subscribed sessions. */
  publish(payload: { sizes?: { path: string; size: WorktreeSize }[]; listChanged?: boolean }): void;
  /** Worktrees agents created with `git worktree add` in their own shell commands. */
  creations?: WorktreeCreations;
  now?: () => number;
}

interface CachedSize {
  bytes: number;
  dependencyBytes: number;
  partial: boolean;
  computedAtMs: number;
}

interface RepoContext {
  repoRoot: string;
  projectId: string | null;
  projectName: string;
  /** A repository found inside a non-git project folder (spec 03 §18). */
  discovered: boolean;
}

interface Discovery {
  repoRoots: string[];
  atMs: number;
}

interface WorkspaceView extends BuiltinWorktreeWorkspace {
  backingPath: string;
}

const RUNNING_STATUSES: ReadonlySet<string> = new Set(["running", "initializing"]);

export class RemoveBlockedError extends Error {
  constructor(
    readonly blocker: WorktreeRemoveBlocker,
    message: string,
  ) {
    super(message);
    this.name = "RemoveBlockedError";
  }
}

export class WorktreeService {
  private readonly sizes = new Map<string, CachedSize>();
  private readonly sizeQueue: string[] = [];
  private readonly queued = new Set<string>();
  private sizing = false;
  private stopped = false;
  private readonly sizeController = new AbortController();
  private pendingSizes = new Map<string, WorktreeSize>();
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly discoveries = new Map<string, Discovery>();
  private readonly discovering = new Map<string, Promise<Discovery>>();

  constructor(private readonly deps: WorktreeServiceDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  stop(): void {
    this.stopped = true;
    this.sizeController.abort();
    this.sizeQueue.length = 0;
    this.queued.clear();
    if (this.publishTimer) clearTimeout(this.publishTimer);
    this.publishTimer = null;
  }

  /** Every linked worktree of every known repository, filtered; sizing continues in the background. */
  async list(filter: { projectId?: string; agentId?: string } = {}): Promise<WorktreesListPayload> {
    // An agent's list waits for its own timeline; the page's list reads timelines in the background.
    if (filter.agentId) await this.backfillCreations(filter.agentId);
    else void this.backfillCreations(null);
    const { entries, discoveredRepos } = await this.collectWithRepos();
    const projects = summarizeProjects(entries, discoveredRepos);
    let worktrees = entries;
    if (filter.projectId) {
      worktrees = worktrees.filter((entry) => entry.projectId === filter.projectId);
    }
    if (filter.agentId) {
      const lineage = await this.agentLineage(filter.agentId);
      worktrees = worktrees.filter(
        (entry) =>
          entry.createdBy?.kind === "agent" &&
          entry.createdBy.agentId != null &&
          lineage.has(entry.createdBy.agentId),
      );
    }
    this.queueSizes(
      worktrees.filter((entry) => !entry.statuses.includes("missing")).map((entry) => entry.path),
      false,
    );
    // Entries are built per call, so the latest sizes can be written into them.
    for (const entry of worktrees) entry.size = this.sizeOfEntry(entry);
    return {
      requestId: "",
      worktrees,
      projects,
      error: null,
    };
  }

  /** Drops cached sizes and measures again; all known worktrees when `paths` is absent. */
  async refreshSizes(paths?: string[]): Promise<number> {
    // Refresh also searches non-git project folders for repositories again.
    this.discoveries.clear();
    const targets = paths
      ? await Promise.all(paths.map((path) => canonicalPath(path)))
      : (await this.collect())
          .filter((entry) => !entry.statuses.includes("missing"))
          .map((entry) => entry.path);
    for (const path of targets) this.sizes.delete(path);
    return this.queueSizes(targets, true);
  }

  async remove(input: {
    path: string;
    force?: boolean;
    deleteBranch?: boolean;
  }): Promise<Omit<WorktreesRemovePayload, "requestId">> {
    const path = await canonicalPath(input.path);
    try {
      const entry = (await this.collect()).find((candidate) => candidate.path === path);
      if (!entry) {
        const repoRoot = await resolveRepoRoot(this.deps.access.runGit, path);
        if (repoRoot === path)
          throw new RemoveBlockedError("main_worktree", "The main worktree cannot be deleted");
        throw new RemoveBlockedError("not_found", `No worktree at ${path}`);
      }
      return await this.removeEntry(entry, input);
    } catch (error) {
      if (error instanceof RemoveBlockedError) {
        return {
          path,
          removed: false,
          deletedBranch: null,
          archivedWorkspaceIds: [],
          blocker: error.blocker,
          error: error.message,
        };
      }
      this.deps.logger.warn({ err: error, path }, "worktrees: remove failed");
      return {
        path,
        removed: false,
        deletedBranch: null,
        archivedWorkspaceIds: [],
        blocker: "failed",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * "Clean up idle": only worktrees JAgentDesk created that are idle, clean and fully pushed.
   * Branches stay; each worktree's workspace is archived.
   */
  async cleanupIdle(filter: {
    projectId?: string;
    repoRoot?: string;
  }): Promise<Omit<WorktreesCleanupIdlePayload, "requestId">> {
    const repoRoot = filter.repoRoot ? await canonicalPath(filter.repoRoot) : null;
    const candidates = (await this.collect()).filter(
      (entry) =>
        isCleanupCandidate(entry) &&
        (!filter.projectId || entry.projectId === filter.projectId) &&
        (!repoRoot || entry.repoRoot === repoRoot),
    );
    const removedPaths: string[] = [];
    const failed: { path: string; error: string }[] = [];
    for (const entry of candidates) {
      try {
        await this.removeEntry(entry, { force: false, deleteBranch: false });
        removedPaths.push(entry.path);
      } catch (error) {
        failed.push({
          path: entry.path,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    this.deps.logger.info(
      {
        projectId: filter.projectId ?? null,
        repoRoot,
        removedPaths,
        failed: failed.map((f) => f.path),
      },
      "worktrees: cleaned up idle worktrees",
    );
    return { removedPaths, failed, error: null };
  }

  /** `git worktree prune` for one repository; archives workspaces left on pruned worktrees. */
  async prune(repoRootInput: string): Promise<Omit<WorktreesPrunePayload, "requestId">> {
    const repoRoot = await canonicalPath(repoRootInput);
    const runGit = this.deps.access.runGit;
    const before = await listRepoWorktrees(runGit, repoRoot);
    const result = await runGit(["worktree", "prune"], repoRoot);
    if (result.exitCode !== 0) {
      return { prunedPaths: [], error: result.stderr.trim() || "git worktree prune failed" };
    }
    const after = new Set((await listRepoWorktrees(runGit, repoRoot)).map((wt) => wt.path));
    const prunedPaths = before
      .filter((worktree) => !worktree.main && !after.has(worktree.path))
      .map((worktree) => worktree.path);
    const workspaces = await this.workspaceViews();
    for (const workspace of workspaces) {
      if (workspace.archivedAt || !prunedPaths.includes(workspace.backingPath)) continue;
      try {
        await this.deps.access.archiveWorkspace(workspace.workspaceId);
      } catch (error) {
        this.deps.logger.warn(
          { err: error, workspaceId: workspace.workspaceId },
          "worktrees: archiving a pruned worktree's workspace failed",
        );
      }
    }
    for (const path of prunedPaths) this.sizes.delete(path);
    this.deps.access.invalidateWorktrees();
    this.deps.logger.info({ repoRoot, prunedPaths }, "worktrees: pruned");
    this.deps.publish({ listChanged: true });
    return { prunedPaths, error: null };
  }

  private async removeEntry(
    entry: WorktreeEntry,
    input: { force?: boolean; deleteBranch?: boolean },
  ): Promise<Omit<WorktreesRemovePayload, "requestId">> {
    if (entry.runningAgentIds.length > 0) {
      throw new RemoveBlockedError(
        "agent_running",
        "Stop the agent running in this worktree first",
      );
    }
    if ((entry.uncommittedFiles > 0 || entry.unpushedCommits > 0) && input.force !== true) {
      throw new RemoveBlockedError(
        "needs_confirmation",
        `${entry.uncommittedFiles} uncommitted files, ${entry.unpushedCommits} commits not pushed`,
      );
    }
    if (input.deleteBranch && (!entry.branch || !entry.branchSafeToDelete)) {
      throw new RemoveBlockedError(
        "not_eligible",
        "The branch is neither merged nor pushed; it is kept",
      );
    }
    const runGit = this.deps.access.runGit;
    const archivedWorkspaceIds: string[] = [];
    // Archive first: the workspace's teardown commands run while the directory still exists, and
    // core removes a JAgentDesk worktree it is the last reference to. The checks above already ran.
    for (const workspaceId of entry.workspaceIds) {
      await this.deps.access.archiveWorkspace(workspaceId);
      archivedWorkspaceIds.push(workspaceId);
    }
    if (existsSync(entry.path)) {
      const args = ["worktree", "remove", ...(input.force ? ["--force"] : []), entry.path];
      const removed = await runGit(args, entry.repoRoot, { timeoutMs: 120_000 });
      if (removed.exitCode !== 0) {
        throw new Error(removed.stderr.trim() || "git worktree remove failed");
      }
    }
    // A worktree whose directory was already gone leaves only its admin entry behind.
    if (entry.statuses.includes("missing")) await runGit(["worktree", "prune"], entry.repoRoot);
    let deletedBranch: string | null = null;
    if (input.deleteBranch && entry.branch) {
      const deleted = await runGit(["branch", "-D", entry.branch], entry.repoRoot);
      if (deleted.exitCode !== 0) {
        throw new Error(deleted.stderr.trim() || `Could not delete branch ${entry.branch}`);
      }
      deletedBranch = entry.branch;
    }
    this.sizes.delete(entry.path);
    this.deps.access.invalidateWorktrees();
    this.deps.logger.info(
      {
        path: entry.path,
        repoRoot: entry.repoRoot,
        force: input.force === true,
        deletedBranch,
        archivedWorkspaceIds,
      },
      "worktrees: removed worktree",
    );
    this.deps.publish({ listChanged: true });
    return {
      path: entry.path,
      removed: true,
      deletedBranch,
      archivedWorkspaceIds,
      blocker: null,
      error: null,
    };
  }

  /** A Missing worktree has nothing to measure. */
  private sizeOfEntry(entry: WorktreeEntry): WorktreeSize {
    if (entry.statuses.includes("missing"))
      return { bytes: null, dependencyBytes: null, computedAtMs: null, pending: false };
    return this.sizeOf(entry.path);
  }

  private sizeOf(path: string): WorktreeSize {
    const cached = this.sizes.get(path);
    const fresh = cached && this.now() - cached.computedAtMs < SIZE_CACHE_TTL_MS;
    return {
      bytes: cached?.bytes ?? null,
      dependencyBytes: cached?.dependencyBytes ?? null,
      computedAtMs: cached?.computedAtMs ?? null,
      pending: this.queued.has(path) || !fresh,
      ...(cached?.partial ? { partial: true } : {}),
    };
  }

  private queueSizes(paths: string[], force: boolean): number {
    let added = 0;
    for (const path of paths) {
      const cached = this.sizes.get(path);
      const fresh = cached && this.now() - cached.computedAtMs < SIZE_CACHE_TTL_MS;
      if ((fresh && !force) || this.queued.has(path)) continue;
      this.queued.add(path);
      this.sizeQueue.push(path);
      added += 1;
    }
    if (added > 0) void this.drainSizes();
    return added;
  }

  /** One walk at a time keeps the daemon's disk load flat. */
  private async drainSizes(): Promise<void> {
    if (this.sizing) return;
    this.sizing = true;
    try {
      for (
        let path = this.sizeQueue.shift();
        path && !this.stopped;
        path = this.sizeQueue.shift()
      ) {
        try {
          const size = await measureDirectorySize(path, {
            timeLimitMs: SIZE_WALK_LIMIT_MS,
            signal: this.sizeController.signal,
          });
          this.sizes.set(path, { ...size, computedAtMs: this.now() });
        } catch (error) {
          // A worktree removed while it waited in the queue has nothing left to measure.
          if (existsSync(path))
            this.deps.logger.warn({ err: error, path }, "worktrees: measuring size failed");
        } finally {
          this.queued.delete(path);
        }
        if (this.stopped) return;
        this.pendingSizes.set(path, this.sizeOf(path));
        this.schedulePublish();
      }
    } finally {
      this.sizing = false;
    }
  }

  private schedulePublish(): void {
    if (this.publishTimer) return;
    this.publishTimer = setTimeout(() => {
      this.publishTimer = null;
      const sizes = [...this.pendingSizes].map(([path, size]) => ({ path, size }));
      this.pendingSizes = new Map();
      if (sizes.length > 0 && !this.stopped) this.deps.publish({ sizes });
    }, SIZE_BROADCAST_DELAY_MS);
  }

  /** The agent and every descendant through the parent-agent label (spec 03 §18 A3.18.5). */
  private async agentLineage(agentId: string): Promise<Set<string>> {
    const records = await this.deps.agents.list();
    const lineage = new Set([agentId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const record of records) {
        const parent = record.labels[PARENT_AGENT_ID_LABEL];
        if (parent && lineage.has(parent) && !lineage.has(record.id)) {
          lineage.add(record.id);
          grew = true;
        }
      }
    }
    return lineage;
  }

  private async workspaceViews(): Promise<WorkspaceView[]> {
    const views: WorkspaceView[] = [];
    for (const workspace of await this.deps.access.listWorkspaces()) {
      const backingPath = await canonicalPath(workspace.worktreeRoot ?? workspace.cwd);
      views.push(Object.assign({ backingPath }, workspace));
    }
    return views;
  }

  private async knownRepos(workspaces: WorkspaceView[]): Promise<RepoContext[]> {
    const projects = (await this.deps.access.listProjects()).filter(
      (project) => !project.archivedAt,
    );
    const gitProjects = projects.filter((project) => project.kind === "git");
    const repos = new Map<string, RepoContext>();
    await this.addGitProjectRepos(repos, gitProjects);
    const live = workspaces.flatMap((workspace) =>
      !workspace.archivedAt && workspace.mainRepoRoot
        ? [{ projectId: workspace.projectId, mainRepoRoot: workspace.mainRepoRoot }]
        : [],
    );
    for (const workspace of live) {
      const project = gitProjects.find((candidate) => candidate.projectId === workspace.projectId);
      if (!project) continue;
      await addRepo(repos, workspace.mainRepoRoot, {
        projectId: project.projectId,
        projectName: project.name,
        discovered: false,
      });
    }
    // Spec 03 §18: a folder holding several repositories lists their worktrees under itself. A
    // repository that is also a git project of its own stays under that project.
    for (const project of projects) {
      if (project.kind !== "non_git" || !existsSync(project.rootPath)) continue;
      for (const repoRoot of await this.childRepos(project.rootPath)) {
        await addRepo(repos, repoRoot, {
          projectId: project.projectId,
          projectName: project.name,
          discovered: true,
        });
      }
    }
    for (const workspace of live) {
      const repoRoot = await canonicalPath(workspace.mainRepoRoot);
      await addRepo(repos, repoRoot, {
        projectId: null,
        projectName: basename(repoRoot),
        discovered: false,
      });
    }
    return [...repos.values()];
  }

  private async addGitProjectRepos(
    repos: Map<string, RepoContext>,
    gitProjects: BuiltinWorktreeProject[],
  ): Promise<void> {
    for (const project of gitProjects) {
      if (!existsSync(project.rootPath)) continue;
      const repoRoot = await resolveRepoRoot(this.deps.access.runGit, project.rootPath);
      if (!repoRoot) continue;
      const existing = repos.get(repoRoot);
      // The project rooted exactly at the repository names it; otherwise the first one found.
      if (!existing || (await canonicalPath(project.rootPath)) === repoRoot) {
        repos.set(repoRoot, {
          repoRoot,
          projectId: project.projectId,
          projectName: project.name,
          discovered: false,
        });
      }
    }
  }

  /** Cached for `DISCOVERY_TTL_MS`; one search per folder at a time. */
  private async childRepos(rootPath: string): Promise<string[]> {
    const cached = this.discoveries.get(rootPath);
    if (cached && this.now() - cached.atMs < DISCOVERY_TTL_MS) return cached.repoRoots;
    let running = this.discovering.get(rootPath);
    if (!running) {
      running = discoverChildRepos(rootPath)
        .then((found) => {
          if (found.truncated)
            this.deps.logger.warn(
              { rootPath, repos: found.repoRoots.length },
              "worktrees: repository search in a non-git project stopped at its cap",
            );
          const discovery = { repoRoots: found.repoRoots, atMs: this.now() };
          this.discoveries.set(rootPath, discovery);
          return discovery;
        })
        .finally(() => this.discovering.delete(rootPath));
      this.discovering.set(rootPath, running);
    }
    return (await running).repoRoots;
  }

  /**
   * Reads stored timelines for `git worktree add` commands (spec 03 §18). With an agent, that
   * agent and its descendants first; publishes a list change when it found a new creation.
   */
  private async backfillCreations(agentId: string | null): Promise<void> {
    const creations = this.deps.creations;
    if (!creations) return;
    try {
      const records = await this.deps.agents.list();
      const lineage = agentId ? await this.agentLineage(agentId) : null;
      const agents = records
        .filter((record) => !lineage || lineage.has(record.id))
        .map((record) => ({ id: record.id, updatedAt: record.updatedAt, cwd: record.cwd ?? null }));
      const changed = await creations.backfill(agents);
      if (changed && !this.stopped && !agentId) this.deps.publish({ listChanged: true });
    } catch (error) {
      this.deps.logger.warn({ err: error }, "worktrees: reading agent timelines failed");
    }
  }

  private async collect(): Promise<WorktreeEntry[]> {
    return (await this.collectWithRepos()).entries;
  }

  private async collectWithRepos(): Promise<{
    entries: WorktreeEntry[];
    /** Repositories found inside non-git project folders. */
    discoveredRepos: ReadonlySet<string>;
  }> {
    const workspaces = await this.workspaceViews();
    const agents = await this.deps.agents.list();
    const focused = new Set(this.deps.access.focusedAgentIds());
    const repos = await this.knownRepos(workspaces);
    const entries: WorktreeEntry[] = [];
    for (const repo of repos) {
      let worktrees: RepoWorktree[];
      try {
        worktrees = await listRepoWorktrees(this.deps.access.runGit, repo.repoRoot);
      } catch (error) {
        this.deps.logger.warn({ err: error, repoRoot: repo.repoRoot }, "worktrees: list failed");
        continue;
      }
      // Each worktree's git reads are independent; the daemon's git scheduler bounds the fan-out.
      const described = await Promise.all(
        worktrees
          .filter((worktree) => !worktree.main)
          .map((worktree) => this.describe(repo, worktree, workspaces, agents, focused)),
      );
      entries.push(...described);
    }
    return {
      entries: entries.sort((left, right) => left.path.localeCompare(right.path)),
      discoveredRepos: new Set(
        repos.filter((repo) => repo.discovered).map((repo) => repo.repoRoot),
      ),
    };
  }

  private async describe(
    repo: RepoContext,
    worktree: RepoWorktree,
    allWorkspaces: WorkspaceView[],
    allAgents: WorktreeAgentRecord[],
    focused: ReadonlySet<string>,
  ): Promise<WorktreeEntry> {
    const access = this.deps.access;
    const missing = worktree.missing || !existsSync(worktree.path);
    const workspaces = allWorkspaces
      .filter((workspace) => workspace.backingPath === worktree.path)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const activeWorkspaces = workspaces.filter((workspace) => !workspace.archivedAt);
    const workspaceIds = new Set(workspaces.map((workspace) => workspace.workspaceId));
    const activeIds = new Set(activeWorkspaces.map((workspace) => workspace.workspaceId));
    const ownAgents = allAgents
      .filter((agent) => agent.workspaceId && workspaceIds.has(agent.workspaceId))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const attached = ownAgents.filter(
      (agent) => !agent.archivedAt && agent.workspaceId && activeIds.has(agent.workspaceId),
    );
    const agentRefs: WorktreeAgentRef[] = attached.map((agent) => ({
      agentId: agent.id,
      title: agent.title ?? null,
      status: this.deps.agents.status(agent.id) ?? "closed",
    }));
    const runningAgentIds = agentRefs
      .filter((agent) => RUNNING_STATUSES.has(agent.status))
      .map((agent) => agent.agentId);
    const open = attached.some((agent) => focused.has(agent.id));
    const creator = await this.creatorOfWorktree(worktree.path, missing, workspaces, allAgents);
    const createdByJAgentDesk = creator.createdByJAgentDesk;
    // The row counts as in use while the agent whose command created it still runs.
    if (creator.runningAgentId && !runningAgentIds.includes(creator.runningAgentId)) {
      runningAgentIds.push(creator.runningAgentId);
    }
    const git = missing
      ? { uncommittedFiles: 0, unpushedCommits: 0, branchSafeToDelete: false }
      : await inspectWorktreeGit(access.runGit, {
          path: worktree.path,
          repoRoot: repo.repoRoot,
          branch: worktree.branch,
        });
    const statuses: string[] = [];
    if (missing) statuses.push("missing");
    else statuses.push(runningAgentIds.length > 0 || open ? "in_use" : "idle");
    if (git.uncommittedFiles > 0) statuses.push("uncommitted");
    if (git.unpushedCommits > 0) statuses.push("unpushed");
    const timestamps = [
      ...ownAgents.map((agent) => agent.lastActivityAt ?? agent.updatedAt),
      ...workspaces.map((workspace) => workspace.updatedAt),
    ]
      .map((value) => Date.parse(value))
      .filter((value) => Number.isFinite(value));
    let createdAtMs: number | null = null;
    if (workspaces[0]) createdAtMs = Date.parse(workspaces[0].createdAt);
    else if (!missing) createdAtMs = await birthTime(worktree.path);
    return {
      path: worktree.path,
      name: basename(worktree.path),
      repoRoot: repo.repoRoot,
      projectId: repo.projectId,
      projectName: repo.projectName,
      branch: worktree.branch,
      head: worktree.head,
      createdByJAgentDesk,
      createdBy:
        creator.createdBy === undefined
          ? await this.creatorOf(workspaces[0] ?? null, ownAgents)
          : creator.createdBy,
      workspaceIds: activeWorkspaces.map((workspace) => workspace.workspaceId),
      agents: agentRefs,
      runningAgentIds,
      statuses,
      uncommittedFiles: git.uncommittedFiles,
      unpushedCommits: git.unpushedCommits,
      branchSafeToDelete: git.branchSafeToDelete,
      size: this.sizeOf(worktree.path),
      createdAtMs,
      lastUsedAtMs: timestamps.length > 0 ? Math.max(...timestamps) : createdAtMs,
    };
  }

  /**
   * Whether JAgentDesk created the worktree: its own worktree, or (spec 03 §18) one an agent made
   * with `git worktree add` in its own shell command. `createdBy` is set for the latter and null
   * for a worktree made outside JAgentDesk; undefined leaves it to the workspace records.
   */
  private async creatorOfWorktree(
    path: string,
    missing: boolean,
    workspaces: WorkspaceView[],
    agents: WorktreeAgentRecord[],
  ): Promise<{
    createdByJAgentDesk: boolean;
    createdBy?: WorktreeCreator | null;
    runningAgentId: string | null;
  }> {
    const owned =
      workspaces.some((workspace) => workspace.isJAgentDeskOwnedWorktree) ||
      (await this.deps.access.isJAgentDeskOwnedPath(path));
    if (owned) return { createdByJAgentDesk: true, runningAgentId: null };
    const agent = await this.commandCreator(path, missing, agents);
    if (!agent) return { createdByJAgentDesk: false, createdBy: null, runningAgentId: null };
    const running = RUNNING_STATUSES.has(this.deps.agents.status(agent.id) ?? "");
    return {
      createdByJAgentDesk: true,
      createdBy: { kind: "agent", agentId: agent.id, agentTitle: agent.title ?? null },
      runningAgentId: running ? agent.id : null,
    };
  }

  /**
   * The agent whose shell command created this worktree, when it is still a stored agent and the
   * record is not older than the folder (removed, then made again outside JAgentDesk).
   */
  private async commandCreator(
    path: string,
    missing: boolean,
    agents: WorktreeAgentRecord[],
  ): Promise<WorktreeAgentRecord | null> {
    const record = await this.deps.creations?.creatorOf(path);
    if (!record) return null;
    const agent = agents.find((candidate) => candidate.id === record.agentId);
    if (!agent) return null;
    if (!missing && record.atMs > 0) {
      const born = await birthTime(path);
      if (born !== null && born > record.atMs + CREATION_CLOCK_SLACK_MS) return null;
    }
    return agent;
  }

  /**
   * The recorded creator, else the workspace's first agent: a worktree the user made from the app
   * exists for the agent it was made with.
   */
  private async creatorOf(
    workspace: WorkspaceView | null,
    agents: WorktreeAgentRecord[],
  ): Promise<WorktreeCreator> {
    const recorded = workspace?.createdBy;
    if (recorded?.kind === "agent" && recorded.agentId) {
      const stored = (await this.deps.agents.list()).find((agent) => agent.id === recorded.agentId);
      return { kind: "agent", agentId: recorded.agentId, agentTitle: stored?.title ?? null };
    }
    const firstAgent = agents[0] ?? null;
    const worker = { agentId: firstAgent?.id ?? null, agentTitle: firstAgent?.title ?? null };
    if (recorded?.kind === "bot" && recorded.botId) {
      const botName = this.deps.access.botName(recorded.botId);
      return { kind: "bot", botId: recorded.botId, botName, ...worker };
    }
    if (recorded?.kind === "schedule" && recorded.scheduleId) {
      const scheduleName = await this.deps.access.scheduleName(recorded.scheduleId);
      return { kind: "schedule", scheduleId: recorded.scheduleId, scheduleName, ...worker };
    }
    return firstAgent ? { kind: "agent", ...worker } : { kind: "user" };
  }
}

/** Idle, clean, fully pushed and created by JAgentDesk (ADR-0067 §4 "Clean up idle"). */
export function isCleanupCandidate(entry: WorktreeEntry): boolean {
  return (
    entry.createdByJAgentDesk &&
    entry.statuses.length === 1 &&
    entry.statuses[0] === "idle" &&
    entry.uncommittedFiles === 0 &&
    entry.unpushedCommits === 0 &&
    entry.runningAgentIds.length === 0
  );
}

/** Adds a repository not known yet whose folder exists. */
async function addRepo(
  repos: Map<string, RepoContext>,
  path: string,
  context: Omit<RepoContext, "repoRoot">,
): Promise<void> {
  const repoRoot = await canonicalPath(path);
  if (repos.has(repoRoot) || !existsSync(repoRoot)) return;
  repos.set(repoRoot, { repoRoot, ...context });
}

/**
 * One row per project for the left column. A project folder holding several repositories also
 * lists them (spec 03 §18: project → repo).
 */
function summarizeProjects(
  entries: WorktreeEntry[],
  discoveredRepos: ReadonlySet<string>,
): WorktreeProjectSummary[] {
  const projects = new Map<string, WorktreeProjectSummary>();
  for (const entry of entries) {
    const key = entry.projectId ?? entry.repoRoot;
    let project = projects.get(key);
    if (project) project.count += 1;
    else {
      project = {
        projectId: entry.projectId,
        name: entry.projectName ?? basename(entry.repoRoot),
        repoRoot: entry.repoRoot,
        count: 1,
      };
      projects.set(key, project);
    }
    if (!discoveredRepos.has(entry.repoRoot)) continue;
    project.repos ??= [];
    const repo = project.repos.find((candidate) => candidate.repoRoot === entry.repoRoot);
    if (repo) repo.count += 1;
    else project.repos.push({ repoRoot: entry.repoRoot, name: basename(entry.repoRoot), count: 1 });
  }
  for (const project of projects.values()) {
    project.repos?.sort((left, right) => left.name.localeCompare(right.name));
  }
  return [...projects.values()].sort((left, right) => left.name.localeCompare(right.name));
}

async function birthTime(path: string): Promise<number | null> {
  try {
    const stats = await stat(path);
    return Math.round(stats.birthtimeMs || stats.ctimeMs);
  } catch {
    return null;
  }
}
