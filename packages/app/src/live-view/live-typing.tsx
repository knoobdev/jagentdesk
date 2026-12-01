import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Keyboard } from "lucide-react-native";
import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";
import type { Theme } from "@/styles/theme";
import { KeyboardSink, type KeyboardSinkHandle } from "./keyboard-sink";

// Typing straight into a live device view (ADR-0074 §3, ADR-0080): the hidden keyboard field, the
// muted "Typing goes to {{device}} — click outside to stop" notice while it holds the focus (no
// colored ring), and on phones a small keyboard toggle in the corner. The parent stage focuses the
// field when the view is pressed and positions this layer over itself (absolute children).

const ThemedKeyboard = withUnistyles(Keyboard);
const keyboardTint = (theme: Theme) => ({ color: theme.colors.foreground });

export interface LiveTypingProps {
  /** Device name in the notice and the field's accessibility label. */
  device: string;
  onAction: (action: DeviceInputAction) => void;
  onPaste?: (text: string) => boolean;
  /** The view took the keyboard. */
  onTypingStart?: () => void;
  /** Show the corner keyboard toggle (native and compact layouts). */
  toggle: boolean;
  /** testID prefix: `{prefix}-keyboard-sink`, `{prefix}-typing`, `{prefix}-keyboard-toggle`. */
  testIDPrefix: string;
}

export const LiveTyping = forwardRef<KeyboardSinkHandle, LiveTypingProps>(function LiveTyping(
  { device, onAction, onPaste, onTypingStart, toggle, testIDPrefix },
  ref,
) {
  const { t } = useTranslation();
  const sink = useRef<KeyboardSinkHandle>(null);
  const [typing, setTyping] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => sink.current?.focus(),
      blur: () => sink.current?.blur(),
      isFocused: () => sink.current?.isFocused() ?? false,
    }),
    [],
  );
  const onFocusChange = useCallback(
    (focused: boolean) => {
      setTyping(focused);
      if (focused) onTypingStart?.();
    },
    [onTypingStart],
  );
  const toggleKeyboard = useCallback(() => {
    if (sink.current?.isFocused()) sink.current.blur();
    else sink.current?.focus();
  }, []);
  const label = t("remoteDevices.screen.typingTo", { device });
  return (
    <>
      <KeyboardSink
        ref={sink}
        onAction={onAction}
        onFocusChange={onFocusChange}
        {...(onPaste ? { onPaste } : {})}
        accessibilityLabel={label}
        testID={`${testIDPrefix}-keyboard-sink`}
      />
      {typing ? (
        <View style={styles.typingNoticeRow}>
          <Text style={styles.typingNotice} numberOfLines={2} testID={`${testIDPrefix}-typing`}>
            {label}
          </Text>
        </View>
      ) : null}
      {toggle ? (
        <Pressable
          style={typing ? [styles.keyboardToggle, styles.keyboardToggleOn] : styles.keyboardToggle}
          onPress={toggleKeyboard}
          accessibilityRole="button"
          accessibilityLabel={t("remoteDevices.screen.keyboardToggle")}
          hitSlop={8}
          testID={`${testIDPrefix}-keyboard-toggle`}
        >
          <ThemedKeyboard size={16} uniProps={keyboardTint} />
        </Pressable>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create((theme: Theme) => ({
  // Clear of the corner keyboard toggle on phones.
  typingNoticeRow: {
    position: "absolute",
    left: 48,
    right: 48,
    bottom: theme.spacing[2],
    alignItems: "center",
    pointerEvents: "none",
  },
  typingNotice: {
    textAlign: "center",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: 6,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface1,
  },
  keyboardToggle: {
    position: "absolute",
    left: theme.spacing[2],
    bottom: theme.spacing[2],
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  keyboardToggleOn: { backgroundColor: theme.colors.surface2 },
}));
