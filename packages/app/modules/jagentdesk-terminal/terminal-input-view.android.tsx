import { requireNativeView } from "expo";
import { forwardRef, useCallback, type Ref } from "react";
import type { ViewProps } from "react-native";
import type {
  JAgentDeskTerminalInputKeyEvent,
  JAgentDeskTerminalInputViewHandle,
  JAgentDeskTerminalInputViewProps,
} from "./terminal-input-view";

export type {
  JAgentDeskTerminalInputKeyEvent,
  JAgentDeskTerminalInputViewHandle,
  JAgentDeskTerminalInputViewProps,
};

interface NativeJAgentDeskTerminalInputViewProps extends ViewProps {
  ref?: Ref<JAgentDeskTerminalInputViewHandle>;
  onTerminalInput?: (event: { nativeEvent: { data: string } }) => void;
  onTerminalKey?: (event: { nativeEvent: JAgentDeskTerminalInputKeyEvent }) => void;
  onFocusChange?: (event: { nativeEvent: { focused: boolean } }) => void;
}

const NativeJAgentDeskTerminalInputView = requireNativeView<NativeJAgentDeskTerminalInputViewProps>(
  "JAgentDeskTerminal",
  "JAgentDeskTerminalInputView",
);

export const JAgentDeskTerminalInputView = forwardRef<
  JAgentDeskTerminalInputViewHandle,
  JAgentDeskTerminalInputViewProps
>(function JAgentDeskTerminalInputView(
  { onTerminalInput, onTerminalKey, onFocusChange, ...props },
  ref,
) {
  const handleTerminalInput = useCallback(
    (event: { nativeEvent: { data: string } }) => onTerminalInput?.(event.nativeEvent.data),
    [onTerminalInput],
  );
  const handleTerminalKey = useCallback(
    (event: { nativeEvent: JAgentDeskTerminalInputKeyEvent }) => onTerminalKey?.(event.nativeEvent),
    [onTerminalKey],
  );
  const handleFocusChange = useCallback(
    (event: { nativeEvent: { focused: boolean } }) => onFocusChange?.(event.nativeEvent.focused),
    [onFocusChange],
  );

  return (
    <NativeJAgentDeskTerminalInputView
      {...props}
      ref={ref}
      onTerminalInput={handleTerminalInput}
      onTerminalKey={handleTerminalKey}
      onFocusChange={handleFocusChange}
    />
  );
});
