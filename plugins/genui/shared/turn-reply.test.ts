import { describe, expect, it } from "vitest";
import { turnReply } from "./fallback";

const user = (seqStart: number) => ({ seqStart, item: { type: "user_message", text: "hi" } });
const bot = (seqStart: number, text: string) => ({ seqStart, item: { type: "assistant_message", text } });

describe("turnReply", () => {
  it("falls back to everything after the last user message", () => {
    expect(turnReply([user(1), bot(2, "a"), user(3), bot(4, "b")], undefined)).toEqual(["b"]);
  });
  it("ignores the previous turn when the turn did not start with a user message", () => {
    expect(turnReply([user(1), bot(2, "old"), bot(5, "new")], 4)).toEqual(["new"]);
  });
});
