import { randomUUID } from "node:crypto";
import type { ProjectRegistry, WorkspaceRegistry } from "../../workspace-registry.js";
import { runGitCommand } from "../../../utils/run-git-command.js";
import { isJAgentDeskOwnedWorktreeCwd } from "../../../utils/worktree.js";
import type { BuiltinGitResult, BuiltinWorktreeAccess, BuiltinWorktreeWorkspace } from "./host.js";

// Every exit status git can return: the Worktrees built-in reads the status itself.
const ANY_EXIT_CODE = Array.from({ length: 256 }, (_, code) => code);

interface WorktreeAccessDeps {
  projectRegistry: Pick<ProjectRegistry, "list">;
  workspaceRegistry: Pick<WorkspaceRegistry, "list">;
  archiveWorkspace(workspaceId: string, requestId: string): Promise<{ archivedAgentIds: string[] }>;
  focusedAgentIds(): string[];
  botName(botId: string): string | null;
  scheduleName(scheduleId: string): Promise<string | null>;
  jagentdeskHome: string;
  worktreesRoot?: string;
  invalidateWorktrees(): void;
}

/** The core side of the Worktrees built-in (ADR-0067): records, archive and git stay in core. */
export function createBuiltinWorktreeAccess(deps: WorktreeAccessDeps): BuiltinWorktreeAccess {
  return {
    async listProjects() {
      return (await deps.projectRegistry.list()).map((project) => ({
        projectId: project.projectId,
        name: project.customName ?? project.displayName,
        rootPath: project.rootPath,
        kind: project.kind,
        archivedAt: project.archivedAt,
      }));
    },
    async listWorkspaces() {
      return (await deps.workspaceRegistry.list()).map((workspace) => {
        const view: BuiltinWorktreeWorkspace = {
          workspaceId: workspace.workspaceId,
          projectId: workspace.projectId,
          cwd: workspace.cwd,
          worktreeRoot: workspace.worktreeRoot,
          kind: workspace.kind,
          branch: workspace.branch,
          isJAgentDeskOwnedWorktree: workspace.isJAgentDeskOwnedWorktree,
          mainRepoRoot: workspace.mainRepoRoot,
          createdAt: workspace.createdAt,
          updatedAt: workspace.updatedAt,
          archivedAt: workspace.archivedAt,
        };
        if (workspace.createdBy) view.createdBy = workspace.createdBy;
        return view;
      });
    },
    archiveWorkspace: (workspaceId) =>
      deps.archiveWorkspace(workspaceId, `worktrees-${randomUUID()}`),
    focusedAgentIds: () => deps.focusedAgentIds(),
    botName: (botId) => deps.botName(botId),
    scheduleName: (scheduleId) => deps.scheduleName(scheduleId),
    async isJAgentDeskOwnedPath(path) {
      try {
        const ownership = await isJAgentDeskOwnedWorktreeCwd(path, {
          jagentdeskHome: deps.jagentdeskHome,
          worktreesRoot: deps.worktreesRoot,
        });
        return ownership.allowed;
      } catch {
        return false;
      }
    },
    async runGit(args, cwd, options): Promise<BuiltinGitResult> {
      try {
        const result = await runGitCommand(args, {
          cwd,
          timeout: options?.timeoutMs ?? 30_000,
          acceptExitCodes: ANY_EXIT_CODE,
          envOverlay: { GIT_OPTIONAL_LOCKS: "0" },
        });
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode };
      } catch (error) {
        return {
          stdout: "",
          stderr: error instanceof Error ? error.message : String(error),
          exitCode: null,
        };
      }
    },
    invalidateWorktrees: () => deps.invalidateWorktrees(),
  };
}
