import { afterEach, describe, expect, it } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { useSessionStore } from "@/stores/session-store";
import type { CachedDirectory, DirectoryReplicaMutation } from "@/runtime/replica-cache";
import { DirectoryRefreshSupersededError, DirectorySync } from "./index";

type WorkspaceFetchResult = Awaited<ReturnType<DaemonClient["fetchWorkspaces"]>>;
type ProjectListResult = Awaited<ReturnType<DaemonClient["listProjects"]>>;

class FakeDirectoryClient {
  getLastServerInfoMessage() {
    return null;
  }
  private pendingProjectFetch: Promise<ProjectListResult> | null = null;
  holdProjectFetch(): (result: ProjectListResult) => void {
    let complete!: (result: ProjectListResult) => void;
    this.pendingProjectFetch = new Promise((resolve) => {
      complete = resolve;
    });
    return complete;
  }
  private signalWorkspaceFetch!: () => void;
  readonly workspaceFetchStarted = new Promise<void>((resolve) => {
    this.signalWorkspaceFetch = resolve;
  });
  fetchAgentsCalls = 0;
  fetchWorkspacesCalls = 0;
  listProjectsCalls = 0;
  private pendingWorkspaceFetch: Promise<WorkspaceFetchResult> | null = null;
  private readonly handlers = new Map<
    SessionOutboundMessage["type"],
    Set<(message: SessionOutboundMessage) => void>
  >();

  on<TType extends SessionOutboundMessage["type"]>(
    type: TType,
    handler: (message: Extract<SessionOutboundMessage, { type: TType }>) => void,
  ): () => void {
    const handlers = this.handlers.get(type) ?? new Set();
    const registered = handler as unknown as (message: SessionOutboundMessage) => void;
    handlers.add(registered);
    this.handlers.set(type, handlers);
    return () => handlers.delete(registered);
  }

  private readonly rawListeners = new Set<(message: SessionOutboundMessage) => void>();
  private readonly replyWaiters = new Map<string, () => void>();

  subscribeRawMessages(handler: (message: SessionOutboundMessage) => void): () => void {
    this.rawListeners.add(handler);
    return () => this.rawListeners.delete(handler);
  }

  /** Resolves when a reply carrying `requestId` arrives, after every listener saw it. */
  awaitReply(requestId: string): Promise<void> {
    return new Promise((resolve) => this.replyWaiters.set(requestId, resolve));
  }

  emit<TType extends SessionOutboundMessage["type"]>(
    message: Extract<SessionOutboundMessage, { type: TType }>,
  ): void {
    for (const listener of this.rawListeners) listener(message);
    for (const handler of this.handlers.get(message.type) ?? []) handler(message);
    if (!("payload" in message)) return;
    const requestId = (message.payload as { requestId?: unknown }).requestId;
    if (typeof requestId !== "string") return;
    this.replyWaiters.get(requestId)?.();
    this.replyWaiters.delete(requestId);
  }

  holdWorkspaceFetch(): (result: WorkspaceFetchResult) => void {
    let complete!: (result: WorkspaceFetchResult) => void;
    this.pendingWorkspaceFetch = new Promise((resolve) => {
      complete = resolve;
    });
    return complete;
  }

  async fetchAgents(): Promise<Awaited<ReturnType<DaemonClient["fetchAgents"]>>> {
    this.fetchAgentsCalls += 1;
    return {
      requestId: "agents",
      entries: [],
      pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
    };
  }

  async fetchWorkspaces(): Promise<WorkspaceFetchResult> {
    this.fetchWorkspacesCalls += 1;
    this.signalWorkspaceFetch();
    if (this.pendingWorkspaceFetch) {
      const pending = this.pendingWorkspaceFetch;
      this.pendingWorkspaceFetch = null;
      return pending;
    }
    return {
      requestId: "workspaces",
      entries: [],
      emptyProjects: [],
      pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
    };
  }

  async listProjects(): Promise<ProjectListResult> {
    this.listProjectsCalls += 1;
    if (this.pendingProjectFetch) return this.pendingProjectFetch;
    return {
      requestId: "projects",
      projects: [
        {
          projectId: "project-1",
          projectKey: "remote:github.com/acme/app",
          projectDisplayName: "acme/app",
          projectRootPath: "/repo/app",
          projectKind: "git",
        },
      ],
    };
  }
}

const serverIds = new Set<string>();

function createDirectory(serverId: string): {
  client: FakeDirectoryClient;
  directory: DirectorySync;
} {
  serverIds.add(serverId);
  const client = new FakeDirectoryClient();
  const directory = new DirectorySync(serverId, {
    onAgentStoppedRunning: () => undefined,
    markAgentLoading: () => undefined,
    markAgentReady: () => undefined,
    markAgentError: () => undefined,
  });
  directory.connectionChanged({
    client: client as unknown as DaemonClient,
    status: "online",
    source: { clientGeneration: 1, connectionEpoch: 1 },
  });
  return { client, directory };
}

afterEach(() => {
  for (const serverId of serverIds) useSessionStore.getState().clearSession(serverId);
  serverIds.clear();
});

describe("DirectorySync session readiness", () => {
  it("waits for workspace capability metadata before choosing the workspace protocol", async () => {
    const serverId = "workspace-metadata";
    const { client, directory } = createDirectory(serverId);

    const refresh = directory.refreshWorkspaces({ subscribe: true });
    await Promise.resolve();
    expect(client.fetchWorkspacesCalls).toBe(0);

    const store = useSessionStore.getState();
    store.initializeSession(serverId, client as unknown as DaemonClient, 1);
    await Promise.resolve();
    expect(client.fetchWorkspacesCalls).toBe(0);

    store.updateSessionServerInfo(serverId, {
      serverId,
      hostname: null,
      version: "test",
      features: { workspaceMultiplicity: true },
    });
    await refresh;

    expect(client.fetchWorkspacesCalls).toBe(1);
    expect(useSessionStore.getState().sessions[serverId]?.hasHydratedWorkspaces).toBe(true);
    directory.dispose();
  });

  it("fetches the project descriptor channel when the daemon advertises it", async () => {
    const serverId = "project-list";
    const { client, directory } = createDirectory(serverId);
    const store = useSessionStore.getState();
    store.initializeSession(serverId, client as unknown as DaemonClient, 1);
    store.updateSessionServerInfo(serverId, {
      serverId,
      hostname: null,
      version: "test",
      features: { workspaceMultiplicity: true, projectList: true },
    });

    await directory.refreshWorkspaces();

    expect(client.listProjectsCalls).toBe(1);
    expect(useSessionStore.getState().sessions[serverId]?.projects.get("project-1")).toMatchObject({
      projectId: "project-1",
      projectKey: "remote:github.com/acme/app",
    });
    directory.dispose();
  });

  it("rejects a session wait on disconnect so the reconnect can refresh", async () => {
    const serverId = "session-wait-reconnect";
    const { client, directory } = createDirectory(serverId);
    const staleRefresh = directory.refreshAgents();
    await Promise.resolve();

    directory.connectionChanged({
      client: null,
      status: "offline",
      source: { clientGeneration: 1, connectionEpoch: 1 },
    });
    await expect(staleRefresh).rejects.toBeInstanceOf(DirectoryRefreshSupersededError);

    directory.connectionChanged({
      client: client as unknown as DaemonClient,
      status: "online",
      source: { clientGeneration: 1, connectionEpoch: 2 },
    });
    const currentRefresh = directory.refreshAgents();
    useSessionStore.getState().initializeSession(serverId, client as unknown as DaemonClient, 1);
    await currentRefresh;

    expect(client.fetchAgentsCalls).toBe(1);
    directory.dispose();
  });

  it("buffers workspace and project updates in the same hydration transaction", async () => {
    const serverId = "workspace-project-transaction";
    const { client, directory } = createDirectory(serverId);
    const store = useSessionStore.getState();
    store.initializeSession(serverId, client as unknown as DaemonClient, 1);
    store.updateSessionServerInfo(serverId, {
      serverId,
      hostname: null,
      version: "test",
      features: { workspaceMultiplicity: true },
    });
    const completeFetch = client.holdWorkspaceFetch();

    const refresh = directory.refreshWorkspaces({ subscribe: true });
    await Promise.resolve();
    client.emit({
      type: "workspace_update",
      payload: {
        kind: "remove",
        id: "removed-workspace",
        emptyProject: {
          projectId: "workspace-project",
          projectDisplayName: "Project from workspace update",
          projectRootPath: "/repo/workspace-project",
          projectKind: "git",
        },
      },
    });
    client.emit({
      type: "project.update",
      payload: {
        kind: "upsert",
        project: {
          projectId: "snapshot-project",
          projectDisplayName: "Renamed during hydration",
          projectRootPath: "/moved/snapshot-project",
          projectKind: "directory",
        },
      },
    });
    completeFetch({
      requestId: "workspaces",
      entries: [],
      emptyProjects: [
        {
          projectId: "snapshot-project",
          projectDisplayName: "Stale snapshot project",
          projectRootPath: "/repo/snapshot-project",
          projectKind: "git",
        },
      ],
      pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
    });
    await refresh;

    const projects = useSessionStore.getState().sessions[serverId]?.projects;
    expect(Array.from(projects?.keys() ?? [])).toEqual(["snapshot-project", "workspace-project"]);
    expect(projects?.get("snapshot-project")).toMatchObject({
      projectDisplayName: "Renamed during hydration",
      projectRootPath: "/moved/snapshot-project",
      projectKind: "directory",
    });
    expect(projects?.get("workspace-project")).toMatchObject({
      projectDisplayName: "Project from workspace update",
    });
    directory.dispose();
  });

  it("buffers project updates from the online epoch before workspace hydration starts", async () => {
    const serverId = "project-before-workspace-hydration";
    const { client, directory } = createDirectory(serverId);
    const store = useSessionStore.getState();
    store.initializeSession(serverId, client as unknown as DaemonClient, 1);
    store.updateSessionServerInfo(serverId, {
      serverId,
      hostname: null,
      version: "test",
      features: { workspaceMultiplicity: true },
    });

    client.emit({
      type: "project.update",
      payload: {
        kind: "upsert",
        project: {
          projectId: "early-project",
          projectDisplayName: "Early project",
          projectRootPath: "/repo/early-project",
          projectKind: "git",
        },
      },
    });

    expect(useSessionStore.getState().sessions[serverId]?.hasHydratedWorkspaces).toBe(false);

    await directory.refreshWorkspaces({ subscribe: true });

    expect(useSessionStore.getState().sessions[serverId]?.hasHydratedWorkspaces).toBe(true);
    expect(
      useSessionStore.getState().sessions[serverId]?.projects.get("early-project"),
    ).toMatchObject({
      projectDisplayName: "Early project",
      projectRootPath: "/repo/early-project",
    });
    directory.dispose();
  });
});

it("starts workspace fetching before projects finish and applies empty-project overlays last", async () => {
  const serverId = "concurrent-directories";
  const { client, directory } = createDirectory(serverId);
  const store = useSessionStore.getState();
  store.initializeSession(serverId, client as unknown as DaemonClient, 1);
  store.updateSessionServerInfo(serverId, {
    serverId,
    hostname: null,
    version: "test",
    features: { workspaceMultiplicity: true, projectList: true },
  });
  const completeProjects = client.holdProjectFetch();
  const completeWorkspaces = client.holdWorkspaceFetch();
  const refresh = directory.refreshWorkspaces();
  await client.workspaceFetchStarted;
  expect(client.listProjectsCalls).toBe(1);
  expect(client.fetchWorkspacesCalls).toBe(1);
  const project = {
    projectId: "project-1",
    projectDisplayName: "baseline",
    projectRootPath: "/repo",
    projectKind: "git" as const,
  };
  completeWorkspaces({
    requestId: "workspaces",
    entries: [],
    emptyProjects: [{ ...project, projectDisplayName: "overlay" }],
    pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
  });
  await Promise.resolve();
  expect(useSessionStore.getState().sessions[serverId]?.hasHydratedWorkspaces).toBe(false);
  completeProjects({ requestId: "projects", projects: [project] });
  await refresh;
  expect(
    useSessionStore.getState().sessions[serverId]?.projects.get("project-1")?.projectDisplayName,
  ).toBe("overlay");
});

it("reattaches released directory listeners on the same connection", () => {
  const { directory, client } = createDirectory("directory-returning-demand");
  directory.dispose();
  expect(
    directory.connectionChanged({
      client: client as unknown as DaemonClient,
      status: "online",
      source: { clientGeneration: 1, connectionEpoch: 1 },
    }),
  ).toBe(true);
  expect(
    directory.connectionChanged({
      client: client as unknown as DaemonClient,
      status: "online",
      source: { clientGeneration: 1, connectionEpoch: 1 },
    }),
  ).toBe(false);
  directory.dispose();
});

function workspacePayload(id: string, name: string) {
  return {
    id,
    projectId: "project-burst",
    projectDisplayName: "burst",
    projectRootPath: "/repo/burst",
    workspaceDirectory: `/repo/burst/${id}`,
    projectKind: "git" as const,
    workspaceKind: "local_checkout" as const,
    name,
    status: "done" as const,
    statusEnteredAt: null,
    archivingAt: null,
    activityAt: null,
    diffStat: null,
    scripts: [],
  };
}

async function createHydratedDirectoryWithCheckpoints(serverId: string) {
  serverIds.add(serverId);
  const client = new FakeDirectoryClient();
  const checkpointWrites: DirectoryReplicaMutation[][] = [];
  const directory = new DirectorySync(
    serverId,
    {
      onAgentStoppedRunning: () => undefined,
      markAgentLoading: () => undefined,
      markAgentReady: () => undefined,
      markAgentError: () => undefined,
    },
    {
      readAgent: async () => undefined,
      readWorkspace: async () => undefined,
      readDirectory: async (): Promise<CachedDirectory> => ({
        agents: new Map(),
        workspaces: new Map(),
        projects: new Map(),
      }),
      commitDirectoryMutations: (_serverId, mutations) => {
        checkpointWrites.push([...mutations]);
      },
      replaceDirectoryBaseline: () => undefined,
    },
  );
  const store = useSessionStore.getState();
  store.initializeSession(serverId, client as unknown as DaemonClient, 1);
  store.updateSessionServerInfo(serverId, {
    serverId,
    hostname: null,
    version: "test",
    features: { workspaceMultiplicity: true },
  });
  directory.connectionChanged({
    client: client as unknown as DaemonClient,
    status: "online",
    source: { clientGeneration: 1, connectionEpoch: 1 },
  });
  directory.setDemand({}, true);
  await directory.refreshDemand();
  checkpointWrites.length = 0;
  return { client, directory, checkpointWrites };
}

it("batches a burst of 200 workspace_update frames into one store commit and one checkpoint write", async () => {
  const serverId = "workspace-update-burst-batching";
  const { client, directory, checkpointWrites } =
    await createHydratedDirectoryWithCheckpoints(serverId);
  let workspaceStoreCommits = 0;
  let lastWorkspaces = useSessionStore.getState().sessions[serverId]?.workspaces;
  const unsubscribeStore = useSessionStore.subscribe((state) => {
    const next = state.sessions[serverId]?.workspaces;
    if (next !== lastWorkspaces) {
      lastWorkspaces = next;
      workspaceStoreCommits += 1;
    }
  });

  try {
    for (let index = 0; index < 200; index += 1) {
      client.emit({
        type: "workspace_update",
        payload: { kind: "upsert", workspace: workspacePayload(`ws-burst-${index}`, `${index}`) },
      });
    }

    await expect
      .poll(() => useSessionStore.getState().sessions[serverId]?.workspaces.size)
      .toBe(200);
    expect(workspaceStoreCommits).toBe(1);
    expect(checkpointWrites).toHaveLength(1);
    expect(checkpointWrites[0]).toHaveLength(200);
    expect(
      useSessionStore.getState().sessions[serverId]?.workspaces.get("ws-burst-199")?.name,
    ).toBe("199");
  } finally {
    unsubscribeStore();
    directory.dispose();
  }
});

it("applies duplicate upserts and removals within one workspace_update batch in arrival order", async () => {
  const serverId = "workspace-update-batch-ordering";
  const { client, directory, checkpointWrites } =
    await createHydratedDirectoryWithCheckpoints(serverId);

  try {
    client.emit({
      type: "workspace_update",
      payload: { kind: "upsert", workspace: workspacePayload("ws-1", "v1") },
    });
    client.emit({
      type: "workspace_update",
      payload: { kind: "upsert", workspace: workspacePayload("ws-1", "v2") },
    });
    client.emit({
      type: "workspace_update",
      payload: { kind: "upsert", workspace: workspacePayload("ws-2", "ephemeral") },
    });
    client.emit({ type: "workspace_update", payload: { kind: "remove", id: "ws-2" } });
    client.emit({
      type: "workspace_update",
      payload: { kind: "upsert", workspace: workspacePayload("ws-3", "kept") },
    });

    await expect
      .poll(() => useSessionStore.getState().sessions[serverId]?.workspaces.get("ws-3")?.name)
      .toBe("kept");
    const workspaces = useSessionStore.getState().sessions[serverId]?.workspaces;
    expect(workspaces?.get("ws-1")?.name).toBe("v2");
    expect(workspaces?.has("ws-2")).toBe(false);
    expect(checkpointWrites).toHaveLength(1);
  } finally {
    directory.dispose();
  }
});

it("applies a queued workspace_update before a project.update that follows it", async () => {
  const serverId = "workspace-update-then-project";
  const { client, directory } = await createHydratedDirectoryWithCheckpoints(serverId);

  try {
    client.emit({
      type: "workspace_update",
      payload: { kind: "upsert", workspace: workspacePayload("ws-ordered", "before") },
    });
    client.emit({
      type: "project.update",
      payload: {
        kind: "upsert",
        project: {
          projectId: "project-burst",
          projectDisplayName: "renamed",
          projectRootPath: "/repo/burst",
          projectKind: "git",
        },
      },
    });

    // The project update applies synchronously and must see the workspace it renames.
    expect(
      useSessionStore.getState().sessions[serverId]?.workspaces.get("ws-ordered"),
    ).toMatchObject({ name: "before", projectDisplayName: "renamed" });
  } finally {
    directory.dispose();
  }
});

it("applies workspace updates the host sent before a reply by the time the reply resolves", async () => {
  const serverId = "workspace-update-before-reply";
  const { client, directory } = createDirectory(serverId);
  const store = useSessionStore.getState();
  store.initializeSession(serverId, client as unknown as DaemonClient, 1);
  store.updateSessionServerInfo(serverId, {
    serverId,
    hostname: null,
    version: "test",
    features: { workspaceMultiplicity: true, directorySync: true },
  });
  directory.setDemand({}, true);
  await directory.refreshDemand();

  try {
    const restored = client.awaitReply("restore-1");
    client.emit({
      type: "workspace_update",
      payload: {
        kind: "upsert",
        workspace: workspacePayload("ws-restored", "restored"),
        generation: "gen-restore",
        seq: 1,
      },
    });
    client.emit({
      type: "workspace.recovery.restore.response",
      payload: { requestId: "restore-1", workspaceId: "ws-restored", accepted: true, error: null },
    });
    await restored;

    expect(useSessionStore.getState().sessions[serverId]?.workspaces.has("ws-restored")).toBe(true);
  } finally {
    directory.dispose();
  }
});
