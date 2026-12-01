import { type SessionInfo, type PermissionRuleset } from "@opencode/client";
import { type V2Api } from "./api.js";
import {
  type AgentLaunchContext,
  type AgentSessionConfig,
  type AgentOptionControl,
} from "../../../agent-sdk-types.js";
import { OpenCodeProviderOptionsSchema, buildOpenCodePermissionRules } from "../options.js";
import { modelRef } from "./mapping.js";
import { openCodeMcpToolName } from "./session-mcp.js";

export const controls: AgentOptionControl[] = [
  { type: "toggle", key: "auto_accept", label: "Auto-accept" },
];

export function permissionRules(config: AgentSessionConfig): PermissionRuleset {
  const rules =
    buildOpenCodePermissionRules(
      OpenCodeProviderOptionsSchema.parse(config.providerOptions ?? {}),
      undefined,
    ) ?? [];
  const grants: PermissionRuleset = (config.toolPolicy?.preapproved ?? []).map((grant) => ({
    action: openCodeMcpToolName(grant.server, grant.tool),
    resource: "*",
    effect: "allow",
  }));
  return [
    ...grants,
    ...rules.map((rule) => ({
      action: nativePermissionAction(rule.permission),
      resource: rule.pattern,
      effect: rule.action,
    })),
  ];
}

function nativePermissionAction(action: string): string {
  if (action === "bash") return "shell";
  if (action === "task") return "subagent";
  return action;
}

export async function applyResumeOverrides(
  client: V2Api,
  info: SessionInfo,
  overrides?: Partial<AgentSessionConfig>,
) {
  if (overrides?.modeId) {
    await client.session.switchAgent({
      sessionID: info.id,
      agent: overrides.modeId,
    });
    info.agent = overrides.modeId;
  }
  if (overrides?.model || overrides?.thinkingOptionId !== undefined) {
    const id = overrides.model ?? (info.model && `${info.model.providerID}/${info.model.id}`);
    if (!id) throw new Error("Select an OpenCode model before changing its variant");
    const variant =
      overrides.thinkingOptionId === undefined ? info.model?.variant : overrides.thinkingOptionId;
    const model = modelRef(id, variant);
    await client.session.switchModel({ sessionID: info.id, model });
    info.model = model;
  }
}

// Agent identity env is applied per session through `session.environment` on every server. Custom
// MCP and any other env key need either the session path (the shared server reports
// `features.mcpTools`) or, on the legacy path, a server of the agent's own (spec 33.7).
const V2_SESSION_ENV_KEYS = new Set([
  "JAGENTDESK_AGENT_ID",
  "JAGENTDESK_AGENT_CWD",
  "JAGENTDESK_WORKSPACE_ID",
  // The agent shim PATH and BROWSER (spec 04 §27b item 3b) are the same for every agent.
  "PATH",
  "BROWSER",
]);

export function requiresDedicatedV2Server(
  config: AgentSessionConfig,
  launch?: AgentLaunchContext,
): boolean {
  if (Object.keys(config.mcpServers ?? {}).length > 0) return true;
  return Object.keys(launch?.env ?? {}).some((key) => !V2_SESSION_ENV_KEYS.has(key));
}
