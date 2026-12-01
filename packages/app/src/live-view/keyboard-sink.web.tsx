import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { TextInput } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { liveKeyDown } from "./live-keys";
import type { KeyboardSinkHandle, KeyboardSinkProps } from "./keyboard-sink";

export type { KeyboardSinkHandle, KeyboardSinkProps } from "./keyboard-sink";

// The live view's keyboard on web (ADR-0074 §3). A hidden textarea holds the focus while the
// person types into the device: named keys and chords are sent from keydown (and kept from the
// page: Tab does not move focus, Esc does not close anything); printable text, IME composition
// (Vietnamese Telex/VNI) and paste land in the textarea and are typed once committed, then the
// field is cleared. Clicking anywhere else blurs it, which hands the keyboard back to the app.
// On a phone browser focusing it opens the soft keyboard. On web an RN TextInput ref is its DOM node.

export const KeyboardSink = forwardRef<KeyboardSinkHandle, KeyboardSinkProps>(function KeyboardSink(
  { onAction, onFocusChange, onPaste, accessibilityLabel, testID },
  ref,
) {
  const input = useRef<TextInput>(null);
  const latest = useRef({ onAction, onFocusChange, onPaste });
  latest.current = { onAction, onFocusChange, onPaste };
  useImperativeHandle(
    ref,
    () => ({
      // preventScroll: the field sits in the view's corner; focusing must not scroll the page.
      focus: () =>
        (input.current as unknown as HTMLTextAreaElement | null)?.focus({ preventScroll: true }),
      blur: () => input.current?.blur(),
      isFocused: () =>
        document.activeElement === (input.current as unknown as HTMLTextAreaElement | null),
    }),
    [],
  );
  useEffect(() => {
    const element = input.current as unknown as HTMLTextAreaElement | null;
    if (!element) return undefined;
    let composing = false;
    const flush = () => {
      const text = element.value;
      element.value = "";
      if (text) latest.current.onAction({ kind: "type", text });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (composing) return;
      const step = liveKeyDown(event);
      if (step.kind === "pass") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onAction(step.action);
    };
    const onInput = (event: Event) => {
      if (composing || (event as InputEvent).isComposing) return;
      flush();
    };
    const onCompositionStart = () => {
      composing = true;
    };
    const onCompositionEnd = () => {
      composing = false;
      flush();
    };
    const onPasteEvent = (event: ClipboardEvent) => {
      event.preventDefault();
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text && !latest.current.onPaste?.(text)) latest.current.onAction({ kind: "type", text });
    };
    const onFocus = () => latest.current.onFocusChange(true);
    const onBlur = () => {
      composing = false;
      element.value = "";
      latest.current.onFocusChange(false);
    };
    element.addEventListener("keydown", onKeyDown);
    element.addEventListener("input", onInput);
    element.addEventListener("compositionstart", onCompositionStart);
    element.addEventListener("compositionend", onCompositionEnd);
    element.addEventListener("paste", onPasteEvent);
    element.addEventListener("focus", onFocus);
    element.addEventListener("blur", onBlur);
    return () => {
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("input", onInput);
      element.removeEventListener("compositionstart", onCompositionStart);
      element.removeEventListener("compositionend", onCompositionEnd);
      element.removeEventListener("paste", onPasteEvent);
      element.removeEventListener("focus", onFocus);
      element.removeEventListener("blur", onBlur);
    };
  }, []);
  return (
    <TextInput
      ref={input}
      style={styles.sink}
      multiline
      autoCorrect={false}
      autoCapitalize="none"
      spellCheck={false}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
});

const styles = StyleSheet.create({
  sink: {
    position: "absolute",
    left: 0,
    bottom: 0,
    width: 1,
    height: 1,
    opacity: 0,
    // 16 px keeps iOS Safari from zooming the page when the field takes focus.
    fontSize: 16,
    pointerEvents: "none",
  },
});
