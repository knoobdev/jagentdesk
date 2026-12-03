import { staticHostSupport } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import type {
  BuiltinCoreServices,
  BuiltinDaemonScope,
  BuiltinServerHost,
  BuiltinSessionContribution,
  BuiltinSessionServices,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { registerSimulatorTools } from "./agent-tools.js";
import { clearGrantsWhenSessionsEnd } from "./devices/agent-grants.js";
import { PhysicalDeviceHub } from "./devices/hub.js";
import { createSideloadDeviceSigner } from "./devices/sideload-signer.js";
import { DevicesSession } from "./session.js";
import { SimulatorService } from "./simulator/simulator-service.js";

/**
 * Spec 27 / ADR-0033: one owner for physical phones and tablets, shared by every client session
 * and every agent's sim_* tools. Touch setup signs WebDriverAgent with an Apple account of the
 * Sideload built-in, reached through its `sideload.signer` port (ADR-0085); with Sideload off it
 * answers `sideload_unavailable`, and an iPhone whose WebDriverAgent is already signed keeps
 * working.
 */
class DevicesDaemon {
  readonly physicalDevices: PhysicalDeviceHub;
  constructor(core: BuiltinCoreServices, scope: BuiltinDaemonScope) {
    this.physicalDevices = new PhysicalDeviceHub({
      jagentdeskHome: core.home,
      logger: core.logger,
      signer: createSideloadDeviceSigner(() => scope.enabledPort("sideload.signer") ?? null),
    });
    // An agent's device grants end with its provider session (spec 27.6).
    if (core.daemonHooks.subscribeAgentEvents)
      clearGrantsWhenSessionsEnd(core.daemonHooks.subscribeAgentEvents, this.physicalDevices);
  }
  start() {}
  stop() {
    this.physicalDevices.dispose();
  }
}

const SIMULATOR_REQUESTS = [
  "simulator/action",
  "simulator/button",
  "simulator/catalog",
  "simulator/create",
  "simulator/describe-ui",
  "simulator/input-text",
  "simulator/install-app",
  "simulator/install-batch",
  "simulator/launch-app",
  "simulator/list",
  "simulator/logs/subscribe",
  "simulator/logs/unsubscribe",
  "simulator/open-url",
  "simulator/physical/disable",
  "simulator/physical/enable",
  "simulator/physical/prepare",
  "simulator/screen/subscribe",
  "simulator/screen/unsubscribe",
  "simulator/screenshot",
  "simulator/slim",
  "simulator/subscribe",
  "simulator/swipe",
  "simulator/tap",
  "simulator/terminate-app",
  "simulator/unslim",
  "simulator/unsubscribe",
] as const;
// ADR-0080 RPCs follow the dotted naming (docs/rpc-namespacing.md). They act on the same client's
// screen subscriptions, so both namespaces share one DevicesSession per client session.
const SIMULATOR_DOTTED_REQUESTS = [
  "simulator.input.press_key.request",
  "simulator.screen.request_keyframe.request",
] as const;

export function register(host: BuiltinServerHost) {
  const daemon = host.backgroundService((core, scope) => new DevicesDaemon(core, scope));
  const sessions = new WeakMap<BuiltinSessionServices, DevicesSession>();
  const devicesSession = (services: BuiltinSessionServices): BuiltinSessionContribution => {
    let session = sessions.get(services);
    if (!session) {
      session = new DevicesSession(services, services.service(daemon)?.physicalDevices ?? null);
      sessions.set(services, session);
    }
    const owned = session;
    return {
      handle: (message) => owned.handle(message),
      stop: () => {
        if (sessions.get(services) !== owned) return;
        sessions.delete(services);
        owned.stop();
      },
    };
  };
  host.rpc("simulator/", SIMULATOR_REQUESTS, devicesSession);
  host.rpc("simulator.", SIMULATOR_DOTTED_REQUESTS, devicesSession);
  host.agentTools(
    (registerTool, context) => {
      const hub = context.service(daemon)?.physicalDevices ?? null;
      // Spec 24.5: tools a host cannot run are not offered. Spec 27.6: physical devices
      // (adb/go-ios run on every host OS) keep sim_* registered off macOS.
      const support = staticHostSupport(process.platform, process.arch);
      if (!support.iosSimulators && !hub) return;
      registerSimulatorTools({
        registerTool,
        iosSimulators: support.iosSimulators,
        access: {
          hub,
          callerAgentId: context.callerAgentId ?? undefined,
          agentTitle: () => context.callerAgentTitle() ?? "this agent",
          requestPermission: context.requestPermission,
        },
      });
    },
    { slot: "late" },
  );
  // Workbench's sim_install_batch installs through the same simulator control plane.
  const simulatorInstaller = new SimulatorService();
  host.provide("devices.simulator-installer", () => simulatorInstaller);
}
