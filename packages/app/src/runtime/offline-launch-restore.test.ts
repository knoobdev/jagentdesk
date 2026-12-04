// A cold launch while the host is offline: everything the drawer and a chat need comes from the
// replica cache written by an earlier, connected run (spec 10, A10.off.1–2; Paseo #11348).
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceDescriptorPayload } from "@jagentdesk/protocol/messages";
import { DirectorySync } from "@/runtime/directory-sync";
import { ReplicaCache, type CachedDirectory } from "@/runtime/replica-cache";
import { replicaPayloadBytes } from "@/runtime/replica-cache/payload-bytes";
import type {
  ReplicaHostIndex,
  ReplicaRow,
  ReplicaRowChanges,
  ReplicaRowKind,
  ReplicaRowSize,
  ReplicaRowStore,
} from "@/runtime/replica-cache/row-store";
import {
  normalizeProjectDescriptor,
  normalizeWorkspaceDescriptor,
  selectAgentLoadingWait,
  selectAgentTimelineState,
  useSessionStore,
  type Agent,
} from "@/stores/session-store";
import { selectWorkspaceDirectoryServerIds } from "@/stores/session-store-hooks/selectors";
import { createTimelineReplica } from "@/timeline/viewed-timeline-sync";
import type { StreamItem } from "@/types/stream";
import { normalizeAgentSnapshot } from "@/utils/agent-snapshots";

const SERVER_ID = "srv_offline";

/** The shape both persisted backends (IndexedDB on web, expo-sqlite on native) implement. */
class MemoryRowStore implements ReplicaRowStore {
  readonly rows = new Map<string, ReplicaRow>();
  /** Holds whole-host reads (the directory), not targeted reads of one agent or timeline. */
  hostReadGate: Promise<void> | null = null;

  private key(row: Pick<ReplicaRow, "serverId" | "kind" | "id">): string {
    return `${row.serverId}:${row.kind}:${row.id}`;
  }

  async open(): Promise<void> {}

  async read(
    serverId: string,
    kinds: readonly ReplicaRowKind[],
    ids?: readonly string[],
  ): Promise<ReplicaRow[]> {
    if (!ids) await this.hostReadGate;
    const acceptedKinds = new Set(kinds);
    const acceptedIds = ids ? new Set(ids) : null;
    return [...this.rows.values()].filter(
      (row) =>
        row.serverId === serverId &&
        acceptedKinds.has(row.kind) &&
        (!acceptedIds || acceptedIds.has(row.id)),
    );
  }

  async readIndex(): Promise<ReplicaHostIndex[]> {
    const hosts = new Map<string, ReplicaRowSize[]>();
    for (const { serverId, kind, id, payload } of this.rows.values()) {
      const rows = hosts.get(serverId) ?? [];
      rows.push({ serverId, kind, id, bytes: replicaPayloadBytes(payload) });
      hosts.set(serverId, rows);
    }
    return [...hosts].map(([serverId, rows]) => ({ serverId, rows }));
  }

  async apply(changes: ReplicaRowChanges): Promise<void> {
    for (const key of changes.deletes) this.rows.delete(this.key(key));
    for (const row of changes.upserts) this.rows.set(this.key(row), row);
  }

  async deleteHost(serverId: string): Promise<void> {
    for (const [key, row] of this.rows) if (row.serverId === serverId) this.rows.delete(key);
  }

  async renameHost(): Promise<void> {}

  async clear(): Promise<void> {
    this.rows.clear();
  }
}

const noLegacyCleanup = { clearLegacyCache: async () => undefined };

function agent(id: string, title: string): Agent {
  return {
    ...normalizeAgentSnapshot(
      {
        id,
        provider: "codex",
        cwd: "/repo/app",
        workspaceId: "workspace-1",
        model: null,
        createdAt: "2026-12-04T08:00:00.000Z",
        updatedAt: "2026-12-04T08:01:00.000Z",
        lastUserMessageAt: "2026-12-04T08:01:00.000Z",
        status: "idle",
        capabilities: {
          supportsStreaming: true,
          supportsSessionPersistence: true,
          supportsDynamicModes: true,
          supportsMcpServers: true,
          supportsReasoningStream: true,
          supportsToolInvocations: true,
        },
        currentModeId: null,
        availableModes: [],
        pendingPermissions: [],
        persistence: null,
        title,
        labels: {},
        metadata: {},
      },
      SERVER_ID,
    ),
    projectPlacement: null,
  };
}

function workspacePayload(): WorkspaceDescriptorPayload {
  return {
    id: "workspace-1",
    projectId: "project-1",
    projectDisplayName: "app",
    projectRootPath: "/repo/app",
    workspaceDirectory: "/repo/app",
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: "main",
    status: "done",
    statusEnteredAt: "2026-12-04T08:00:00.000Z",
    activityAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
  };
}

function lastKnownDirectory(): CachedDirectory {
  const opened = agent("agent-opened", "Opened before");
  const never = agent("agent-never", "Never opened");
  const workspace = normalizeWorkspaceDescriptor(workspacePayload());
  const project = normalizeProjectDescriptor({
    projectId: "project-1",
    projectDisplayName: "app",
    projectRootPath: "/repo/app",
    projectKind: "git",
  });
  return {
    agents: new Map([
      [opened.id, opened],
      [never.id, never],
    ]),
    workspaces: new Map([[workspace.id, workspace]]),
    projects: new Map([[project.projectId, project]]),
    checkpoint: { agents: { generation: "g", afterSeq: 4 } },
  };
}

function message(id: string, kind: "user_message" | "assistant_message", text: string): StreamItem {
  return {
    kind,
    id,
    text,
    timestamp: new Date("2026-12-04T08:02:00.000Z"),
    timelineCursor: { epoch: "epoch-1", seq: Number(id.replace(/\D/g, "")) },
  } as StreamItem;
}

/** The earlier, connected run: it wrote the directory and the opened chat's tail. */
async function writeEarlierRun(storage: MemoryRowStore): Promise<void> {
  const writer = new ReplicaCache(storage, noLegacyCleanup);
  writer.setHosts([SERVER_ID]);
  writer.replaceDirectoryBaseline(SERVER_ID, lastKnownDirectory());
  writer.commitTimeline(SERVER_ID, "agent-opened", {
    agentId: "agent-opened",
    items: [
      message("m1", "user_message", "Summarize the README"),
      message("m2", "assistant_message", "It is a demo app."),
      message("m3", "user_message", "Thanks"),
    ],
    range: { epoch: "epoch-1", startSeq: 1, endSeq: 3 },
    hasOlder: false,
  });
  await writer.flush();
}

/** The cold launch: a fresh cache over the same rows, a fresh session, no connection at all. */
function launchOffline(storage: MemoryRowStore) {
  const cache = new ReplicaCache(storage, noLegacyCleanup);
  cache.setHosts([SERVER_ID]);
  useSessionStore.getState().initializeSession(SERVER_ID, null);
  const directory = new DirectorySync(
    SERVER_ID,
    {
      onAgentStoppedRunning: () => undefined,
      markAgentLoading: () => undefined,
      markAgentReady: () => undefined,
      markAgentError: () => undefined,
    },
    cache,
  );
  const timelines = createTimelineReplica({
    serverId: SERVER_ID,
    storage: cache,
    prepareAgent: (agentId) => directory.prepareAgentRoute(agentId),
  });
  return { directory, timelines };
}

function session() {
  return useSessionStore.getState().sessions[SERVER_ID];
}

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER_ID);
});

describe("offline launch from the replica cache", () => {
  it("lists the last-known projects, workspaces and agents without the host", async () => {
    const storage = new MemoryRowStore();
    await writeEarlierRun(storage);
    const { directory } = launchOffline(storage);
    expect(session()?.hasRestoredCachedDirectory).toBe(false);

    await directory.restoreCachedDirectory();

    expect([...(session()?.agents.keys() ?? [])].sort()).toEqual(["agent-never", "agent-opened"]);
    expect([...(session()?.workspaces.keys() ?? [])]).toEqual(["workspace-1"]);
    expect([...(session()?.projects.keys() ?? [])]).toEqual(["project-1"]);
    expect(session()?.hasRestoredCachedDirectory).toBe(true);
    // The drawer lists a host restored from the cache; only a live snapshot hydrates it.
    expect(session()?.hasHydratedWorkspaces).toBe(false);
    expect(selectWorkspaceDirectoryServerIds(useSessionStore.getState(), [SERVER_ID])).toEqual([
      SERVER_ID,
    ]);
  });

  it("paints a chat opened before from its cached tail, and says the rest waits on the host", async () => {
    const storage = new MemoryRowStore();
    await writeEarlierRun(storage);
    const { directory, timelines } = launchOffline(storage);
    await directory.restoreCachedDirectory();

    await timelines.prepare("agent-opened");
    const opened = selectAgentTimelineState(session(), "agent-opened");
    expect(opened.status).toBe("painted");
    expect(opened.status === "painted" ? opened.items.map((item) => item.id) : []).toEqual([
      "m1",
      "m2",
      "m3",
    ]);

    await timelines.prepare("agent-never");
    expect(selectAgentTimelineState(session(), "agent-never").status).toBe("cold");
    // The cache has answered for the chat it never held: only the host can fill it now.
    expect(selectAgentLoadingWait(session(), "agent-never")).toEqual({
      waitingFor: "history",
      source: "host",
    });
  });

  it("keeps the whole directory when a route read its own agent from the cache first", async () => {
    const storage = new MemoryRowStore();
    await writeEarlierRun(storage);
    const { directory, timelines } = launchOffline(storage);
    let releaseDirectoryRead!: () => void;
    storage.hostReadGate = new Promise((resolve) => {
      releaseDirectoryRead = resolve;
    });

    // The visible chat prepares its timeline (and so reads its agent row) while the directory
    // read is still in flight, and lands first.
    const restore = directory.restoreCachedDirectory();
    await timelines.prepare("agent-opened");
    expect([...(session()?.agents.keys() ?? [])]).toEqual(["agent-opened"]);
    releaseDirectoryRead();
    await restore;

    expect([...(session()?.agents.keys() ?? [])].sort()).toEqual(["agent-never", "agent-opened"]);
    expect(session()?.workspaces.has("workspace-1")).toBe(true);
    expect(selectAgentTimelineState(session(), "agent-opened").status).toBe("painted");
  });

  it("marks the cache restored even when this device has nothing cached for the host", async () => {
    const storage = new MemoryRowStore();
    const { directory } = launchOffline(storage);

    await directory.restoreCachedDirectory();

    expect(session()?.agents.size).toBe(0);
    expect(session()?.hasRestoredCachedDirectory).toBe(true);
    expect(selectAgentLoadingWait(session(), "agent-unknown")).toEqual({
      waitingFor: "agent",
      source: "host",
    });
  });
});
