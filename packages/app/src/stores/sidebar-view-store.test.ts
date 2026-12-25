import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StateStorage } from "zustand/middleware";
import {
  createSidebarViewStorage,
  migrateSidebarViewState,
  summarizeHostFilter,
  useSidebarViewStore,
} from "./sidebar-view-store";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn().mockResolvedValue(null),
    setItem: vi.fn().mockResolvedValue(undefined),
    removeItem: vi.fn().mockResolvedValue(undefined),
  },
}));

interface MemoryStorage extends StateStorage<Promise<void>> {
  reads: string[];
}

function createMemoryStorage(entries: Record<string, string | null>): MemoryStorage {
  const reads: string[] = [];
  return {
    reads,
    getItem: async (name) => {
      reads.push(name);
      return entries[name] ?? null;
    },
    setItem: async (name, value) => {
      entries[name] = value;
    },
    removeItem: async (name) => {
      entries[name] = null;
    },
  };
}

describe("sidebar view store", () => {
  beforeEach(() => {
    useSidebarViewStore.setState({
      groupMode: "project",
      hostFilters: [],
      currentHost: null,
      showBackground: false,
    });
  });

  it("toggles multiple hosts into and out of the filter", () => {
    const store = useSidebarViewStore.getState();
    store.toggleHostFilter("host-a");
    store.toggleHostFilter("host-b");

    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-a", "host-b"]);

    store.toggleHostFilter("host-a");

    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-b"]);

    store.clearHostFilters();

    expect(useSidebarViewStore.getState().hostFilters).toEqual([]);
  });

  it("keeps host filters that still point at available hosts", () => {
    const store = useSidebarViewStore.getState();
    store.toggleHostFilter("host-a");
    store.toggleHostFilter("host-b");

    store.reconcileHostFilters(["host-a", "host-b", "host-c"]);

    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-a", "host-b"]);
  });

  it("drops a host filter after that host is removed", () => {
    const store = useSidebarViewStore.getState();
    store.toggleHostFilter("host-a");
    store.toggleHostFilter("removed-host");

    store.reconcileHostFilters(["host-a"]);

    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-a"]);
  });

  it("migrates legacy per-host group modes to the new global mode", () => {
    expect(
      migrateSidebarViewState({
        groupModeByServerId: {
          "host-a": "project",
          "host-b": "status",
        },
      }),
    ).toEqual({
      workspaceSort: "created",
      showBackground: false,
      groupMode: "status",
      hostFilters: [],
    });
  });

  it("clears a host filter stored before v5 once, since old versions set it on their own", () => {
    expect(migrateSidebarViewState({ groupMode: "status", hostFilters: ["host-a"] }, 4)).toEqual({
      workspaceSort: "created",
      showBackground: false,
      groupMode: "status",
      hostFilters: [],
      currentHost: null,
    });
    expect(migrateSidebarViewState({ groupMode: "status", hostFilter: "host-a" }, 1)).toEqual(
      expect.objectContaining({ hostFilters: [] }),
    );
  });

  it("keeps current persisted sidebar view state during version migration", () => {
    expect(
      migrateSidebarViewState({
        groupMode: "status",
        hostFilters: ["host-a", "host-b"],
        currentHost: "host-b",
      }),
    ).toEqual({
      workspaceSort: "created",
      showBackground: false,
      groupMode: "status",
      hostFilters: ["host-a", "host-b"],
      currentHost: "host-b",
    });
  });

  it("focusing a host never narrows the filter (A39.20)", () => {
    const store = useSidebarViewStore.getState();
    store.focusHost("host-a");
    expect(useSidebarViewStore.getState()).toMatchObject({
      hostFilters: [],
      currentHost: "host-a",
    });

    store.toggleHostFilter("host-a");
    store.focusHost("host-b");
    expect(useSidebarViewStore.getState()).toMatchObject({
      hostFilters: ["host-a", "host-b"],
      currentHost: "host-b",
    });

    store.focusHost("host-a");
    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-a", "host-b"]);
  });

  it("adds a navigation target to an active filter and leaves an empty one empty", () => {
    const store = useSidebarViewStore.getState();
    store.includeHostInFilter("host-b");
    expect(useSidebarViewStore.getState().hostFilters).toEqual([]);
    store.toggleHostFilter("host-a");
    store.includeHostInFilter("host-b");
    expect(useSidebarViewStore.getState().hostFilters).toEqual(["host-a", "host-b"]);
  });

  it("reports how many known hosts the filter shows, only while it hides one", () => {
    expect(summarizeHostFilter([], ["a", "b"])).toBeNull();
    expect(summarizeHostFilter(["a"], ["a", "b"])).toEqual({ shown: 1, total: 2 });
    expect(summarizeHostFilter(["a", "b"], ["a", "b"])).toBeNull();
    expect(summarizeHostFilter(["a", "gone"], ["a", "b", "c"])).toEqual({ shown: 1, total: 3 });
  });

  it("falls back to the legacy storage key when the new key is empty", async () => {
    const storage = createMemoryStorage({
      "sidebar-view": null,
      "sidebar-group-mode": JSON.stringify({
        state: { groupModeByServerId: { "host-a": "status" } },
        version: 0,
      }),
    });

    const value = await createSidebarViewStorage(storage).getItem("sidebar-view");

    expect(value).toBe(
      JSON.stringify({
        state: { groupModeByServerId: { "host-a": "status" } },
        version: 0,
      }),
    );
    expect(storage.reads).toEqual(["sidebar-view", "sidebar-group-mode"]);
  });

  it("uses the new storage key without reading the legacy key when current state exists", async () => {
    const storage = createMemoryStorage({
      "sidebar-view": JSON.stringify({
        state: { groupMode: "project", hostFilters: ["host-a"] },
        version: 2,
      }),
      "sidebar-group-mode": JSON.stringify({
        state: { groupModeByServerId: { "host-b": "status" } },
        version: 0,
      }),
    });

    const value = await createSidebarViewStorage(storage).getItem("sidebar-view");

    expect(value).toBe(
      JSON.stringify({
        state: { groupMode: "project", hostFilters: ["host-a"] },
        version: 2,
      }),
    );
    expect(storage.reads).toEqual(["sidebar-view"]);
  });
});

it("persists background visibility with the sidebar display preferences", () => {
  useSidebarViewStore.setState({ showBackground: false });
  useSidebarViewStore.getState().toggleBackground();
  expect(useSidebarViewStore.getState().showBackground).toBe(true);
  expect(
    migrateSidebarViewState({ groupMode: "project", hostFilters: [], showBackground: true })
      .showBackground,
  ).toBe(true);
});
