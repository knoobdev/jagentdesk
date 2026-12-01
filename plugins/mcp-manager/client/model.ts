import type { AgentPermissionRequest } from "@jagentdesk/protocol/agent-types";
import {
  type McpInstallCard,
  McpInstallPermissionMetadataSchema,
  type McpServerSummary,
  type McpTool,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import type { McpConnectState } from "./store";

// Pure view logic of the MCP Manager client, kept apart from the components for unit tests.

export type ConnectCardView =
  | { kind: "connect" }
  | { kind: "starting" }
  | { kind: "waiting" }
  | { kind: "connected" }
  | { kind: "timed_out" }
  | { kind: "failed"; message: string };

/** The card replaces an installed server with another pinned version: "Update {{name}} MCP to {{version}}?". */
export function isUpdateCard(card: McpInstallCard): card is McpInstallCard & { version: string } {
  return card.replaces && card.version !== null && card.version !== card.previousVersion;
}

/** What the card shows: the flow in progress wins, then the server's stored sign-in. */
export function connectCardView(
  state: McpConnectState,
  server: { auth: { connected: boolean }; status: string } | null,
): ConnectCardView {
  switch (state.phase) {
    case "starting":
      return { kind: "starting" };
    case "waiting":
      return { kind: "waiting" };
    case "connected":
      return { kind: "connected" };
    case "timed_out":
      return { kind: "timed_out" };
    case "failed":
      return { kind: "failed", message: state.message };
    case "idle":
      return server?.auth.connected && server.status !== "needs_sign_in"
        ? { kind: "connected" }
        : { kind: "connect" };
  }
}

export function toolHints(tool: McpTool, t: (key: string) => string): string[] {
  const hints: string[] = [];
  const annotations = tool.annotations ?? {};
  if (annotations.readOnlyHint) hints.push(t("mcpManager.detail.hints.readOnly"));
  if (annotations.destructiveHint) hints.push(t("mcpManager.detail.hints.destructive"));
  if (annotations.idempotentHint) hints.push(t("mcpManager.detail.hints.idempotent"));
  if (annotations.openWorldHint) hints.push(t("mcpManager.detail.hints.openWorld"));
  if (tool.needsApproval) hints.push(t("mcpManager.detail.hints.asksFirst"));
  return hints;
}

/** Where it came from, short: the source host, or the command/URL kind. */
export function sourceLabel(server: Pick<McpServerSummary, "sourceUrl" | "url" | "command">) {
  const link = server.sourceUrl ?? server.url;
  if (link) {
    try {
      return new URL(link).host;
    } catch {
      return link;
    }
  }
  return server.command;
}

export function readOAuthState(authorizeUrl: string): string | null {
  try {
    return new URL(authorizeUrl).searchParams.get("state");
  } catch {
    return null;
  }
}

export function readInstallCard(request: Pick<AgentPermissionRequest, "metadata">) {
  const parsed = McpInstallPermissionMetadataSchema.safeParse(request.metadata ?? null);
  return parsed.success ? parsed.data.mcpInstall : null;
}
