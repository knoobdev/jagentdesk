/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MenuContextProvider, type MenuContextValue } from "@/components/ui/menu/menu-context";
import { i18n } from "@/i18n/i18next";
import type { RemoteCallRow, RemoteCallStatus } from "./remote-calls";
import { RemoteCallTrackRow } from "./track";

// The track module reaches expo-router through the host runtime; nothing here navigates.
vi.mock("expo-router", () => ({ router: { push: vi.fn(), navigate: vi.fn() } }));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));

afterEach(cleanup);

beforeAll(async () => {
  if (!i18n.isInitialized) await i18n.init();
  await i18n.changeLanguage("en");
});

// The row sits on the track's menu surface; a press is a menu selection.
const menu: MenuContextValue = {
  open: true,
  setOpen: () => {},
  selectItem: (onSelect) => onSelect?.(),
  triggerRef: { current: null },
  anchorRect: null,
  setAnchorRect: () => {},
  presentation: "popover",
  path: [],
  openSub: () => {},
  closeSub: () => {},
  goBack: () => false,
  prunePages: () => {},
};

function row(status: RemoteCallStatus): RemoteCallRow {
  return {
    key: "srv_b:agent_1",
    address: { serverId: "srv_b", agentId: "agent_1" },
    hostLabel: "build box",
    title: "Review the branch",
    status,
    calledAtMs: 1,
    updatedAtMs: 1,
  };
}

const TEST_ID = "subagents-track-remote-call-srv_b-agent_1";

describe("RemoteCallTrackRow", () => {
  it.each<[RemoteCallStatus, string]>([
    ["running", "Running"],
    ["needs_permission", "Needs permission"],
    ["finished", "Finished"],
    ["failed", "Failed"],
    ["idle", "Idle"],
    ["host_unavailable", "Host unavailable"],
  ])("shows the host, the agent and the %s chip", (status, chip) => {
    render(
      <MenuContextProvider value={menu}>
        <RemoteCallTrackRow row={row(status)} />
      </MenuContextProvider>,
    );
    expect(screen.getByText("Review the branch")).toBeTruthy();
    expect(screen.getByTestId(`${TEST_ID}-host`).textContent).toBe("build box");
    expect(screen.getByTestId(`${TEST_ID}-status`).textContent).toBe(chip);
    expect(screen.getByLabelText(`Review the branch on build box, ${chip}`)).toBeTruthy();
  });

  it("hands the row to the open handler on press", () => {
    const onOpen = vi.fn();
    const target = row("finished");
    render(
      <MenuContextProvider value={menu}>
        <RemoteCallTrackRow row={target} onOpen={onOpen} />
      </MenuContextProvider>,
    );
    fireEvent.click(screen.getByTestId(TEST_ID));
    expect(onOpen).toHaveBeenCalledWith(target);
  });
});
