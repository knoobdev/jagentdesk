import { SIGNOZ_REQUEST_TYPES, type SignozRequest } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type {
  BuiltinServerHost,
  BuiltinSessionContribution,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  anyWritableConnection,
  createSignozAgentTools,
  signozAgentInstruction,
} from "./agent-tools.js";
import { SignozService } from "./service.js";
import { SignozSession } from "./session.js";

// SigNoz built-in (spec 43, ADR-0069): one daemon-wide connection service; every session, agent
// tool and launch hint reads it. Records under <home>/builtin-plugins/signoz, secrets in the
// built-in secret store.

function unavailable(): BuiltinSessionContribution {
  return {
    handle() {
      throw new Error("SigNoz service is not running on this daemon");
    },
    stop() {},
  };
}

export function register(host: BuiltinServerHost) {
  const daemon = host.backgroundService((core) => {
    const service = new SignozService({
      builtinDir: SignozService.builtinDir(core.home),
      secrets: core.secrets,
      logger: core.logger.child({ module: "signoz" }),
    });
    return {
      service,
      start: () => service.initialize(),
      stop: () => undefined,
    };
  });
  // Eager: the session forwards `signoz.connections.changed` before the first request.
  host.rpc(
    "signoz.",
    SIGNOZ_REQUEST_TYPES,
    (services) => {
      const signoz = services.service(daemon);
      if (!signoz) return unavailable();
      const session = new SignozSession(
        signoz.service,
        (message) => services.push(message),
        services.logger,
      );
      return {
        handle: (message) => session.handle(message as SignozRequest),
        start: () => session.start(),
        stop: () => session.stop(),
      };
    },
    { eager: true },
  );
  // Reads auto-run; writes exist only while an Editor/Admin connection exists and always raise
  // the permission card (spec 43.2).
  host.agentTools(
    (registerTool, context) => {
      const signoz = context.service(daemon);
      if (!signoz) return;
      const tools = createSignozAgentTools({
        service: signoz.service,
        callerAgentId: context.callerAgentId,
        requestPermission: (agentId, request) => context.requestPermission(agentId, request),
        includeWrites: anyWritableConnection(signoz.service),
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
  // The instruction names each connection with its role, so a role change (Viewer → Editor)
  // changes the hints and the agent's runtime picks up the write group on its next turn.
  host.agentLaunchHints(({ service }) => {
    const signoz = service(daemon);
    if (!signoz) return null;
    const { connections } = signoz.service.list();
    if (connections.length === 0) return null;
    return { instructions: [signozAgentInstruction(connections)] };
  });
}
