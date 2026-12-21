import React, { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  CommandCenterProvider,
  useCommandCenterActions,
  useCommandCenterContributions,
} from "@/command-center/provider";
import { SheetPaneHostProvider, useSheetPaneBridgeIfAny, type SheetPaneHost } from "./host";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const HOST: SheetPaneHost = {
  workspaceKey: "wks_soak",
  serverId: "srv_soak",
  workspaceId: "wks_soak",
  isWorkspaceFocused: true,
  buildContent: () => {
    throw new Error("buildContent is not used by the bridge under test");
  },
};

type Bridge = ((children: ReactNode) => ReactNode) | null;

function BridgeCapture({ onBridge }: { onBridge: (bridge: Bridge) => void }) {
  const bridge = useSheetPaneBridgeIfAny();
  useEffect(() => {
    onBridge(bridge);
  }, [bridge, onBridge]);
  return null;
}

const SHEET_ACTION = {
  id: "sheet-bridge-regression.action",
  group: "Sheet",
  groupRank: 0,
  rank: 0,
  keywords: ["sheet"],
  visibility: "always" as const,
  presentation: { kind: "action" as const, title: "Sheet action" },
  run: () => undefined,
};

function SheetActionRegistrar({ onMounted }: { onMounted: () => void }) {
  useCommandCenterActions({ sourceId: "sheet-bridge-regression", enabled: true, actions: [SHEET_ACTION] });
  useEffect(() => {
    onMounted();
  }, [onMounted]);
  return null;
}

function ContributionReader({ onSnapshot }: { onSnapshot: (ids: string[]) => void }) {
  const snapshot = useCommandCenterContributions();
  useEffect(() => {
    onSnapshot(snapshot.contributions.map((contribution) => contribution.id));
  }, [onSnapshot, snapshot]);
  return null;
}

it("carries the command center registry across the sheet pane bridge", async () => {
  let bridge: Bridge = null;
  let registered = false;
  let contributionIds: string[] = [];

  // The workspace side: the provider is an ancestor here.
  const workspaceContainer = document.createElement("div");
  document.body.appendChild(workspaceContainer);
  const workspaceRoot: Root = createRoot(workspaceContainer);
  await act(async () => {
    workspaceRoot.render(
      <CommandCenterProvider>
        <SheetPaneHostProvider value={HOST}>
          <BridgeCapture onBridge={(value) => (bridge = value)} />
        </SheetPaneHostProvider>
      </CommandCenterProvider>,
    );
  });
  expect(bridge).toBeTypeOf("function");

  // The sheet side: the app overlay host renders this outside the provider tree. Registration
  // used to throw "CommandCenterProvider is required" here (subagent panel render error).
  const sheetContainer = document.createElement("div");
  document.body.appendChild(sheetContainer);
  const sheetRoot: Root = createRoot(sheetContainer);
  await act(async () => {
    sheetRoot.render(
      bridge!(
        <>
          <SheetActionRegistrar onMounted={() => (registered = true)} />
          <ContributionReader onSnapshot={(ids) => (contributionIds = ids)} />
        </>,
      ),
    );
  });

  expect(registered).toBe(true);
  expect(
      contributionIds.some((id) => id.endsWith(`:${SHEET_ACTION.id}`)),
      JSON.stringify(contributionIds),
    ).toBe(true);

  await act(async () => {
    sheetRoot.unmount();
    workspaceRoot.unmount();
  });
  workspaceContainer.remove();
  sheetContainer.remove();
});
