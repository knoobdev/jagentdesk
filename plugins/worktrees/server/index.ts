import type {
  AgentManagerEvent,
  BuiltinDaemonContext,
  BuiltinServerHost,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { join } from "node:path";
import { WorktreeCreations } from "./creations.js";
import { WorktreeService } from "./service.js";

interface WorktreesDaemon {
  service: WorktreeService;
  stop(): void;
}

function createWorktreeService(context: BuiltinDaemonContext): WorktreesDaemon | null {
  const access = context.worktrees;
  if (!access) return null;
  const logger = context.logger.child({ module: "worktrees" });
  const agentManager = context.agentManager;
  const creations = new WorktreeCreations({
    dir: join(context.home, "worktrees"),
    readTimeline: (agentId) => agentManager.readAgentTimelineRows(agentId),
    onWarn: (error, message) => logger.warn({ err: error }, message),
  });
  // Through each session's emit gate, so only subscribed clients that know the event get it.
  const publish: ConstructorParameters<typeof WorktreeService>[0]["publish"] = (payload) => {
    const message: SessionOutboundMessage = { type: "worktrees.changed", payload };
    if (context.broadcastToTrustedSessions) context.broadcastToTrustedSessions(message);
  };
  const service = new WorktreeService({
    access,
    logger,
    creations,
    agents: {
      list: async () =>
        (await context.agentStorage.list())
          .filter((record) => !record.internal)
          .map((record) => Object.assign({}, record, { cwd: record.cwd })),
      status: (agentId) => agentManager.getAgent(agentId)?.lifecycle ?? null,
    },
    publish,
  });
  const invalidateWorktrees = () => access.invalidateWorktrees();
  async function recordToolCall(event: Extract<AgentManagerEvent, { type: "agent_stream" }>) {
    if (event.event.type !== "timeline") return;
    const item = event.event.item;
    if (item.type !== "tool_call" || item.detail.type !== "shell") return;
    const agentId = event.agentId;
    const atMs = event.timestamp ? Date.parse(event.timestamp) : Number.NaN;
    try {
      const changed = await creations.recordToolCall({
        agentId,
        agentCwd: agentManager.getAgent(agentId)?.cwd ?? null,
        item,
        atMs: Number.isFinite(atMs) ? atMs : Date.now(),
      });
      if (!changed) return;
      logger.info({ agentId }, "worktrees: an agent created a worktree with a shell command");
      invalidateWorktrees();
      publish({ listChanged: true });
    } catch (error) {
      logger.warn({ err: error, agentId }, "worktrees: recording a worktree creation failed");
    }
  }
  // Spec 03 §18: a finished shell call of an agent that ran `git worktree add` names its creator.
  const unsubscribe = agentManager.subscribe(
    (event) => {
      if (event.type === "agent_stream") void recordToolCall(event);
    },
    { replayState: false },
  );
  return {
    service,
    stop() {
      unsubscribe();
      service.stop();
    },
  };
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
        ? await service.cleanupIdle({
            ...(message.projectId ? { projectId: message.projectId } : {}),
            ...(message.repoRoot ? { repoRoot: message.repoRoot } : {}),
          })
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
  const worktrees = host.daemonService(createWorktreeService, (daemon) => daemon?.stop());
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
      handle: (message) => handle(worktrees.get(services.daemon)?.service, message, services.push),
      stop() {},
    }),
  );
}
