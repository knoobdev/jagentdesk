import { useActionHandler } from "@/actions";
import { useComposerKeyboardScope } from "@/composer/keyboard-scope";
import { useShortcutKeys } from "@/keyboard";
import { resolveNextChoiceId } from "./mode";

/** The model picker's keyboard toggle and its keys (Paseo #12122). */
export function useModelPickerShortcut(disabled: boolean) {
  const { isActiveComposer, isInputFocused } = useComposerKeyboardScope();
  const action =
    isActiveComposer && !disabled
      ? {
          id: "jagentdesk/message-input.model-toggle",
          canOpen: () => Boolean(isInputFocused),
        }
      : undefined;
  const keys = useShortcutKeys(action ? "jagentdesk/message-input.model-toggle" : null);
  return { action, keys };
}

/** Cycles the thinking effort from the focused composer; returns the keys to show. */
export function useEffortCycleShortcut(
  options: readonly { id: string }[],
  selectedId: string | undefined,
  onSelect: ((id: string) => void) | undefined,
  disabled: boolean,
) {
  const { isActiveComposer, isInputFocused } = useComposerKeyboardScope();
  const nextId = resolveNextChoiceId(options, selectedId);
  const canCycle = isActiveComposer && !disabled && nextId !== null && Boolean(onSelect);
  useActionHandler(
    "jagentdesk/message-input.effort-cycle",
    () => {
      if (!onSelect || nextId === null) return { handled: false };
      onSelect(nextId);
    },
    { enabled: () => canCycle && Boolean(isInputFocused) },
  );
  return useShortcutKeys(canCycle ? "jagentdesk/message-input.effort-cycle" : null);
}
