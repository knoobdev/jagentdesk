import type {
  BuiltinCoreServices,
  BuiltinServerHost,
  BuiltinSessionContribution,
  BuiltinSessionServices,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { createSideloadAgentTools } from "./agent-tools.js";
import { SideloadService } from "./sideload-service.js";
import { SideloadSession } from "./session.js";

// The 26.12.4 acceptance run shortens the refresh cycle with these; not user settings.
function envNumber(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}
function positiveEnvNumber(name: string): number | undefined {
  const value = envNumber(name);
  return value !== undefined && value > 0 ? value : undefined;
}

/**
 * Sideload (spec 26, ADR-0032, ADR-0085) owns Apple accounts, certificates, signing, installs and
 * the hourly refresh job. Its secrets stay in <home>/sideload, so turning it off keeps them; the
 * refresh job and device scans stop with the plugin. Prompts, progress and notices fan out to
 * every client.
 */
class SideloadDaemon {
  readonly service: SideloadService;
  constructor(core: BuiltinCoreServices) {
    this.service = new SideloadService({
      jagentdeskHome: core.home,
      logger: core.logger,
      broadcast: (message) => core.daemonHooks.broadcast?.(message),
      pushNotification: (notice) => core.daemonHooks.pushNotification?.(notice),
      refreshIntervalMs: positiveEnvNumber("JAGENTDESK_SIDELOAD_REFRESH_INTERVAL_MS"),
      clockOffsetMs: envNumber("JAGENTDESK_SIDELOAD_CLOCK_OFFSET_MS"),
    });
  }
  start() {
    return this.service.initialize();
  }
  stop() {
    this.service.dispose();
  }
}

const SIDELOAD_REQUESTS = [
  "sideload.accounts.add.request",
  "sideload.accounts.list.request",
  "sideload.accounts.remove.request",
  "sideload.accounts.set_anisette.request",
  "sideload.accounts.set_keep_signed_in.request",
  "sideload.app_ids.list.request",
  "sideload.apps.forget.request",
  "sideload.apps.list.request",
  "sideload.apps.refresh.request",
  "sideload.apps.refresh_all.request",
  "sideload.apps.uninstall.request",
  "sideload.auth.respond.request",
  "sideload.certs.list.request",
  "sideload.certs.revoke.request",
  "sideload.devices.list.request",
  "sideload.export.start.request",
  "sideload.host.browse.request",
  "sideload.install.cancel.request",
  "sideload.install.start.request",
  "sideload.ipa.inspect.request",
  "sideload.ipa.upload.request",
] as const;

export function register(host: BuiltinServerHost) {
  const daemon = host.backgroundService((core) => new SideloadDaemon(core));
  const sideloadSession = (services: BuiltinSessionServices): BuiltinSessionContribution => {
    const service = services.service(daemon)?.service;
    if (!service)
      return {
        handle() {
          throw new Error("Sideload is not running on this daemon");
        },
        stop() {},
      };
    const session = new SideloadSession({
      emit: (message) => services.push(message),
      service,
      logger: services.logger,
    });
    return { handle: (message) => session.handle(message), stop() {} };
  };
  host.rpc("sideload.", SIDELOAD_REQUESTS, sideloadSession);
  host.rpc("android.", ["android.install.start.request"], sideloadSession);
  // Installs raise a permission card (spec 26.10).
  host.agentTools(
    (registerTool, context) => {
      const service = context.service(daemon)?.service;
      if (!service) return;
      for (const tool of createSideloadAgentTools({
        service,
        callerAgentId: context.callerAgentId,
        requestPermission: context.requestPermission,
      }))
        registerTool(
          tool.name,
          { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
          tool.handler,
        );
    },
    { slot: "accounts" },
  );
  // Devices signs WebDriverAgent for iPhone touch with a Sideload account (spec 27.4, ADR-0036).
  host.provide("sideload.signer", (scope) => scope.service(daemon)?.service);
}
