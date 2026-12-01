import type { AgentMessage } from "./agent-message.js";
import type { ToolCallDetail } from "./agent-types.js";

/** Presentation shared by clients; never used to encode provider prompts. */
export function buildAgentMessageDisplay(message: AgentMessage): {
  displayName: string;
  detail: ToolCallDetail;
} {
  const sender = message.sender.title ?? message.sender.id;
  // ADR-0081: lifecycle notices read noun-first ("Agent finished · Child"); the sender is the
  // summary. A peer message keeps its sender in the heading (ADR-0029).
  const headings: Record<AgentMessage["event"], string> = {
    message: `Message from ${sender}`,
    finished: "Agent finished",
    errored: "Agent errored",
    "permission-required": "Agent needs permission",
    closed: "Agent closed",
  };
  return {
    displayName: headings[message.event],
    detail: {
      type: "plain_text",
      icon: "bot",
      text: `From agent: ${message.sender.id}\n\n${message.text}`,
    },
  };
}
