import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "./agent-sdk-types.js";
import { lastAssistantMessageText } from "./assistant-message.js";

interface Row {
  item: AgentTimelineItem;
  turnId?: string;
}

// Paseo #11578's scenarios, on the row reader JAgentDesk's agent manager uses. The SQLite timeline
// variant comes with the durable timeline (#11410).
describe("lastAssistantMessageText", () => {
  it.each([
    {
      scenario: "the same reply",
      firstTurnId: "turn",
      firstMessageId: "m1",
      lastMessageId: "m1",
      expected: "First half and second half",
    },
    {
      scenario: "different message IDs",
      firstTurnId: "turn",
      firstMessageId: "m0",
      lastMessageId: "m1",
      expected: " and second half",
    },
    {
      scenario: "different turns",
      firstTurnId: "earlier-turn",
      firstMessageId: "m1",
      lastMessageId: "m1",
      expected: " and second half",
    },
    {
      scenario: "missing message IDs",
      firstTurnId: "turn",
      firstMessageId: undefined,
      lastMessageId: undefined,
      expected: " and second half",
    },
  ])(
    "reads the newest assistant message across notifications for $scenario",
    ({ firstTurnId, firstMessageId, lastMessageId, expected }) => {
      const rows: Row[] = [
        {
          turnId: firstTurnId,
          item: { type: "assistant_message", text: "First half", messageId: firstMessageId },
        },
        { turnId: "turn", item: { type: "notification", level: "info", message: "Working" } },
        { item: { type: "notification", level: "info", message: "Still working" } },
        {
          turnId: "turn",
          item: { type: "assistant_message", text: " and second half", messageId: lastMessageId },
        },
      ];

      expect(lastAssistantMessageText(rows)).toBe(expected);
    },
  );

  it("stops at a user message between two replies", () => {
    const rows: Row[] = [
      { turnId: "t1", item: { type: "assistant_message", text: "Old reply" } },
      { turnId: "t2", item: { type: "user_message", text: "Next" } },
      { turnId: "t2", item: { type: "assistant_message", text: "New reply" } },
    ];

    expect(lastAssistantMessageText(rows)).toBe("New reply");
  });
});
