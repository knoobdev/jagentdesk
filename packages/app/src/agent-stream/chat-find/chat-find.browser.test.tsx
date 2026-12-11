import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { PaneFocusProvider } from "@/panels/pane-context";
import { ChatFind } from "./index.web";

const PANE_FOCUS = {
  isWorkspaceFocused: true,
  isPaneFocused: true,
  isInteractive: true,
  focusPane: () => {},
};
const VIEWPORT_REF = { current: null };

/**
 * Regression: React Native Web's TextInput ref has no `setSelection`, so mounting the
 * widget threw and crashed the pane the moment Cmd+F opened Find.
 */
it("opens the find widget on the Find shortcut without crashing", async () => {
  const { container } = render(
    <PaneFocusProvider value={PANE_FOCUS}>
      <ChatFind
        agentId="agent-1"
        serverId="server-1"
        epoch="epoch-1"
        items={EMPTY_ITEMS}
        viewportRef={VIEWPORT_REF}
        revealLoadedMessage={revealLoadedMessage}
        visibleMessageIds={VISIBLE_MESSAGE_IDS}
      >
        <div>chat content</div>
      </ChatFind>
    </PaneFocusProvider>,
  );
  await act(async () => {
    fireEvent.keyDown(document, {
      key: "f",
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(container.querySelector("[data-chat-find-widget='true']")).not.toBeNull();
  expect(screen.queryByLabelText("Find in pane")).not.toBeNull();
});

const EMPTY_ITEMS: never[] = [];
const VISIBLE_MESSAGE_IDS = new Set<string>();
function revealLoadedMessage(): boolean {
  return false;
}
