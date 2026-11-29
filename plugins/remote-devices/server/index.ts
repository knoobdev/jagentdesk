import {
  createDaemonSlot,
  type BuiltinDaemonScope,
  type BuiltinServerHost,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { DeviceJobs } from "./jobs.js";
import { createDeviceAgentTools } from "./agent-tools.js";
import { REMOTE_DEVICES_RPC_METHODS, createRemoteDevicesSession } from "./rpc.js";
import { RemoteDevicesService } from "./service.js";

/** The daemon's one Remote devices engine (spec 45 / ADR-0072); null when it failed to build. */
export const remoteDevicesEngines = createDaemonSlot<RemoteDevicesService | null>();

/** `remote_*` jobs on devices, per daemon; Remote tasks reads it through the port. */
const deviceJobs = new WeakMap<BuiltinDaemonScope, DeviceJobs>();

export function register(host: BuiltinServerHost) {
  host.backgroundService((services, daemon) => {
    let engine: RemoteDevicesService | null = null;
    try {
      const remote = services.remoteDevices;
      if (!remote) throw new Error("Device ingress is unavailable");
      engine = new RemoteDevicesService({
        home: services.home,
        logger: services.logger.child({ module: "remote-devices" }),
        host: remote,
        broadcast: (message) => services.broadcastToTrustedSessions?.(message as never),
        requestPermission: async (agentId, ask) => {
          const agents = services.agents;
          if (!agents) return false;
          const decision = await agents.requestHostToolPermission(agentId, {
            kind: "tool",
            ...ask,
          });
          return decision.behavior === "allow";
        },
      });
    } catch (error) {
      services.logger.warn({ err: error }, "Remote devices unavailable");
    }
    remoteDevicesEngines.set(services, engine);
    if (engine) deviceJobs.set(daemon, new DeviceJobs(engine, services.home));
    return {
      start: () => {
        engine?.start();
      },
      stop: () => {
        engine?.stop();
      },
    };
  });
  host.provide("remote-devices.exec", (daemon) => deviceJobs.get(daemon));
  host.rpc("remote_devices.", REMOTE_DEVICES_RPC_METHODS, (services) =>
    createRemoteDevicesSession({
      service: remoteDevicesEngines.get(services) ?? null,
      home: services.home,
      push: services.push,
    }),
  );
  host.agentTools((registerTool, context) => {
    const services = context.services;
    const engine = services ? remoteDevicesEngines.get(services) : undefined;
    if (!engine) return;
    // Tools exist once a device is paired, so agents on hosts without devices see none.
    if (engine.registry.list().length === 0) return;
    const agentId = context.callerAgentId;
    for (const tool of createDeviceAgentTools({
      service: engine,
      callerAgentId: agentId,
      callerAgentTitle: () => context.callerAgentTitle(),
      callerCwd: () => (agentId ? (services?.agents?.cwd(agentId) ?? null) : null),
      requestPermission: async (ask) => {
        if (!agentId) return false;
        const decision = await context.requestPermission(agentId, { kind: "tool", ...ask });
        return decision.behavior === "allow";
      },
    })) {
      registerTool(
        tool.name,
        { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
        tool.handler,
      );
    }
  });
}
