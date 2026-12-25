import { describe, expect, it } from "vitest";
import type { RemoteCallRow, RemoteCallStatus } from "./remote-calls";
import type { JAgentDeskSubagentRow, ProviderSubagentRow } from "./select";
import {
  buildTrackTabs,
  pickTrackTab,
  rememberTrackTab,
  rememberedTrackTab,
  stepTrackTab,
  type TrackTab,
} from "./track-tabs";

const LOCAL = "srv_a";

function child(
  id: string,
  input: Partial<JAgentDeskSubagentRow> & { serverId?: string; activityMs?: number } = {},
): JAgentDeskSubagentRow {
  return {
    kind: "jagentdesk",
    address: { serverId: input.serverId ?? LOCAL, agentId: id },
    id,
    provider: "codex",
    title: `Agent ${id}`,
    description: null,
    subtitle: null,
    status: input.status ?? "idle",
    requiresAttention: false,
    needsPermission: input.needsPermission ?? false,
    createdAt: new Date(0),
    lastActivityAt: new Date(input.activityMs ?? 0),
  };
}

function providerChild(
  id: string,
  status: ProviderSubagentRow["status"],
  updatedAtMs = 0,
): ProviderSubagentRow {
  return {
    kind: "provider",
    id,
    parentAgentId: "parent",
    provider: "claude",
    title: "Explore",
    description: `Task ${id}`,
    subtitle: null,
    status,
    requiresAttention: status === "failed",
    createdAt: new Date(0),
    updatedAt: new Date(updatedAtMs),
  };
}

function call(
  serverId: string,
  agentId: string,
  status: RemoteCallStatus = "finished",
  input: { hostLabel?: string; updatedAtMs?: number } = {},
): RemoteCallRow {
  return {
    key: `${serverId}:${agentId}`,
    address: { serverId, agentId },
    hostLabel: input.hostLabel ?? serverId,
    title: `Remote ${agentId}`,
    status,
    calledAtMs: 0,
    updatedAtMs: input.updatedAtMs ?? 0,
  };
}

const NO_LABELS = () => null;

function ids(tab: TrackTab | undefined): string[] {
  return (tab?.items ?? []).map((item) =>
    item.kind === "remote_call" ? item.row.address.agentId : item.row.id,
  );
}

describe("buildTrackTabs", () => {
  it("puts 28 local children and 4 calls to another host in two tabs, this host first", () => {
    const rows = Array.from({ length: 28 }, (_, index) => child(`local-${index}`));
    const calls = Array.from({ length: 4 }, (_, index) =>
      call("srv_b", `remote-${index}`, "finished", { hostLabel: "Build box" }),
    );
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows,
      remoteCalls: calls,
      hostLabel: NO_LABELS,
    });
    expect(tabs.map((tab) => [tab.id, tab.isLocal, tab.label, tab.items.length])).toEqual([
      [LOCAL, true, LOCAL, 28],
      ["srv_b", false, "Build box", 4],
    ]);
  });

  it("puts a child created on another host and a call to that host in the same tab", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [child("kid", { serverId: "srv_b" })],
      remoteCalls: [call("srv_b", "old")],
      hostLabel: NO_LABELS,
    });
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.isLocal).toBe(false);
    expect(ids(tabs[0])).toEqual(expect.arrayContaining(["kid", "old"]));
  });

  it("keeps provider subagents on this host", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [providerChild("p1", "running")],
      remoteCalls: [],
      hostLabel: NO_LABELS,
    });
    expect(tabs.map((tab) => tab.id)).toEqual([LOCAL]);
  });

  it("orders other hosts by label and prefers this app's label for a host", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [child("local")],
      remoteCalls: [
        call("srv_z", "z", "finished", { hostLabel: "alpha (A's name)" }),
        call("srv_c", "c", "finished", { hostLabel: "charlie" }),
        call("srv_b", "b", "finished", { hostLabel: "bravo" }),
      ],
      hostLabel: (serverId) => (serverId === "srv_z" ? "zulu" : null),
    });
    expect(tabs.map((tab) => tab.label)).toEqual([LOCAL, "bravo", "charlie", "zulu"]);
  });

  it("orders a tab: needs permission, running, then the rest by latest activity", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [
        child("old-idle", { activityMs: 10 }),
        child("running", { status: "running", activityMs: 5 }),
        child("failed", { status: "error", activityMs: 20 }),
        child("asking", { status: "running", needsPermission: true, activityMs: 1 }),
        child("new-idle", { activityMs: 30 }),
      ],
      remoteCalls: [],
      hostLabel: NO_LABELS,
    });
    expect(ids(tabs[0])).toEqual(["asking", "running", "new-idle", "failed", "old-idle"]);
  });

  it("lists a fan-out's child that just failed above the ones that finished earlier", () => {
    const fanOut = Array.from({ length: 64 }, (_, index) =>
      index === 31
        ? providerChild("failed", "failed", 1_000)
        : providerChild(`done-${index}`, "completed", index),
    );
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: fanOut,
      remoteCalls: [],
      hostLabel: NO_LABELS,
    });
    expect(ids(tabs[0])[0]).toBe("failed");
  });

  it("orders remote calls by the same rule, using when A last saw them change", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [],
      remoteCalls: [
        call("srv_b", "finished-old", "finished", { updatedAtMs: 1 }),
        call("srv_b", "running", "running", { updatedAtMs: 2 }),
        call("srv_b", "finished-new", "finished", { updatedAtMs: 3 }),
        call("srv_b", "asking", "needs_permission", { updatedAtMs: 0 }),
      ],
      hostLabel: NO_LABELS,
    });
    expect(ids(tabs[0])).toEqual(["asking", "running", "finished-new", "finished-old"]);
  });

  it("marks each tab with its heaviest state: needs permission, then failed, then running", () => {
    const tabs = buildTrackTabs({
      serverId: LOCAL,
      rows: [child("run", { status: "running" }), child("bad", { status: "error" })],
      remoteCalls: [
        call("srv_b", "b1", "running"),
        call("srv_b", "b2", "needs_permission"),
        call("srv_c", "c1", "running"),
        call("srv_d", "d1", "finished"),
        call("srv_e", "e1", "host_unavailable"),
      ],
      hostLabel: NO_LABELS,
    });
    expect(tabs.map((tab) => [tab.id, tab.attention])).toEqual([
      [LOCAL, "failed"],
      ["srv_b", "needs_input"],
      ["srv_c", "running"],
      ["srv_d", null],
      ["srv_e", null],
    ]);
  });
});

function makeTab(id: string, attention: TrackTab["attention"], isLocal = id === LOCAL): TrackTab {
  return { id, isLocal, label: id, items: [], attention };
}

describe("pickTrackTab", () => {
  it("opens this host by default", () => {
    expect(pickTrackTab([makeTab(LOCAL, null), makeTab("srv_b", null)], null)).toBe(LOCAL);
    expect(pickTrackTab([makeTab(LOCAL, "running"), makeTab("srv_b", "needs_input")], null)).toBe(
      LOCAL,
    );
  });

  it("opens the busy host when nothing here is running or wants attention", () => {
    expect(
      pickTrackTab(
        [makeTab(LOCAL, null), makeTab("srv_b", null), makeTab("srv_c", "running")],
        null,
      ),
    ).toBe("srv_c");
  });

  it("opens the tab the user chose last while it still exists", () => {
    const tabs = [makeTab(LOCAL, "running"), makeTab("srv_b", null)];
    expect(pickTrackTab(tabs, "srv_b")).toBe("srv_b");
    expect(pickTrackTab(tabs, "srv_gone")).toBe(LOCAL);
  });

  it("opens the first tab when this host has no agents in the chat", () => {
    expect(pickTrackTab([makeTab("srv_b", null), makeTab("srv_c", null)], null)).toBe("srv_b");
    expect(pickTrackTab([], null)).toBeNull();
  });
});

describe("stepTrackTab", () => {
  const tabs = [makeTab(LOCAL, null), makeTab("srv_b", null), makeTab("srv_c", null)];
  it("moves to the neighbour and wraps", () => {
    expect(stepTrackTab(tabs, LOCAL, 1)).toBe("srv_b");
    expect(stepTrackTab(tabs, "srv_c", 1)).toBe(LOCAL);
    expect(stepTrackTab(tabs, LOCAL, -1)).toBe("srv_c");
    expect(stepTrackTab(tabs, "missing", 1)).toBe(LOCAL);
  });
});

describe("remembered tab", () => {
  it("is kept per chat", () => {
    rememberTrackTab("srv_a:agent-1", "srv_b");
    expect(rememberedTrackTab("srv_a:agent-1")).toBe("srv_b");
    expect(rememberedTrackTab("srv_a:agent-2")).toBeNull();
  });
});
