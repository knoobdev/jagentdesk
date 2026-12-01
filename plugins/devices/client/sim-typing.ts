import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";
import { SIM_KEYS, type SimKey } from "@jagentdesk/protocol/simulator/rpc-schemas";

// Typing straight into the live view (ADR-0080): what the shared keyboard field reports →
// the Sims RPC that delivers it. Text (IME-composed, pasted) goes through simulator/input-text;
// named keys through simulator.input.press_key on daemons with features.simsSmoothScreen.
// Chords (Ctrl/Cmd/Alt + key) have no phone equivalent and are dropped.

export type SimTyped = { kind: "text"; text: string } | { kind: "key"; key: SimKey };

export function simTyped(action: DeviceInputAction, pressesKeys: boolean): SimTyped | null {
  if (action.kind === "type") return action.text ? { kind: "text", text: action.text } : null;
  if (action.kind !== "key" || !pressesKeys) return null;
  const [name] = action.keys;
  // Shift+Tab and Shift+arrows select on a hardware keyboard; on a phone they are the bare key.
  const key = name?.replace(/^shift\+/, "");
  if (!key || action.keys.length !== 1) return null;
  return (SIM_KEYS as readonly string[]).includes(key) ? { kind: "key", key: key as SimKey } : null;
}

/**
 * One delivery at a time, in order: the device must see "a", "b", Backspace in the order typed,
 * and WebDriverAgent takes a while per call. The first failure is reported; later ones wait.
 */
export class TypingQueue {
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly deliver: (typed: SimTyped) => Promise<string | null>,
    private readonly onError: (message: string) => void,
  ) {}

  push(typed: SimTyped): Promise<void> {
    this.tail = this.tail.then(async () => {
      const error = await this.deliver(typed).catch((cause: unknown) =>
        cause instanceof Error ? cause.message : String(cause),
      );
      if (error) this.onError(error);
      return undefined;
    });
    return this.tail;
  }
}
