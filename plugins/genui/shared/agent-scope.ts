/** Session labels are on the open request, before the agent has run a turn. */
export function shouldSkipSpawnedAgent(enabled: boolean, labels: Readonly<Record<string, string>> = {}): boolean {
  return enabled && Boolean(labels["jagentdesk.parent-agent-id"]?.trim()) && labels["usage-router"] !== "handoff";
}

/** Metadata key that marks an agent whose instructions are added when its session opens. */
export const DEFERRED_INSTRUCTIONS_KEY = "genui.deferredInstructions";

/**
 * Can this host deliver instructions at session open, so create time may leave them out?
 *
 * Paseo does not tell a plugin its host version, so this reads the shape of the create request.
 * The SDK history (@jagentdesk/plugin) shows when each piece arrived:
 *   0.14.0  open-hook `labels` (already there)
 *   0.16.0  `metadata` on the create and open requests
 *   0.17.0  `appendSystemPrompt` on the open request
 *   0.18.0  `workspaceId` on the create request
 * `metadata` alone is not enough: a 0.16 host stores it but ignores `appendSystemPrompt`, and an
 * agent created there would never get its instructions. `workspaceId` arrived one release after
 * `appendSystemPrompt` and is present (null or a string) on every later create request, so
 * requiring both means the host is 0.18 or newer and honors `appendSystemPrompt`. If either is
 * missing we report false and the caller keeps the create-time path.
 */
export function canDeferInstructions(request: object): boolean {
  const { metadata, workspaceId } = request as { metadata?: unknown; workspaceId?: unknown };
  return typeof metadata === "object" && metadata !== null && workspaceId !== undefined;
}

/** True when create time left this agent's instructions for the open hook to add. */
export function hasDeferredInstructions(metadata: Readonly<Record<string, unknown>> | undefined): boolean {
  return metadata?.[DEFERRED_INSTRUCTIONS_KEY] === true;
}
