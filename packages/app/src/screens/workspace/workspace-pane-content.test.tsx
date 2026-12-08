/**
 * @vitest-environment jsdom
 */
import { act } from "@testing-library/react";
import React, { useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildWorkspacePaneContentModel,
  WorkspacePaneContent,
} from "@/screens/workspace/workspace-pane-content";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { usePaneContext, usePaneFocus, type PaneContextValue } from "@/panels/pane-context";

const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, { kind: string; component: unknown; useDescriptor: unknown }>(),
}));

vi.mock("@/panels/register-panels", () => ({
  ensurePanelsRegistered: vi.fn(() => {
    for (const kind of ["agent", "draft"] as const) {
      registrations.set(kind, {
        kind,
        component: ProbePanel,
        useDescriptor: vi.fn(),
      });
    }
  }),
}));

vi.mock("@/panels/panel-registry", () => ({
  getPanelRegistration: (kind: string) => registrations.get(kind),
}));

interface ProbeSnapshot {
  paneContextValue: PaneContextValue;
  focus: ReturnType<typeof usePaneFocus>;
}

const snapshots: ProbeSnapshot[] = [];
const mountCount = vi.fn();
const unmountCount = vi.fn();

function ProbePanel() {
  const paneContextValue = usePaneContext();
  const focus = usePaneFocus();
  snapshots.push({ paneContextValue, focus });

  useEffect(() => {
    mountCount();
    return () => {
      unmountCount();
    };
  }, []);

  return null;
}

const agentTab: WorkspaceTabDescriptor = {
  key: "agent_agent-a",
  tabId: "agent_agent-a",
  kind: "agent",
  target: { kind: "agent", agentId: "agent-a" },
};

function buildContent(tab: WorkspaceTabDescriptor = agentTab) {
  return buildWorkspacePaneContentModel({
    tab,
    normalizedServerId: "server-a",
    normalizedWorkspaceId: "workspace-a",
    onOpenTab: vi.fn(),
    onCloseCurrentTab: vi.fn(),
    onRetargetCurrentTab: vi.fn(),
    onOpenWorkspaceFile: vi.fn(),
    onOpenImportSheet: vi.fn(),
  });
}

describe("WorkspacePaneContent", () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container?.remove();
    container = null;
    registrations.clear();
    snapshots.length = 0;
    mountCount.mockClear();
    unmountCount.mockClear();
  });

  // The v0.12.14 mobile crash: the pane content model was built before any panel UI had
  // mounted, and the tab switcher that registers panels is portal-gated to the focused route,
  // so an unfocused retained workspace hit the invariant with an empty registry.
  it("registers panels before resolving a tab kind when nothing has mounted yet", () => {
    expect(registrations.size).toBe(0);

    const content = buildContent();

    expect(ensurePanelsRegistered).toHaveBeenCalledTimes(1);
    expect(content.Component).toBe(ProbePanel);
    expect(content.key).toBe("server-a:workspace-a:agent_agent-a");
  });

  it("updates focus without remounting panel content or replacing pane identity", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const content = buildContent();

    act(() => {
      root?.render(
        <WorkspacePaneContent content={content} isPaneFocused={false} isWorkspaceFocused={true} />,
      );
    });
    act(() => {
      root?.render(
        <WorkspacePaneContent content={content} isPaneFocused isWorkspaceFocused={true} />,
      );
    });

    expect(mountCount).toHaveBeenCalledTimes(1);
    expect(unmountCount).not.toHaveBeenCalled();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.paneContextValue).toBe(snapshots[0]?.paneContextValue);
    expect(snapshots[0]?.focus).toEqual({
      isWorkspaceFocused: true,
      isPaneFocused: false,
      isInteractive: false,
      focusPane: expect.any(Function),
    });
    expect(snapshots[1]?.focus).toEqual({
      isWorkspaceFocused: true,
      isPaneFocused: true,
      isInteractive: true,
      focusPane: expect.any(Function),
    });
  });

  it("keeps pane content mounted when a draft tab is retargeted in place", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    const draftContent = buildContent({
      key: "draft-a",
      tabId: "draft-a",
      kind: "draft",
      target: { kind: "draft", draftId: "draft-a" },
    });
    const agentContent = buildContent({
      key: "draft-a",
      tabId: "draft-a",
      kind: "agent",
      target: { kind: "agent", agentId: "agent-a" },
    });

    act(() => {
      root?.render(
        <WorkspacePaneContent content={draftContent} isPaneFocused isWorkspaceFocused={true} />,
      );
    });
    act(() => {
      root?.render(
        <WorkspacePaneContent content={agentContent} isPaneFocused isWorkspaceFocused={true} />,
      );
    });

    expect(mountCount).toHaveBeenCalledTimes(1);
    expect(unmountCount).not.toHaveBeenCalled();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.paneContextValue.tabId).toBe("draft-a");
    expect(snapshots[1]?.paneContextValue.target).toEqual({
      kind: "agent",
      agentId: "agent-a",
    });
  });
});
