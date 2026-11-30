import type { ReactElement } from "react";
import { useInspectedAgentId } from "@/panels/builtin-inspector-panel";
import { ProgressView } from "./progress-view";

/** Inspector tab (desktop): the inspected agent's progress (ADR-0073 §5). */
export function ProgressPane({
  serverId,
  workspaceId = null,
}: {
  serverId: string;
  workspaceId?: string | null;
}): ReactElement {
  const agentId = useInspectedAgentId(serverId, workspaceId);
  return <ProgressView serverId={serverId} agentId={agentId} />;
}
