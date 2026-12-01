import { describe, expect, it } from "vitest";
import { keyEventToAction, liveKeyDown, textEditToActions } from "./live-keys";

// The live view keyboard shared by Remote devices and Sims (ADR-0074 §3, ADR-0080).
describe("live view keyboard", () => {
  const key = (k: string, mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>> = {}) =>
    keyEventToAction({
      key: k,
      ctrlKey: mods.ctrl ?? false,
      altKey: mods.alt ?? false,
      shiftKey: mods.shift ?? false,
      metaKey: mods.meta ?? false,
    });

  it("types printable text and sends chords", () => {
    expect(key("a")).toEqual({ kind: "type", text: "a" });
    expect(key("A", { shift: true })).toEqual({ kind: "type", text: "A" });
    expect(key("ế")).toEqual({ kind: "type", text: "ế" });
    expect(key(" ")).toEqual({ kind: "type", text: " " });
    expect(key(" ", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+space"] });
    expect(key("Enter")).toEqual({ kind: "key", keys: ["enter"] });
    expect(key("Tab", { shift: true })).toEqual({ kind: "key", keys: ["shift+tab"] });
    expect(key("s", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+s"] });
    expect(key("T", { meta: true, shift: true })).toEqual({ kind: "key", keys: ["shift+cmd+t"] });
    expect(key("+", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+plus"] });
    expect(key("F5")).toEqual({ kind: "key", keys: ["f5"] });
    expect(key("Shift", { shift: true })).toBeNull();
    expect(key("Dead")).toBeNull();
  });

  it("sends named keys and chords from the focused live view, passes text and paste", () => {
    const down = (
      k: string,
      mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>> = {},
    ) =>
      liveKeyDown({
        key: k,
        ctrlKey: mods.ctrl ?? false,
        altKey: mods.alt ?? false,
        shiftKey: mods.shift ?? false,
        metaKey: mods.meta ?? false,
      });
    expect(down("a")).toEqual({ kind: "pass" });
    expect(down("ế")).toEqual({ kind: "pass" });
    expect(down("v", { meta: true })).toEqual({ kind: "pass" });
    expect(down("V", { ctrl: true, shift: true })).toEqual({ kind: "pass" });
    expect(down("Process")).toEqual({ kind: "pass" });
    expect(down("Escape")).toEqual({ kind: "send", action: { kind: "key", keys: ["escape"] } });
    expect(down("Backspace")).toEqual({
      kind: "send",
      action: { kind: "key", keys: ["backspace"] },
    });
    expect(down("ArrowLeft")).toEqual({ kind: "send", action: { kind: "key", keys: ["left"] } });
    expect(down("c", { meta: true })).toEqual({
      kind: "send",
      action: { kind: "key", keys: ["cmd+c"] },
    });
    expect(
      liveKeyDown({
        key: "a",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        isComposing: true,
      }),
    ).toEqual({ kind: "pass" });
  });

  it("turns hidden-input edits into typing, including Vietnamese IME rewrites", () => {
    expect(textEditToActions(" ", " Xin chào")).toEqual([{ kind: "type", text: "Xin chào" }]);
    // Telex: "a" then "a" → "â" rewrites the last letter.
    expect(textEditToActions(" Vi", " Vie")).toEqual([{ kind: "type", text: "e" }]);
    expect(textEditToActions(" Vie", " Viê")).toEqual([
      { kind: "key", keys: ["backspace"] },
      { kind: "type", text: "ê" },
    ]);
    expect(textEditToActions(" ab", " ")).toEqual([
      { kind: "key", keys: ["backspace"] },
      { kind: "key", keys: ["backspace"] },
    ]);
    expect(textEditToActions(" ", "")).toEqual([{ kind: "key", keys: ["backspace"] }]);
    expect(textEditToActions(" x", " x")).toEqual([]);
  });
});
