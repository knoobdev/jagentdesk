import type { ComponentType } from "react";
import type { AgentPermissionRequest } from "@jagentdesk/protocol/agent-types";
import { builtinClientRegistry } from "./loaded";

export interface MatchedBuiltinPermissionCard {
  match: unknown;
  Body: ComponentType<{ match: unknown; request: AgentPermissionRequest }>;
}

/** The first feature card body that recognizes this permission request, if any. */
export function matchBuiltinPermissionCard(
  request: AgentPermissionRequest,
): MatchedBuiltinPermissionCard | null {
  for (const card of builtinClientRegistry.permissionCards()) {
    const match = card.match(request);
    if (match !== null) return { match, Body: card.Body };
  }
  return null;
}
