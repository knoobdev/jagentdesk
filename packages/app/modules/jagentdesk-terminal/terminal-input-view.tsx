import { forwardRef, type Ref } from "react";
import type { ViewProps } from "react-native";

export interface JAgentDeskTerminalInputViewHandle {
  focusInput: () => Promise<void>;
  showKeyboard: () => Promise<void>;
  blurInput: () => Promise<void>;
}

export interface JAgentDeskTerminalInputKeyEvent {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

export interface JAgentDeskTerminalInputViewProps extends ViewProps {
  onTerminalInput?: (data: string) => void;
  onTerminalKey?: (event: JAgentDeskTerminalInputKeyEvent) => void;
  onFocusChange?: (focused: boolean) => void;
}

export const JAgentDeskTerminalInputView = forwardRef<
  JAgentDeskTerminalInputViewHandle,
  JAgentDeskTerminalInputViewProps
>(function JAgentDeskTerminalInputView(
  _props: JAgentDeskTerminalInputViewProps,
  _ref: Ref<JAgentDeskTerminalInputViewHandle>,
) {
  return null;
});
