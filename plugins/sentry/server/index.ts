import { SENTRY_REQUEST_TYPES, type SentryRequest } from "@jagentdesk/protocol/sentry/rpc-schemas";
import type {
  BuiltinServerHost,
  BuiltinSessionContribution,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  anyTriageConnection,
  createSentryAgentTools,
  sentryAgentInstruction,
} from "./agent-tools.js";
import { SentryService } from "./service.js";
import { SentrySession } from "./session.js";

// Sentry built-in (spec 44, ADR-0070): one daemon-wide connection service; every session, agent
// tool and launch hint reads it. Records under <home>/builtin-plugins/sentry, secrets in the
// built-in secret store.

function unavailable(): BuiltinSessionContribution {
  return {
    handle() {
      throw new Error("Sentry service is not running on this daemon");
    },
    stop() {},
  };
}

export function register(host: BuiltinServerHost) {
  const daemon = host.backgroundService((core) => {
    const service = new SentryService({
      builtinDir: SentryService.builtinDir(core.home),
      secrets: core.secrets,
      logger: core.logger.child({ module: "sentry" }),
    });
    return {
      service,
      start: () => service.initialize(),
      stop: () => undefined,
    };
  });
  // Eager: the session forwards `sentry.connections.changed` and sign-in results before the
  // first request.
  host.rpc(
    "sentry.",
    SENTRY_REQUEST_TYPES,
    (services) => {
      const sentry = services.service(daemon);
      if (!sentry) return unavailable();
      const session = new SentrySession(
        sentry.service,
        (message) => services.push(message),
        services.logger,
      );
      return {
        handle: (message) => session.handle(message as SentryRequest),
        start: () => session.start(),
        stop: () => session.stop(),
      };
    },
    { eager: true },
  );
  // Reads auto-run; writes exist only while a Can triage connection exists and always raise the
  // permission card (spec 44.2).
  host.agentTools(
    (registerTool, context) => {
      const sentry = context.service(daemon);
      if (!sentry) return;
      const tools = createSentryAgentTools({
        service: sentry.service,
        callerAgentId: context.callerAgentId,
        requestPermission: (agentId, request) => context.requestPermission(agentId, request),
        includeWrites: anyTriageConnection(sentry.service),
      });
      for (const tool of tools)
        registerTool(
          tool.name,
          { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
          tool.handler,
        );
    },
    { slot: "integrations" },
  );
  // The instruction names each connection with its access level, so a change (Read only → Can
  // triage) changes the hints and the agent's runtime picks up the write group on its next turn.
  host.agentLaunchHints(({ service }) => {
    const sentry = service(daemon);
    if (!sentry) return null;
    const { connections } = sentry.service.list();
    if (connections.length === 0) return null;
    return { instructions: [sentryAgentInstruction(connections)] };
  });
}
