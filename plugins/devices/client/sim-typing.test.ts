import { describe, expect, it } from "vitest";
import { liveKeyDown, textEditToActions } from "../../../packages/app/src/live-view/live-keys";
import { TypingQueue, simTyped, type SimTyped } from "./sim-typing";

// ADR-0080: what the shared live-view keyboard reports → what Sims sends to the device.

const key = (name: string, mods: { ctrl?: boolean; shift?: boolean; meta?: boolean } = {}) =>
  liveKeyDown({
    key: name,
    ctrlKey: mods.ctrl ?? false,
    altKey: false,
    shiftKey: mods.shift ?? false,
    metaKey: mods.meta ?? false,
  });

function sent(step: ReturnType<typeof liveKeyDown>, pressesKeys = true): SimTyped | null {
  return step.kind === "send" ? simTyped(step.action, pressesKeys) : null;
}

describe("Sims typing", () => {
  it("sends Enter, Backspace, Tab and arrows as named keys", () => {
    expect(sent(key("Enter"))).toEqual({ kind: "key", key: "enter" });
    expect(sent(key("Backspace"))).toEqual({ kind: "key", key: "backspace" });
    expect(sent(key("Tab"))).toEqual({ kind: "key", key: "tab" });
    expect(sent(key("Tab", { shift: true }))).toEqual({ kind: "key", key: "tab" });
    expect(sent(key("ArrowLeft"))).toEqual({ kind: "key", key: "left" });
    expect(sent(key("Escape"))).toEqual({ kind: "key", key: "escape" });
  });

  it("leaves printable text, IME composition and paste to the hidden field", () => {
    expect(key("a").kind).toBe("pass");
    expect(key("v", { meta: true }).kind).toBe("pass");
    expect(key("v", { ctrl: true }).kind).toBe("pass");
  });

  it("types committed text, including a Vietnamese IME rewrite", () => {
    const actions = textEditToActions(" Vie", " Viê");
    expect(actions.map((action) => simTyped(action, true))).toEqual([
      { kind: "key", key: "backspace" },
      { kind: "text", text: "ê" },
    ]);
    expect(simTyped({ kind: "type", text: "Xin chào" }, false)).toEqual({
      kind: "text",
      text: "Xin chào",
    });
  });

  it("drops chords a phone has no key for, and named keys on daemons without press_key", () => {
    expect(sent(key("s", { ctrl: true }))).toBeNull();
    expect(sent(key("a", { meta: true }))).toBeNull();
    expect(simTyped({ kind: "key", keys: ["enter", "enter"] }, true)).toBeNull();
    expect(sent(key("Enter"), false)).toBeNull();
    expect(simTyped({ kind: "type", text: "" }, true)).toBeNull();
  });

  it("delivers in typed order, one at a time, and reports failures", async () => {
    const order: string[] = [];
    const errors: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const queue = new TypingQueue(
      async (typed) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        // The first call is the slowest: a parallel sender would reorder.
        await new Promise((resolve) => setTimeout(resolve, typed.kind === "text" ? 30 : 1));
        inFlight -= 1;
        order.push(typed.kind === "text" ? typed.text : `<${typed.key}>`);
        return typed.kind === "key" && typed.key === "escape" ? "unsupported_key" : null;
      },
      (message) => errors.push(message),
    );
    void queue.push({ kind: "text", text: "ab" });
    void queue.push({ kind: "key", key: "backspace" });
    void queue.push({ kind: "key", key: "escape" });
    await queue.push({ kind: "key", key: "enter" });
    expect(order).toEqual(["ab", "<backspace>", "<escape>", "<enter>"]);
    expect(maxInFlight).toBe(1);
    expect(errors).toEqual(["unsupported_key"]);
  });
});
