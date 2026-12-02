/**
 * Session messages that get a zod-aot generated validator. Every other daemon message is
 * validated by its zod schema, which every client builds anyway (`messages.ts`).
 *
 * Generated code pays off only for large or frequent messages: on V8 it is ~40x faster than zod
 * on a 150-entry timeline page and ~2x on a stream chunk. For the rest it cost far more than it
 * saved: one validator per message type was 13.5 MB of source (10.5 MiB of the desktop's
 * 26.6 MiB startup bundle) and +23 MB of renderer heap, for RPC responses that arrive once.
 *
 * Add a type here when it carries agent timelines, agent snapshots or lists that grow with use,
 * or arrives many times a second. See docs/protocol-validation.md.
 */
export const GENERATED_SESSION_OUTBOUND_MESSAGE_TYPES = [
  // Streaming
  "agent_stream",
  "hub.execution.agent.stream",
  // Timelines
  "fetch_agent_timeline_response",
  "agent.timeline.set_subscription.response",
  "agent.provider_subagents.timeline.get.response",
  "agent.provider_subagents.update",
  // Agent snapshots and lists
  "fetch_agents_response",
  "fetch_agent_response",
  "fetch_agent_history_response",
  "agent_update",
  "agent_status",
  // Workspaces, checkouts, files
  "fetch_workspaces_response",
  "workspace_update",
  "checkout_status_update",
  "checkout_diff_update",
  "subscribe_checkout_diff_response",
  "file_explorer_response",
  // Provider snapshots (hundreds of KB)
  "get_providers_snapshot_response",
  "providers_snapshot_update",
] as const;
