import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from "react";
import { TextInput } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { textEditToActions } from "./live-keys";
import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";

// The live view's keyboard (ADR-0074 §3). A hidden text field takes the focus when the person taps
// the view, so the phone keyboard opens and what they type reaches the device. It holds one space
// so Backspace on an "empty" field still changes the text; each change is diffed against the last
// (`textEditToActions`), which keeps IME rewrites (Vietnamese "a" → "â") and pastes as typing.
// The web build (`keyboard-sink.web.tsx`) uses key events and composition instead.

export interface KeyboardSinkHandle {
  focus(): void;
  blur(): void;
  isFocused(): boolean;
}

export interface KeyboardSinkProps {
  onAction: (action: DeviceInputAction) => void;
  onFocusChange: (focused: boolean) => void;
  /**
   * A paste (web). Return true when it was handled (clipboard sync put it on the device clipboard
   * and pressed the device's paste keys); otherwise the text is typed.
   */
  onPaste?: (text: string) => boolean;
  accessibilityLabel: string;
  testID?: string;
}

const SEED = " ";
/** Past this length the field starts over, so it never grows without bound. */
const RESET_AT = 200;

export const KeyboardSink = forwardRef<KeyboardSinkHandle, KeyboardSinkProps>(function KeyboardSink(
  { onAction, onFocusChange, accessibilityLabel, testID },
  ref,
) {
  const input = useRef<TextInput>(null);
  const [value, setValue] = useState(SEED);
  const last = useRef(SEED);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      blur: () => input.current?.blur(),
      isFocused: () => input.current?.isFocused() ?? false,
    }),
    [],
  );
  const reset = useCallback(() => {
    last.current = SEED;
    setValue(SEED);
  }, []);
  const onChangeText = useCallback(
    (next: string) => {
      for (const action of textEditToActions(last.current, next)) onAction(action);
      if (!next.startsWith(SEED) || next.length > RESET_AT) reset();
      else {
        last.current = next;
        setValue(next);
      }
    },
    [onAction, reset],
  );
  const onSubmitEditing = useCallback(() => {
    onAction({ kind: "key", keys: ["enter"] });
    reset();
  }, [onAction, reset]);
  const onFocus = useCallback(() => onFocusChange(true), [onFocusChange]);
  const onBlur = useCallback(() => {
    reset();
    onFocusChange(false);
  }, [onFocusChange, reset]);
  return (
    <TextInput
      ref={input}
      style={styles.sink}
      value={value}
      onChangeText={onChangeText}
      onSubmitEditing={onSubmitEditing}
      submitBehavior="submit"
      onFocus={onFocus}
      onBlur={onBlur}
      autoCorrect={false}
      autoCapitalize="none"
      autoComplete="off"
      spellCheck={false}
      caretHidden
      contextMenuHidden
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
    fontSize: 16,
    pointerEvents: "none",
  },
});
