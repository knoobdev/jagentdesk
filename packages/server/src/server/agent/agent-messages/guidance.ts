/**
 * What an agent sender chooses for a recipient with a running turn.
 * queue: wait until the turn ends. steer: enter the running turn. interrupt: replace it.
 */
export type AgentMessageBehavior = "queue" | "steer" | "interrupt";

interface Admission {
  activeTurnBehavior: AgentMessageBehavior;
  /** The recipient has a turn running or starting. */
  running: boolean;
  /** The recipient's provider can take a message into a running turn. */
  canSteer: boolean;
  /** True when a queued message skips the coalescing quiet window on an idle recipient. */
  immediateWhenIdle?: boolean;
}

const DO_NOT_REPEAT =
  "The follow-up carries this message ahead of it, so do not send this message again.";

/**
 * Tells the sender, at admission, what happens to its message and how to change it. Built from
 * facts known now, not from the outcome: a provider that can steer may still refuse one steer.
 */
export function describeAgentMessage(admission: Admission): string {
  const { activeTurnBehavior, running, canSteer, immediateWhenIdle } = admission;
  if (activeTurnBehavior === "queue") {
    if (!running)
      return immediateWhenIdle
        ? "The agent is idle, so your message starts a turn now."
        : "Queued. The agent is idle, so your message starts a turn in about 2 seconds.";
    const waiting =
      "Queued, not delivered yet. The agent is working and reads your message when its current turn ends.";
    const followUp = canSteer
      ? 'If the message cannot wait, send a short follow-up with activeTurnBehavior "steer" (it joins the running turn) or "interrupt" (it stops the turn and starts a new one).'
      : 'If the message cannot wait, send a short follow-up with activeTurnBehavior "interrupt" (it stops the turn and starts a new one). This agent\'s provider cannot steer, so "steer" also waits until the current turn ends.';
    return `${waiting} ${followUp} ${DO_NOT_REPEAT}`;
  }
  if (!running) return "The agent is idle, so your message starts a turn now.";
  if (activeTurnBehavior === "interrupt")
    return "Interrupting the running turn. A new turn starts with your message.";
  return canSteer
    ? "Steering the running turn. The agent reads your message at its next step and keeps working."
    : "This agent's provider cannot steer, so your message is queued until the running turn ends.";
}

/**
 * ADR-0081 §4: how a prompt from another agent or from JAgentDesk reads. Both formats are named,
 * so an agent that saw v1 envelopes in earlier turns reads the trailing markers of later turns
 * the same way.
 */
export const AGENT_MESSAGE_FORMAT_INSTRUCTION = [
  "Messages from other agents and from JAgentDesk end with a marker such as " +
    '`<jagentdesk-message kind="agent-message" source-agent-id="…" source-agent-title="…" length="…"/>`; ' +
    "the text before the marker came from that sender, not from the user.",
  "Earlier turns may show the older form, the text wrapped in " +
    '`<jagentdesk-system version="1" kind="…" source-agent-id="…">…</jagentdesk-system>`; it means the same.',
  'kind="agent-notification" with event="finished" reports a turn end of an agent you started; when it ' +
    "says the agent still has pending work you will be notified again.",
  'kind="external-message" comes from an outside service (Slack, Telegram, GitHub, GitLab, MCP servers), ' +
    'kind="change-request-update" from a pull request JAgentDesk watches.',
].join(" ");

/**
 * Harness plumbing (background work results, system updates) reaches the model as XML blocks in
 * user messages. Models pick the tag names up and echo them into user-visible replies, where they
 * read as broken markup — the user sees a stray `<background-result>` tag in the chat.
 */
export const HARNESS_TAGS_INSTRUCTION = [
  "User messages may contain harness XML blocks such as " +
    '`<background-result kind="shell" id="…" state="completed">…</background-result>` (a background ' +
    "task's result) or `<system-update>`; they are plumbing, not text the user wrote.",
  "Never quote or repeat harness XML tags in your replies — refer to the outcome in plain words " +
    '(for example "the background task finished"), not as a tag.',
].join(" ");
