import { useDraftStore } from "@/stores/draft-store";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { describe, expect, it } from "vitest";
import type { DaemonClient, FetchAgentsEntry } from "@jagentdesk/client/internal/daemon-client";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import { useSessionStore } from "@/stores/session-store";
import { AgentDirectoryReplica } from "./agent-replica";

function payload(title: string): AgentSnapshotPayload {
  return {
    id: "agent",
    provider: "codex",
    cwd: "/repo",
    model: null,
    createdAt: "2026-07-17T00:00:00.000Z",
    updatedAt: "2026-07-17T00:01:00.000Z",
    lastUserMessageAt: null,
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
  };
}

function entry(agent: AgentSnapshotPayload): FetchAgentsEntry {
  return {
    agent,
    project: {
      projectKey: "/repo",
      projectName: "repo",
      checkout: {
        cwd: "/repo",
        isGit: false,
        currentBranch: null,
        remoteUrl: null,
        worktreeRoot: null,
        isJAgentDeskOwnedWorktree: false,
        mainRepoRoot: null,
      },
    },
  };
}

describe("AgentDirectoryReplica", () => {
  it("changes pending permissions only when an update changes the agent's permissions", () => {
    const serverId = "agent-replica-pending-permissions";
    const store = useSessionStore.getState();
    store.initializeSession(serverId, null as unknown as DaemonClient);
    const replica = new AgentDirectoryReplica(serverId, () => undefined);
    const pendingPermissions = () =>
      useSessionStore.getState().sessions[serverId]?.pendingPermissions;
    const request = {
      id: "permission-1",
      provider: "codex" as const,
      name: "shell",
      kind: "tool" as const,
      input: { command: "ls" },
    };
    const project = entry(payload("agent")).project;
    replica.commitSnapshot([entry({ ...payload("agent"), pendingPermissions: [request] })], []);
    const before = pendingPermissions();

    replica.applyDelta({
      kind: "upsert",
      agent: {
        ...payload("agent"),
        pendingPermissions: [{ ...request, input: { command: "ls" } }],
        updatedAt: "2026-07-17T00:02:00.000Z",
        lastUsage: { inputTokens: 10, outputTokens: 20 },
      },
      project,
    });
    const afterUsage = pendingPermissions();
    replica.applyDelta({
      kind: "upsert",
      agent: { ...payload("agent"), updatedAt: "2026-07-17T00:03:00.000Z" },
      project,
    });
    const afterResolve = pendingPermissions();

    expect(afterUsage).toBe(before);
    expect([...(afterUsage?.values() ?? [])]).toEqual([
      { key: "agent:permission-1", agentId: "agent", request },
    ]);
    expect(afterResolve?.size).toBe(0);
    store.clearSession(serverId);
  });

  it("keeps membership authoritative across remove, stale timeline, and re-add", () => {
    const serverId = "agent-replica";
    const store = useSessionStore.getState();
    store.initializeSession(serverId, null as unknown as DaemonClient);
    const replica = new AgentDirectoryReplica(serverId, () => undefined);
    replica.commitSnapshot([entry(payload("directory"))], []);
    const directoryPlacement = useSessionStore
      .getState()
      .sessions[serverId]?.agents.get("agent")?.projectPlacement;
    expect(directoryPlacement).toBeDefined();
    const staleToken = replica.captureTimeline("agent");

    replica.remove("agent");
    expect(replica.submitTimelineAgent(staleToken, payload("stale"))).toBe(false);
    expect(useSessionStore.getState().sessions[serverId]?.agents.has("agent")).toBe(false);

    replica.applyDelta({
      kind: "upsert",
      agent: payload("re-added"),
      project: entry(payload("x")).project,
    });
    expect(replica.submitTimelineAgent(staleToken, payload("still stale"))).toBe(false);
    const currentToken = replica.captureTimeline("agent");
    expect(replica.submitTimelineAgent(currentToken, payload("current"))).toBe(true);
    expect(useSessionStore.getState().sessions[serverId]?.agents.get("agent")?.title).toBe(
      "current",
    );
    expect(
      useSessionStore.getState().sessions[serverId]?.agents.get("agent")?.projectPlacement,
    ).toEqual(directoryPlacement);
    store.clearSession(serverId);
  });
});

it.each(["delta", "snapshot"] as const)(
  "retains a draft after directory removal by %s and clears it on entity deletion",
  (removal) => {
    const serverId = `draft-removal-${removal}`;
    const store = useSessionStore.getState();
    store.initializeSession(serverId, null as unknown as DaemonClient);
    const replica = new AgentDirectoryReplica(serverId, () => undefined);
    replica.commitSnapshot([entry(payload("directory"))], []);
    const draftKey = buildDraftStoreKey({ serverId, agentId: "agent" });
    const draft = { text: "unsent message", attachments: [] };
    useDraftStore.getState().saveDraftInput({ draftKey, draft });
    if (removal === "delta") replica.applyDelta({ kind: "remove", agentId: "agent" });
    else replica.commitSnapshot([], []);
    expect(useDraftStore.getState().getDraftInput(draftKey)).toEqual(draft);
    replica.remove("agent");
    expect(useDraftStore.getState().getDraftInput(draftKey)).toBeUndefined();
    store.clearSession(serverId);
  },
);
