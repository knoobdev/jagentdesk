import type {
  BuiltinDaemonContext,
  BuiltinServerHost,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { WorktreeService } from "./service.js";

function createWorktreeService(context: BuiltinDaemonContext): WorktreeService | null {
  const access = context.worktrees;
  if (!access) return null;
  const logger = context.logger.child({ module: "worktrees" });
  return new WorktreeService({
    access,
    logger,
    agents: {
      list: async () => (await context.agentStorage.list()).filter((record) => !record.internal),
      status: (agentId) => context.agentManager.getAgent(agentId)?.lifecycle ?? null,
    },
    // Through each session's emit gate, so only subscribed clients that know the event get it.
    publish: (payload) => {
      const message: SessionOutboundMessage = { type: "worktrees.changed", payload };
      if (context.broadcastToTrustedSessions) context.broadcastToTrustedSessions(message);
    },
  });
}

async function handle(
  service: WorktreeService | undefined | null,
  message: SessionInboundMessage,
  push: (message: SessionOutboundMessage) => void,
): Promise<void> {
  const unavailable = "Worktree management is not available on this host";
  switch (message.type) {
    case "worktrees.list.request": {
      if (!service) {
        push({
          type: "worktrees.list.response",
          payload: {
            requestId: message.requestId,
            worktrees: [],
            projects: [],
            error: unavailable,
          },
        });
        return;
      }
      const result = await service.list({
        ...(message.projectId ? { projectId: message.projectId } : {}),
        ...(message.agentId ? { agentId: message.agentId } : {}),
      });
      push({
        type: "worktrees.list.response",
        payload: { ...result, requestId: message.requestId },
      });
      return;
    }
    case "worktrees.size.refresh.request": {
      const queued = service ? await service.refreshSizes(message.paths) : 0;
      push({
        type: "worktrees.size.refresh.response",
        payload: { requestId: message.requestId, queued, error: service ? null : unavailable },
      });
      return;
    }
    case "worktrees.remove.request": {
      const result = service
        ? await service.remove({
            path: message.path,
            force: message.force,
            deleteBranch: message.deleteBranch,
          })
        : {
            path: message.path,
            removed: false,
            deletedBranch: null,
            archivedWorkspaceIds: [],
            blocker: "failed",
            error: unavailable,
          };
      push({
        type: "worktrees.remove.response",
        payload: { ...result, requestId: message.requestId },
      });
      return;
    }
    case "worktrees.cleanup_idle.request": {
      const result = service
        ? await service.cleanupIdle(message.projectId ? { projectId: message.projectId } : {})
        : { removedPaths: [], failed: [], error: unavailable };
      push({
        type: "worktrees.cleanup_idle.response",
        payload: { ...result, requestId: message.requestId },
      });
      return;
    }
    case "worktrees.prune.request": {
      const result = service
        ? await service.prune(message.repoRoot)
        : { prunedPaths: [], error: unavailable };
      push({
        type: "worktrees.prune.response",
        payload: { ...result, requestId: message.requestId },
      });
      return;
    }
    default:
      return;
  }
}

export function register(host: BuiltinServerHost) {
  const worktrees = host.daemonService(createWorktreeService, (service) => service?.stop());
  host.rpc(
    "worktrees.",
    [
      "worktrees.list.request",
      "worktrees.size.refresh.request",
      "worktrees.remove.request",
      "worktrees.cleanup_idle.request",
      "worktrees.prune.request",
    ],
    (services) => ({
      handle: (message) => handle(worktrees.get(services.daemon), message, services.push),
      stop() {},
    }),
  );
}
