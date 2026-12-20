import {
  createDaemonSlot,
  type BuiltinServerHost,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { createRemoteExecAgentTools } from "./agent-tools.js";
import { handleRemoteExecMessage, remoteExecJobUpdated } from "./rpc.js";
import { createRemoteExecService } from "./service.js";
import type { RemoteExecService } from "./types.js";
import { createRemoteExecDeps } from "./wiring.js";
import { createRunPlan } from "./run-plan.js";

export const REMOTE_EXEC_RPC_METHODS = [
  "remote_exec.check_target.request",
  "remote_exec.get_job.request",
  "remote_exec.list_jobs.request",
  "remote_exec.list_targets.request",
  "remote_exec.read_job_output.request",
  "remote_exec.stop_job.request",
] as const;

/** The daemon's one remote execution engine (spec 33 / ADR-0044); null when it failed to build. */
export const remoteExecEngines = createDaemonSlot<RemoteExecService | null>();

export function register(host: BuiltinServerHost) {
  host.backgroundService((services) => {
    const ssh = services.ssh;
    let engine: RemoteExecService | null = null;
    // TEMP(remote-exec-engine): an engine that fails to come up only disables remote tasks.
    try {
      if (!ssh || !services.daemonId) throw new Error("SSH service is unavailable");
      engine = createRemoteExecService(
        createRemoteExecDeps({
          sshService: ssh,
          homeDir: services.home,
          daemonId: services.daemonId,
          logger: services.logger.child({ module: "remote-exec" }),
        }),
      );
      services.logger.info("Remote-exec service initialized");
    } catch (error) {
      services.logger.warn({ err: error }, "Remote-exec service unavailable");
    }
    remoteExecEngines.set(services, engine);
    let unsubscribe: (() => void) | undefined;
    return {
      start: async () => {
        // Job updates fan out to every trusted session; the emit gate drops sessions whose
        // scopes cannot read them (workspace.read).
        unsubscribe ??= engine?.onJobUpdated((job) => {
          // The agent that started the job hears of its end (core decides when: remote-job-notice.ts).
          services.agents?.noteRemoteJob?.(job);
          services.broadcastToTrustedSessions?.(remoteExecJobUpdated(job));
        });
        await engine?.start();
      },
      stop: async () => {
        unsubscribe?.();
        unsubscribe = undefined;
        await engine?.stop();
      },
    };
  });
  host.rpc("remote_exec.", REMOTE_EXEC_RPC_METHODS, (services) => ({
    handle: async (message) => {
      await handleRemoteExecMessage(
        remoteExecEngines.get(services) ?? null,
        message,
        services.push,
        services.provided("remote-devices.exec") ?? null,
      );
    },
    // Jobs belong to the daemon engine, not to the connection.
    stop: () => {},
  }));
  host.agentTools((registerTool, { callerAgentId, callerAgentTitle, services, provided }) => {
    const engine = services ? remoteExecEngines.get(services) : undefined;
    const storage = services?.ssh?.storage;
    const agents = services?.agents;
    if (!engine || !storage || !agents) return;
    // Paired desktop devices (Remote devices, spec 45.3 / ADR-0072 §6) are targets too.
    const devices = () => provided("remote-devices.exec") ?? null;
    for (const tool of createRemoteExecAgentTools({
      service: engine,
      // An advertised tool must work, so the whole set is only offered while at least
      // one SSH server opts into remote tasks or a device can run jobs (spec 33.7, 45.3).
      hasEnabledTarget: () =>
        storage.listServers().some((server) => server.remoteExec?.enabled) ||
        (devices()?.targets().length ?? 0) > 0,
      devices,
      callerAgentTitle: () => callerAgentTitle(),
      planRun: (input) =>
        createRunPlan({ ...input, daemonId: services.daemonId ?? "", homeDir: services.home }),
      callerCwd: () => (callerAgentId ? agents.cwd(callerAgentId) : null),
      callerAgentId,
      requestPermission: (agentId, request) => agents.requestHostToolPermission(agentId, request),
    })) {
      registerTool(
        tool.name,
        { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
        tool.handler,
      );
    }
  });
}
