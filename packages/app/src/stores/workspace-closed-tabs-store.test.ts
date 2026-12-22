import { describe, expect, it } from "vitest";
import {
  selectCanReopenClosedTab,
  useWorkspaceClosedTabsStore,
} from "./workspace-closed-tabs-store";

const KEY = "srv:ws-1";

describe("workspace-closed-tabs-store", () => {
  it("pops the most recently closed tab first", () => {
    const store = useWorkspaceClosedTabsStore.getState();
    store.pushClosedTab(KEY, { kind: "files" });
    store.pushClosedTab(KEY, { kind: "changes_tree" });
    expect(useWorkspaceClosedTabsStore.getState().popClosedTab(KEY)).toMatchObject({
      target: { kind: "changes_tree" },
    });
    expect(useWorkspaceClosedTabsStore.getState().popClosedTab(KEY)).toMatchObject({
      target: { kind: "files" },
    });
    expect(useWorkspaceClosedTabsStore.getState().popClosedTab(KEY)).toBeNull();
  });

  it("keeps stacks per workspace and drops entries beyond the limit", () => {
    for (let index = 0; index < 12; index += 1) {
      useWorkspaceClosedTabsStore.getState().pushClosedTab("srv:ws-2", { kind: "files" });
    }
    expect(useWorkspaceClosedTabsStore.getState().closed["srv:ws-2"]).toHaveLength(10);
    // A second workspace's stack is untouched.
    expect(useWorkspaceClosedTabsStore.getState().closed[KEY]).toBeUndefined();
  });

  it("clears a workspace's stack and reports whether a reopen is possible", () => {
    useWorkspaceClosedTabsStore.getState().pushClosedTab(KEY, { kind: "files" });
    expect(selectCanReopenClosedTab(useWorkspaceClosedTabsStore.getState().closed, KEY)).toBe(true);
    expect(selectCanReopenClosedTab(useWorkspaceClosedTabsStore.getState().closed, null)).toBe(
      false,
    );
    useWorkspaceClosedTabsStore.getState().clearClosedTabs(KEY);
    expect(selectCanReopenClosedTab(useWorkspaceClosedTabsStore.getState().closed, KEY)).toBe(
      false,
    );
  });
});
