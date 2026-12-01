import React, { useMemo } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMode } from "@jagentdesk/protocol/agent-types";
import { ComposerKeyboardScopeProvider } from "@/composer/keyboard-scope";
// JAgentDesk's keyboard action handlers register on the app-wide dispatcher.
import { keyboardActionDispatcher } from "@/keyboard/keyboard-action-dispatcher";
import { useAgentModeCycleShortcut, type AgentModeControlValue } from "./mode-control";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(cleanup);

const MODES: AgentMode[] = [
  { id: "default", label: "Default" },
  { id: "plan", label: "Plan" },
  { id: "bypass", label: "Bypass" },
];

// A composer's controls with no Mode control mounted, as a compact composer renders them while
// its settings drawer is closed.
function ComposerControlsProbe({
  selectedModeId,
  onSelectMode,
}: {
  selectedModeId: string;
  onSelectMode: (modeId: string) => void;
}) {
  const modeControl = useMemo<AgentModeControlValue>(
    () => ({
      provider: "claude",
      providerDefinitions: [],
      modeOptions: MODES,
      selectedModeId,
      onSelectMode,
    }),
    [onSelectMode, selectedModeId],
  );
  useAgentModeCycleShortcut(modeControl);
  return null;
}

function renderComposer(input: { selectedModeId: string; isActiveComposer?: boolean }) {
  const onSelectMode = vi.fn();
  render(
    <ComposerKeyboardScopeProvider isPaneFocused isActiveComposer={input.isActiveComposer ?? true}>
      <ComposerControlsProbe selectedModeId={input.selectedModeId} onSelectMode={onSelectMode} />
    </ComposerKeyboardScopeProvider>,
  );
  return onSelectMode;
}

function cycleMode(): boolean {
  let handled = false;
  act(() => {
    handled = keyboardActionDispatcher.dispatch({
      id: "message-input.mode-cycle",
      scope: "message-input",
    });
  });
  return handled;
}

describe("useAgentModeCycleShortcut", () => {
  it("cycles to the next mode without a Mode control on screen", () => {
    const onSelectMode = renderComposer({ selectedModeId: "plan" });
    expect(cycleMode()).toBe(true);
    expect(onSelectMode).toHaveBeenCalledWith("bypass");
  });

  it("leaves the shortcut to the composer that takes input", () => {
    const onSelectMode = renderComposer({ selectedModeId: "plan", isActiveComposer: false });
    expect(cycleMode()).toBe(false);
    expect(onSelectMode).not.toHaveBeenCalled();
  });
});
