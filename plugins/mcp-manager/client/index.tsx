import {
  MCP_CONNECTED_TIMELINE_KIND,
  MCP_CONNECT_TIMELINE_KIND,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import type { BuiltinClientHost } from "../../../packages/app/src/plugins/builtin/host-api";
import { installMcpOAuthForwarding } from "./connect";
import { ConnectTimelineRow, ConnectedTimelineRow } from "./connect-card";
import { installPermissionCard } from "./install-card";
import { McpAgentPill } from "./pill";
import { McpServersSettingsPage } from "./settings-page";

// MCP Manager built-in client (spec 46, ADR-0078): the install card inside core's permission card,
// the Connect card and "connected" row in chat, the "MCP" tracker pill, and Settings → host →
// MCP servers. Sign-in redirects (`jagentdesk://mcp/oauth`) go to the daemon that started them.
export function register(app: BuiltinClientHost) {
  installMcpOAuthForwarding();
  app.permissionCard("mcp-install", installPermissionCard);
  app.timelineRenderer(MCP_CONNECT_TIMELINE_KIND, ConnectTimelineRow);
  app.timelineRenderer(MCP_CONNECTED_TIMELINE_KIND, ConnectedTimelineRow);
  app.agentTrack("mcp", McpAgentPill);
  app.hostSettingsPage("mcp-servers", McpServersSettingsPage);
}
