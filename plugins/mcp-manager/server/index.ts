import {
  MCP_MANAGER_REQUEST_TYPES,
  MCP_MANAGER_TIMELINE_PLUGIN_ID,
  type McpManagerRequest,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  getHostName,
  pluginMcpServers,
  sendPromptToAgent,
  type BuiltinServerHost,
  type BuiltinSessionContribution,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { mcpManagerInstruction, registerMcpManagerTools } from "./agent-tools.js";
import { isPluginMcpServerToolGroupEnabled } from "@jagentdesk/protocol/tool-groups";
import { McpManagerService } from "./service.js";
import { McpManagerSession } from "./session.js";

// MCP Manager built-in (spec 46, ADR-0078). The daemon is the MCP client: installed servers
// belong to the host (`<home>/mcp/`), secrets to the built-in secret store (`mcp-manager/<id>/`).
// Turning the plugin off stops every server session and takes the tools away from agents on
// their next turn; installed servers and secrets stay.
//
// Test seams (env, read once at daemon start): JAGENTDESK_MCP_REGISTRY_URL, _NPM_REGISTRY_URL,
// _PYPI_URL, _GITHUB_RAW_URL point the install sources at local fakes.

function unavailable(): BuiltinSessionContribution {
  return {
    handle() {
      throw new Error("MCP Manager is not running on this daemon");
    },
    stop() {},
  };
}

function endpointOverrides() {
  const env = process.env;
  return {
    ...(env.JAGENTDESK_MCP_REGISTRY_URL ? { registry: env.JAGENTDESK_MCP_REGISTRY_URL } : {}),
    ...(env.JAGENTDESK_MCP_NPM_REGISTRY_URL ? { npm: env.JAGENTDESK_MCP_NPM_REGISTRY_URL } : {}),
    ...(env.JAGENTDESK_MCP_PYPI_URL ? { pypi: env.JAGENTDESK_MCP_PYPI_URL } : {}),
    ...(env.JAGENTDESK_MCP_GITHUB_RAW_URL ? { githubRaw: env.JAGENTDESK_MCP_GITHUB_RAW_URL } : {}),
  };
}

export function register(host: BuiltinServerHost) {
  // Exists while the plugin is off too, so agents' "using" lists and records stay readable.
  const daemonService = host.daemonService(
    (context) => {
      const service = new McpManagerService({
        home: context.home,
        secretStore: context.secrets,
        logger: context.logger.child({ module: "mcp-manager" }),
        hostName: () => {
          try {
            return getHostName();
          } catch {
            return "this host";
          }
        },
        relayBaseUrl: () => {
          const relay = context.remoteDevices?.offerContext().relay ?? null;
          return relay ? `${relay.useTls ? "https" : "http"}://${relay.endpoint}` : null;
        },
        endpoints: endpointOverrides(),
        pluginServers: pluginMcpServers(context),
        pluginServerToolGroupEnabled: (id) =>
          isPluginMcpServerToolGroupEnabled(id, context.config.get().tools?.groups),
      });
      service.setAgentHooks({
        agentExists: (agentId) => Boolean(context.agentManager.getAgent(agentId)),
        appendTimeline: async (agentId, kind, id, data) => {
          await context.agentManager.appendTimelineItem(agentId, {
            type: "plugin",
            id,
            pluginId: MCP_MANAGER_TIMELINE_PLUGIN_ID,
            kind,
            version: 1,
            data: data as never,
          });
        },
        promptAgent: async (agentId, text) => {
          await sendPromptToAgent({
            agentManager: context.agentManager,
            agentStorage: context.agentStorage,
            agentId,
            prompt: text,
            source: { kind: "external-message", senderId: "mcp-manager", title: "MCP servers" },
            unarchive: false,
            logger: context.logger,
          });
        },
      });
      return service;
    },
    (service) => service.stopAll(),
  );

  const daemon = host.backgroundService((_services, scope) => {
    return {
      get service() {
        return daemonService.get(scope);
      },
      start: async () => {
        await daemonService.get(scope)?.initialize();
      },
      stop: async () => {
        await daemonService.get(scope)?.stopAll();
      },
    };
  });

  // Eager: the session forwards `mcp_manager.*` pushes before the client sends a request.
  host.rpc(
    "mcp_manager.",
    MCP_MANAGER_REQUEST_TYPES,
    (services) => {
      const service = services.service(daemon)?.service;
      if (!service) return unavailable();
      const session = new McpManagerSession(
        service,
        (message) => services.push(message),
        services.logger,
      );
      return {
        handle: (message) => session.handle(message as McpManagerRequest),
        start: () => session.start(),
        stop: () => session.stop(),
      };
    },
    { eager: true },
  );

  host.agentTools(
    (registerTool, context) => {
      const service = context.service(daemon)?.service;
      if (!service) return;
      registerMcpManagerTools(registerTool, { service, context });
    },
    { slot: "integrations" },
  );

  // The block names the servers this agent uses and the installed ones it does not; a change
  // (use, stop using, install, remove, new tools) resumes its runtime on the next turn so the
  // real tools `mcp__<id>__*` follow (spec 04 §27b.1).
  host.agentLaunchHints(({ service, agentId }) => {
    const mcp = service(daemon)?.service;
    if (!mcp) return null;
    return { instructions: [mcpManagerInstruction(mcp, agentId)] };
  });
  host.agentToolsVersion(
    ({ service, agentId }) => service(daemon)?.service?.toolsVersion(agentId) ?? "",
  );
}
