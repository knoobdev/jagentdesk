import { describe, expect, it } from "vitest";

import { LoopBreaker, loopBreakerEnabled, toolCallSignature } from "./loop-breaker.js";

const edit = (callId: string, status = "failed", oldString = "a") => ({
  type: "tool_call",
  name: "edit",
  status,
  callId,
  detail: { type: "edit", filePath: "/p/be.mjs", oldString, newString: "b", output: `error ${callId}` },
});

describe("loop breaker", () => {
  it("ignores the result when comparing two calls", () => {
    expect(toolCallSignature(edit("1"))).toBe(toolCallSignature(edit("2")));
    expect(toolCallSignature(edit("1"))).not.toBe(toolCallSignature(edit("2", "failed", "other")));
  });

  it("gives one note at the second identical failure, and none after", () => {
    const breaker = new LoopBreaker();
    expect(breaker.observe("a", edit("1", "running"))).toBeNull();
    expect(breaker.observe("a", edit("1"))).toBeNull();
    // The same call recorded again is not a second call.
    expect(breaker.observe("a", edit("1"))).toBeNull();
    const note = breaker.observe("a", edit("2"));
    expect(note).toMatchObject({ kind: "note" });
    expect(note?.kind === "note" && note.text).toContain(
      'The same call to "edit" has failed 2 times in a row',
    );
    expect(breaker.observe("a", edit("3"))).toBeNull();
    // Still the same call after the note: the turn is stopped, once.
    expect(breaker.observe("a", edit("4"))).toMatchObject({ kind: "stop" });
    expect(breaker.observe("a", edit("5"))).toBeNull();
  });

  it("starts over after a different call, a success or a user message", () => {
    const breaker = new LoopBreaker();
    breaker.observe("a", edit("1"));
    expect(breaker.observe("a", edit("2", "failed", "other"))).toBeNull();
    breaker.observe("a", edit("3"));
    breaker.observe("a", { type: "tool_call", name: "read", status: "completed", callId: "4" });
    expect(breaker.observe("a", edit("5"))).toBeNull();
    breaker.observe("a", { type: "user_message" });
    expect(breaker.observe("a", edit("6"))).toBeNull();
    expect(breaker.observe("a", edit("7"))).not.toBeNull();
  });

  it("keeps agents apart and can be turned off", () => {
    const breaker = new LoopBreaker();
    breaker.observe("a", edit("1"));
    expect(breaker.observe("b", edit("2"))).toBeNull();
    expect(loopBreakerEnabled({})).toBe(true);
    expect(loopBreakerEnabled({ JAGENTDESK_LOOP_BREAKER: "0" })).toBe(false);
  });
});
