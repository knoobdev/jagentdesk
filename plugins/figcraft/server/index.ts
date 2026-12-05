import path from "node:path";
import {
  FIGCRAFT_REQUEST_TYPES,
  type FigcraftRequest,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  getHostName,
  pluginMcpServers,
  type BuiltinServerHost,
  type BuiltinSessionContribution,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { FigcraftService } from "./service.js";
import { FigcraftSession } from "./session.js";

// FigCraft built-in (spec 48, ADR-0086), off by default. Turning it on installs the pinned
// FigCraft release (SHA-256 checked) under `<home>/builtin-plugins/figcraft`, registers the
// `figcraft` MCP server in MCP Manager's built-in list and answers `figcraft.*`. Turning it off
// stops every `figcraft-cli` process and removes the MCP server; designs, Figma accounts and the
// install stay on disk. Nothing runs or downloads while it is off (spec 47, A48.5).
//
// Test seams (env, read when the service starts): JAGENTDESK_FIGCRAFT_RELEASE_URL (release
// downloads), JAGENTDESK_FIGCRAFT_FIGMA_API_URL / _FIGMA_AUTH_URL (Figma REST and OAuth),
// JAGENTDESK_FIGCRAFT_FIGMA_MCP_URL (Figma's Remote MCP endpoint given to the Codex client).

function unavailable(): BuiltinSessionContribution {
  return {
    handle() {
      throw new Error("FigCraft is not running on this daemon");
    },
    stop() {},
  };
}

function hostName(): string {
  try {
    return getHostName();
  } catch {
    return "this host";
  }
}

export function register(host: BuiltinServerHost) {
  const daemon = host.backgroundService((core, scope) => {
    let unregister: (() => void) | null = null;
    let unsubscribe: (() => void) | null = null;
    let unregisterFigma: (() => void) | null = null;
    const unsubscribeFigma: (() => void)[] = [];
    const service = new FigcraftService({
      rootDir: path.join(core.home, "builtin-plugins", "figcraft"),
      secrets: core.secrets,
      logger: core.logger.child({ module: "figcraft" }),
      projects: () => projectsRef.get(scope) ?? undefined,
      hostName,
    });
    const registry = pluginMcpServers(core);
    return {
      service,
      start: async () => {
        unregister = registry.register(service.mcp);
        // Tool list arrives after install: MCP Manager rebuilds the agents' catalogs.
        unsubscribe = service.onStatus(() => registry.changed());
        // `figma` (ADR-0086 §2b) follows the account and the connection: registered while a
        // Figma account is connected and the connection is Ready; tool list changes re-announce.
        const syncFigma = () => {
          const wanted = service.figmaMcpWanted();
          if (wanted && !unregisterFigma) unregisterFigma = registry.register(service.figmaMcp);
          else if (!wanted && unregisterFigma) {
            unregisterFigma();
            unregisterFigma = null;
          } else if (wanted) registry.changed();
        };
        unsubscribeFigma.push(
          service.onRemoteChange(syncFigma),
          service.accounts.onChange(syncFigma),
        );
        syncFigma();
        await service.start();
        registry.changed();
      },
      stop: async () => {
        unregister?.();
        unregister = null;
        unsubscribe?.();
        unsubscribe = null;
        for (const off of unsubscribeFigma.splice(0)) off();
        unregisterFigma?.();
        unregisterFigma = null;
        await service.stop();
      },
    };
  });
  // Projects (workspace roots) come from the daemon context, which only daemon services see.
  const projectsRef = host.daemonService((context) => context.projects ?? null);

  // Eager: install progress and account changes are pushed before the first request.
  host.rpc(
    "figcraft.",
    FIGCRAFT_REQUEST_TYPES,
    (services) => {
      const running = services.service(daemon);
      if (!running) return unavailable();
      const session = new FigcraftSession(
        running.service,
        (message) => services.push(message),
        services.logger,
        services.downloads,
      );
      return {
        handle: (message) => session.handle(message as FigcraftRequest),
        start: () => session.start(),
        stop: () => session.stop(),
      };
    },
    { eager: true },
  );
}
