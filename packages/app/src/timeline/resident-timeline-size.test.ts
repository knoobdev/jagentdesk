import { expect, test } from "vitest";
import type { StreamItem } from "@/types/stream";
import { estimateTimelineRowText, estimateTimelineText } from "./resident-timeline-size";

const TIMESTAMP = new Date("2026-12-25T10:00:00.000Z");

test("counts the text anywhere in a row, including tool call output", () => {
  const reply: StreamItem = {
    kind: "assistant_message",
    id: "r1",
    text: "a".repeat(100),
    timestamp: TIMESTAMP,
  };
  const toolCall = {
    kind: "tool_call",
    id: "t1",
    timestamp: TIMESTAMP,
    payload: {
      source: "agent",
      data: {
        callId: "c",
        name: "Bash",
        status: "completed",
        detail: { type: "shell", command: "ls", output: "o".repeat(5_000) },
      },
    },
  } as unknown as StreamItem;

  expect(estimateTimelineRowText(reply)).toBe("r1".length + 100 + "assistant_message".length);
  expect(estimateTimelineRowText(toolCall)).toBeGreaterThan(5_000);
  expect(estimateTimelineText([reply, toolCall])).toBe(
    estimateTimelineRowText(reply) + estimateTimelineRowText(toolCall),
  );
  expect(estimateTimelineText(undefined)).toBe(0);
});

test("measures a row once; rows are immutable", () => {
  const row = {
    kind: "assistant_message",
    id: "r2",
    text: "first",
    timestamp: TIMESTAMP,
  } as { kind: "assistant_message"; id: string; text: string; timestamp: Date };
  const first = estimateTimelineRowText(row);
  row.text = "a much longer text than before";
  expect(estimateTimelineRowText(row)).toBe(first);
});
