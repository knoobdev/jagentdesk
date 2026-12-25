import { useMemo } from "react";
import type { AgentMessage } from "@jagentdesk/protocol/agent-message";
import type { ToolCallDetail } from "@jagentdesk/protocol/agent-types";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { resolveToolCallIcon } from "@/utils/tool-call-icon";
import { buildToolCallPresentation, type ToolCallPresentation } from "./presentation";
import { useTargetAgentTitle } from "./use-target-agent-title";

/** One tool call or thought, as its row in the chat and the sheet that row opens both read it. */
export interface ToolCallSource {
  serverId?: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
  error?: unknown;
  status: "executing" | "running" | "completed" | "failed" | "canceled";
  detail?: ToolCallDetail;
  cwd?: string;
  metadata?: Record<string, unknown>;
  agentMessage?: AgentMessage;
  /** Session daemon client; the remote job card (spec 33.9) reads live job state through it. */
  client?: DaemonClient | null;
}

export function isToolCallRunning(status: ToolCallSource["status"]): boolean {
  return status === "running" || status === "executing";
}

/** The call's detail; a call that only has arguments and a result shows those. */
export function toolCallDetailOf({
  detail,
  args,
  result,
}: Pick<ToolCallSource, "detail" | "args" | "result">): ToolCallDetail | undefined {
  if (detail) return detail;
  if (args === undefined && result === undefined) return undefined;
  return { type: "unknown", input: args ?? null, output: result ?? null };
}

export function useToolCallPresentation({
  serverId,
  toolName,
  args,
  result,
  error,
  status,
  detail,
  cwd,
  metadata,
  agentMessage,
}: ToolCallSource): { detail: ToolCallDetail | undefined; presentation: ToolCallPresentation } {
  const effectiveDetail = useMemo(
    () => toolCallDetailOf({ detail, args, result }),
    [detail, args, result],
  );
  const targetAgentTitle = useTargetAgentTitle({ serverId, toolName, detail: effectiveDetail });
  const presentation = useMemo(
    () =>
      buildToolCallPresentation({
        agentMessage,
        toolName,
        status,
        error: error ?? null,
        detail: effectiveDetail,
        targetAgentTitle,
        metadata,
        cwd,
        resolveIcon: resolveToolCallIcon,
      }),
    [toolName, status, error, effectiveDetail, metadata, cwd, agentMessage, targetAgentTitle],
  );
  return { detail: effectiveDetail, presentation };
}
