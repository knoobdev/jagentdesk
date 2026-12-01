import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";

// Keyboard of a live device view (ADR-0074 §3, ADR-0080): browser key events and hidden-field
// edits → device input actions. Shared by the Remote devices and Sims live views.

const NAMED_KEYS: Record<string, string> = {
  Enter: "enter",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  Escape: "escape",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  Insert: "insert",
};

const CHARACTER_KEYS: Record<string, string> = { " ": "space", "+": "plus" };

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph", "CapsLock"]);

/**
 * A browser keydown → the device action. Plain printable characters are typed (so any layout
 * and IME text reaches the device as text); anything with Ctrl/Alt/Cmd or a named key is a chord.
 */
export function keyEventToAction(event: {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}): DeviceInputAction | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const chordModifiers = event.ctrlKey || event.altKey || event.metaKey;
  const named =
    NAMED_KEYS[event.key] ??
    (/^F([1-9]|1\d|2[0-4])$/.test(event.key) ? event.key.toLowerCase() : null);
  if (!named && event.key.length === 1 && !chordModifiers) {
    return { kind: "type", text: event.key };
  }
  let base = named;
  if (!base) {
    if (event.key.length !== 1) return null;
    base = CHARACTER_KEYS[event.key] ?? event.key.toLowerCase();
  }
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey && (named || chordModifiers)) parts.push("shift");
  if (event.metaKey) parts.push("cmd");
  parts.push(base);
  return { kind: "key", keys: [parts.join("+")] };
}

/**
 * A keydown while the live view has focus (ADR-0074 §3): named keys and chords go to the device
 * as keys; printable characters, IME composition and paste (Cmd/Ctrl+V) pass to the hidden input,
 * whose committed text is typed (see [textEditToActions]).
 */
export function liveKeyDown(event: {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
}): { kind: "pass" } | { kind: "send"; action: DeviceInputAction } {
  if (event.isComposing || event.key === "Process") return { kind: "pass" };
  const paste =
    (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v";
  if (paste) return { kind: "pass" };
  const action = keyEventToAction(event);
  if (!action || action.kind === "type") return { kind: "pass" };
  return { kind: "send", action };
}

/**
 * What changed in the hidden input → device actions: one Backspace per removed character after
 * the common prefix, then the new text. An IME that rewrites the last letter ("a" → "â") becomes
 * Backspace + "â"; a paste becomes its text.
 */
export function textEditToActions(previous: string, next: string): DeviceInputAction[] {
  const before = [...previous];
  const after = [...next];
  let same = 0;
  while (same < before.length && same < after.length && before[same] === after[same]) same += 1;
  const actions: DeviceInputAction[] = [];
  for (let i = same; i < before.length; i += 1) actions.push({ kind: "key", keys: ["backspace"] });
  const text = after.slice(same).join("");
  if (text) actions.push({ kind: "type", text });
  return actions;
}
