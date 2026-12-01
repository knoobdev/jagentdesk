import { createWorkspaceRuntimeStore } from "./workspace-runtime-store/index.js";
import pino from "pino";
import { z } from "zod";
import { describe, expect, test } from "vitest";

import { CLIENT_CAPS } from "@jagentdesk/protocol/client-capabilities";
import {
  AgentTimelineItemPayloadSchema,
  FetchAgentTimelineResponseMessageSchema,
  SessionInboundMessageSchema,
  SessionOutboundMessageSchema,
  type SessionOutboundMessage,
  type UsageReportEntry,
} from "@jagentdesk/protocol/messages";
import { Session, type SessionOptions } from "./session.js";
import { createProviderSnapshotManagerStub } from "./test-utils/session-stubs.js";
import type { AgentTimelineRow } from "./agent/agent-manager.js";
import { InMemoryAgentTimelineStore } from "./agent/agent-timeline-store.js";
import type { AgentTimelineFetchOptions } from "./agent/agent-timeline-store-types.js";
import { handleCreateJAgentDeskWorktreeRequest } from "./worktree-session.js";
import { createPersistedProjectRecord } from "./workspace-registry.js";

const LegacyTimelineEntryPayloadSchema = z.object({
  provider: z.enum(["claude", "codex", "opencode"]),
  item: AgentTimelineItemPayloadSchema,
  timestamp: z.string(),
  seqStart: z.number().int().nonnegative(),
  seqEnd: z.number().int().nonnegative(),
  sourceSeqRanges: z.array(
    z.object({
      startSeq: z.number().int().nonnegative(),
      endSeq: z.number().int().nonnegative(),
    }),
  ),
  // Copied from v0.1.65-beta.3: no reasoning_merge on the wire yet.
  collapsed: z.array(z.enum(["assistant_merge", "tool_lifecycle"])),
});

const LegacyFetchAgentTimelineResponseMessageSchema = z.object({
  type: z.literal("fetch_agent_timeline_response"),
  payload: FetchAgentTimelineResponseMessageSchema.shape.payload.extend({
    entries: z.array(LegacyTimelineEntryPayloadSchema),
  }),
});

interface SessionInternals {
  handleFetchAgentTimelineRequest: (
    message: Extract<
      z.infer<typeof SessionInboundMessageSchema>,
      { type: "fetch_agent_timeline_request" }
    >,
  ) => Promise<void>;
}

class InMemoryAgentManager {
  private readonly timeline = new InMemoryAgentTimelineStore();

  constructor(rows: AgentTimelineRow[]) {
    this.timeline.initialize("agent-1", {
      epoch: "epoch-1",
      rows,
      nextSeq: (rows.at(-1)?.seq ?? 0) + 1,
    });
  }

  getAgent() {
    return {
      id: "agent-1",
      provider: "codex",
      cwd: "/tmp/project",
      model: null,
      thinkingOptionId: null,
      effectiveThinkingOptionId: null,
      createdAt: new Date("2026-05-02T00:00:00.000Z"),
      updatedAt: new Date("2026-05-02T00:00:00.000Z"),
      lastUserMessageAt: null,
      lifecycle: "idle",
      capabilities: {
        supportsStreaming: true,
        supportsSessionPersistence: true,
        supportsDynamicModes: true,
        supportsMcpServers: true,
        supportsReasoningStream: true,
        supportsToolInvocations: true,
        supportsRewindConversation: false,
        supportsRewindFiles: false,
        supportsRewindBoth: false,
      },
      config: { provider: "codex", cwd: "/tmp/project" },
      currentModeId: null,
      availableModes: [],
      pendingPermissions: new Map(),
      bufferedPermissionResolutions: new Map(),
      inFlightPermissionResponses: new Set(),
      pendingReplacement: false,
      persistence: null,
      historyPrimed: true,
      lastUsage: undefined,
      lastError: undefined,
      attention: { requiresAttention: false, attentionReason: null, attentionTimestamp: null },
      foregroundTurnWaiters: new Set(),
      finalizedForegroundTurnIds: new Set(),
      unsubscribeSession: null,
      session: null,
      activeForegroundTurnId: null,
      labels: {},
    };
  }

  getAgentBackgroundWorkSummary() {
    return undefined;
  }

  async warmAgentProgress() {}

  getAgentProgressSummary() {
    return undefined;
  }

  fetchTimeline(_agentId: string, options?: AgentTimelineFetchOptions) {
    return this.timeline.fetch("agent-1", options);
  }

  listAgents() {
    return [];
  }

  subscribe() {
    return () => {};
  }
}

class EmptyAgentStorage {
  async list() {
    return [];
  }

  async get() {
    return null;
  }
}

class EmptyProjectRegistry {
  async list() {
    return [];
  }

  async get() {
    return null;
  }

  async upsert() {}
  async archive() {}
  async remove() {}
  async initialize() {}
  async existsOnDisk() {
    return false;
  }
}

class EmptyWorkspaceRegistry {
  get() {
    return null;
  }

  list() {
    return [];
  }
}

class EmptyDaemonConfigStore {
  get() {
    return {
      mcp: { injectIntoAgents: false },
      providers: {},
    };
  }

  onChange() {
    return () => {};
  }
}

class InMemoryWorktreeWorkflow {
  readonly capturedInputs: unknown[] = [];

  async create(input: unknown) {
    this.capturedInputs.push(input);
    return {} as never;
  }
}

function createSessionForWireCompatTest(options?: {
  clientCapabilities?: Record<string, unknown> | null;
  messages?: SessionOutboundMessage[];
  rows?: AgentTimelineRow[];
  pluginRuntime?: SessionOptions["pluginRuntime"];
  onMessageToSource?: SessionOptions["onMessageToSource"];
}): Session {
  const messages = options?.messages ?? [];
  const rows: AgentTimelineRow[] = [
    {
      seq: 1,
      timestamp: "2026-05-02T00:00:00.000Z",
      item: { type: "reasoning", text: "Step " },
    },
    {
      seq: 2,
      timestamp: "2026-05-02T00:00:00.100Z",
      item: { type: "reasoning", text: "by step" },
    },
    {
      seq: 3,
      timestamp: "2026-05-02T00:00:00.200Z",
      item: { type: "assistant_message", text: "done" },
    },
  ];

  const session = new Session({
    workspaceRuntimeStore: createWorkspaceRuntimeStore(),
    clientId: "wire-compat-client",
    scopes: ["*"],
    clientCapabilities: options?.clientCapabilities ?? null,
    onMessage: (message) => messages.push(message),
    logger: pino({ level: "silent" }),
    downloadTokenStore: {} as SessionOptions["downloadTokenStore"],
    pushNotifications: {} as SessionOptions["pushNotifications"],
    jagentdeskHome: "/tmp/jagentdesk-home",
    agentManager: new InMemoryAgentManager(
      options?.rows ?? rows,
    ) as unknown as SessionOptions["agentManager"],
    agentStorage: new EmptyAgentStorage() as unknown as SessionOptions["agentStorage"],
    projectRegistry: new EmptyProjectRegistry() as unknown as SessionOptions["projectRegistry"],
    workspaceRegistry:
      new EmptyWorkspaceRegistry() as unknown as SessionOptions["workspaceRegistry"],
    scheduleService: {} as SessionOptions["scheduleService"],
    checkoutDiffManager: {
      scheduleRefreshForCwd() {},
      onWorkspaceStateMayHaveChanged() {},
    } as unknown as SessionOptions["checkoutDiffManager"],
    github: {
      invalidate() {},
      async searchIssuesAndPrs() {
        return [];
      },
      async createPullRequest() {
        return null;
      },
    } as unknown as SessionOptions["github"],
    workspaceGitService: {
      async getCheckoutDiff() {
        return null;
      },
      async getSnapshot() {
        return null;
      },
      async suggestBranchesForCwd() {
        return [];
      },
      async listStashes() {
        return [];
      },

      async validateBranchRef() {
        return { ok: false, error: "not found" };
      },
      async hasLocalBranch() {
        return false;
      },
      async resolveRepoRemoteUrl() {
        return null;
      },
      async getProjectSlug() {
        return "project";
      },
    } as unknown as SessionOptions["workspaceGitService"],
    daemonConfigStore:
      new EmptyDaemonConfigStore() as unknown as SessionOptions["daemonConfigStore"],
    stt: null,
    tts: null,
    providerSnapshotManager: createProviderSnapshotManagerStub().manager,
    terminalManager: null,
    ...(options?.pluginRuntime ? { pluginRuntime: options.pluginRuntime } : {}),
    ...(options?.onMessageToSource ? { onMessageToSource: options.onMessageToSource } : {}),
  });

  return session;
}

async function emitTimelineResponse(options?: {
  clientCapabilities?: Record<string, unknown> | null;
  rows?: AgentTimelineRow[];
  request?: Partial<
    Extract<z.infer<typeof SessionInboundMessageSchema>, { type: "fetch_agent_timeline_request" }>
  >;
}): Promise<Extract<SessionOutboundMessage, { type: "fetch_agent_timeline_response" }>> {
  const messages: SessionOutboundMessage[] = [];
  const session = createSessionForWireCompatTest({
    clientCapabilities: options?.clientCapabilities,
    rows: options?.rows,
    messages,
  });
  const internals = session as unknown as SessionInternals;

  await internals.handleFetchAgentTimelineRequest({
    type: "fetch_agent_timeline_request",
    requestId: "req-timeline",
    agentId: "agent-1",
    projection: "projected",
    ...options?.request,
  });

  const response = messages[0];
  expect(response?.type).toBe("fetch_agent_timeline_response");
  if (!response || response.type !== "fetch_agent_timeline_response") {
    throw new Error("Expected fetch_agent_timeline_response");
  }
  return response;
}

test("oversized timeline replies return a correlated error to the requesting source", async () => {
  const source = {};
  const replies: SessionOutboundMessage[] = [];
  let session!: Session;
  session = createSessionForWireCompatTest({
    onMessageToSource: async (target, message) => {
      expect(target).toBe(source);
      replies.push(message);
      if (replies.length === 1) throw new Error("Logical message too large");
    },
  });
  session.updateClientCapabilities({ owned_subscriptions: true }, source);
  try {
    await session.handleMessage(
      {
        type: "fetch_agent_timeline_request",
        requestId: "oversized-request",
        agentId: "agent-1",
        direction: "tail",
        limit: 200,
        projection: "projected",
      },
      source,
    );
    expect(replies).toHaveLength(2);
    expect(replies[1]).toMatchObject({
      type: "fetch_agent_timeline_response",
      payload: {
        requestId: "oversized-request",
        agentId: "agent-1",
        entries: [],
        error: "Logical message too large",
      },
    });
  } finally {
    await session.cleanup();
  }
});

describe("wire compatibility", () => {
  test("sends project updates only to clients that declare support", async () => {
    const project = createPersistedProjectRecord({
      projectId: "project-1",
      rootPath: "/tmp/project",
      kind: "git",
      displayName: "project",
      customName: "Favorite project",
      createdAt: "2026-07-15T00:00:00.000Z",
      updatedAt: "2026-07-15T00:00:00.000Z",
    });
    const legacyMessages: SessionOutboundMessage[] = [];
    const capableMessages: SessionOutboundMessage[] = [];
    const legacy = createSessionForWireCompatTest({ messages: legacyMessages });
    const capable = createSessionForWireCompatTest({
      clientCapabilities: { [CLIENT_CAPS.projectUpdates]: true },
      messages: capableMessages,
    });

    await Promise.all([
      legacy.emitProjectUpdate({ kind: "upsert", project }),
      legacy.emitProjectUpdate({ kind: "remove", projectId: project.projectId }),
      capable.emitProjectUpdate({ kind: "upsert", project }),
      capable.emitProjectUpdate({ kind: "remove", projectId: project.projectId }),
    ]);

    expect(legacyMessages).toEqual([]);
    expect(capableMessages.map((message) => SessionOutboundMessageSchema.parse(message))).toEqual([
      {
        type: "project.update",
        payload: {
          kind: "upsert",
          project: {
            projectId: "project-1",
            projectDisplayName: "Favorite project",
            projectCustomName: "Favorite project",
            projectCustomIconRevision: null,
            projectRootPath: "/tmp/project",
            projectKind: "git",
          },
        },
      },
      {
        type: "project.update",
        payload: { kind: "remove", projectId: "project-1" },
      },
    ]);
  });

  test("publishes rapid project mutations in order before a legacy reconciliation request", async () => {
    const messages: SessionOutboundMessage[] = [];
    const session = createSessionForWireCompatTest({
      clientCapabilities: { [CLIENT_CAPS.projectUpdates]: true },
      messages,
    });
    const project = createPersistedProjectRecord({
      projectId: "project-ordered",
      rootPath: "/tmp/project-ordered",
      kind: "git",
      displayName: "Ordered project",
      createdAt: "2026-07-15T00:00:00.000Z",
      updatedAt: "2026-07-15T00:00:00.000Z",
    });

    await Promise.all([
      session.emitProjectUpdate({ kind: "upsert", project }),
      session.emitProjectUpdate({ kind: "remove", projectId: project.projectId }),
    ]);

    expect(
      messages.flatMap((message) =>
        message.type === "project.update" ? [message.payload.kind] : [],
      ),
    ).toEqual(["upsert", "remove"]);
    // Legacy sync hints remain accepted; reconciliation now returns a complete
    // project snapshot rather than the retired DirectorySyncService journal.
    await session.handleMessage(
      SessionInboundMessageSchema.parse({
        type: "project.list.request",
        requestId: "req-reconcile-projects",
        sync: { generation: "generation", afterSeq: 0 },
      }),
    );
    expect(messages.at(-1)).toEqual({
      type: "project.list.response",
      payload: { requestId: "req-reconcile-projects", projects: [] },
    });
    expect(
      SessionOutboundMessageSchema.safeParse({
        type: "project.list.response",
        payload: {
          requestId: "req-legacy-reconciliation",
          projects: [],
          sync: {
            generation: "generation",
            mode: "changes",
            headSeq: 2,
            removals: [{ id: "project-ordered", seq: 2 }],
          },
        },
      }).success,
    ).toBe(true);
  });

  test("downgrades reasoning_merge for clients that do not declare the capability", async () => {
    const response = await emitTimelineResponse();

    const currentParsed = FetchAgentTimelineResponseMessageSchema.parse(response);
    expect(currentParsed.payload.entries[0]?.collapsed).not.toContain("reasoning_merge");

    const legacyParsed = LegacyFetchAgentTimelineResponseMessageSchema.parse(response);
    expect(legacyParsed.payload.entries[0]?.collapsed).toEqual([]);
  });

  test("preserves reasoning_merge for clients that declare the capability", async () => {
    const response = await emitTimelineResponse({
      clientCapabilities: { [CLIENT_CAPS.reasoningMergeEnum]: true },
    });

    const currentParsed = FetchAgentTimelineResponseMessageSchema.parse(response);
    expect(currentParsed.payload.entries[0]?.collapsed).toContain("reasoning_merge");
  });

  test("carries canonical turn IDs to new clients while legacy schemas ignore them", async () => {
    const response = await emitTimelineResponse({
      rows: [
        {
          seq: 1,
          timestamp: "2026-05-02T00:00:00.000Z",
          turnId: "turn-1",
          item: { type: "user_message", text: "prompt", clientMessageId: "message-1" },
        },
        {
          seq: 2,
          timestamp: "2026-05-02T00:00:01.000Z",
          turnId: "turn-1",
          item: { type: "assistant_message", text: "done" },
        },
      ],
    });

    expect(FetchAgentTimelineResponseMessageSchema.parse(response).payload.entries).toEqual(
      expect.arrayContaining([expect.objectContaining({ turnId: "turn-1" })]),
    );
    expect(LegacyFetchAgentTimelineResponseMessageSchema.parse(response).payload.entries).toEqual(
      expect.arrayContaining([expect.not.objectContaining({ turnId: expect.anything() })]),
    );
  });

  test("returns turn metrics on the turn's footer row while legacy schemas ignore them", async () => {
    const turnMetrics = [
      { label: "Model", value: "GPT-5.4" },
      { label: "Cache", value: "82%", tone: "ok" as const },
    ];
    const response = await emitTimelineResponse({
      rows: [
        {
          seq: 1,
          timestamp: "2026-05-02T00:00:00.000Z",
          item: { type: "user_message", text: "prompt" },
        },
        {
          seq: 2,
          timestamp: "2026-05-02T00:00:01.000Z",
          item: { type: "assistant_message", text: "done" },
          turnMetrics,
        },
      ],
    });

    expect(
      FetchAgentTimelineResponseMessageSchema.parse(response).payload.entries.map(
        (entry) => entry.turnMetrics ?? null,
      ),
    ).toEqual([null, turnMetrics]);
    // A row without metrics sends no field at all.
    expect(JSON.parse(JSON.stringify(response)).payload.entries[0]).not.toHaveProperty(
      "turnMetrics",
    );
    expect(LegacyFetchAgentTimelineResponseMessageSchema.parse(response).payload.entries).toEqual([
      expect.not.objectContaining({ turnMetrics: expect.anything() }),
      expect.not.objectContaining({ turnMetrics: expect.anything() }),
    ]);
  });

  test("legacy worktree request shape normalizes to the same internal input as the new shape", async () => {
    const workflow = new InMemoryWorktreeWorkflow();

    const dependencies = {
      jagentdeskHome: "/tmp/jagentdesk-home",
      describeWorkspaceRecord: async () =>
        ({
          id: "ws-1",
          projectId: "proj-1",
          projectDisplayName: "repo",
          projectRootPath: "/tmp/repo",
          projectKind: "directory",
          workspaceKind: "checkout",
          name: "repo",
          cwd: "/tmp/repo",
          status: "ready",
          activityAt: null,
          scripts: [],
        }) as never,
      emit() {},
      sessionLogger: pino({ level: "silent" }),
      createJAgentDeskWorktreeWorkflow: workflow.create.bind(workflow),
    };

    const legacyRequest = SessionInboundMessageSchema.parse({
      type: "create_jagentdesk_worktree_request",
      requestId: "req-legacy",
      cwd: "/tmp/repo",
      worktreeSlug: "legacy-worktree",
      nameContext: "Investigate flaky test",
      attachments: [
        {
          type: "github_issue",
          mimeType: "application/github-issue",
          number: 55,
          title: "Improve startup error details",
          url: "https://github.com/jagentdesk/jagentdesk/issues/55",
        },
      ],
    });

    const newRequest = SessionInboundMessageSchema.parse({
      type: "create_jagentdesk_worktree_request",
      requestId: "req-new",
      cwd: "/tmp/repo",
      worktreeSlug: "legacy-worktree",
      firstAgentContext: {
        prompt: "Investigate flaky test",
        attachments: [
          {
            type: "github_issue",
            mimeType: "application/github-issue",
            number: 55,
            title: "Improve startup error details",
            url: "https://github.com/jagentdesk/jagentdesk/issues/55",
          },
        ],
      },
    });

    if (legacyRequest.type !== "create_jagentdesk_worktree_request") {
      throw new Error("Expected legacy worktree request");
    }
    if (newRequest.type !== "create_jagentdesk_worktree_request") {
      throw new Error("Expected new worktree request");
    }

    await handleCreateJAgentDeskWorktreeRequest(dependencies, legacyRequest);
    await handleCreateJAgentDeskWorktreeRequest(dependencies, newRequest);

    expect(workflow.capturedInputs).toHaveLength(2);
    expect(workflow.capturedInputs[0]).toEqual(workflow.capturedInputs[1]);
    expect(workflow.capturedInputs[0]).toEqual({
      cwd: "/tmp/repo",
      worktreeSlug: "legacy-worktree",
      firstAgentContext: {
        prompt: "Investigate flaky test",
        attachments: [
          {
            type: "github_issue",
            mimeType: "application/github-issue",
            number: 55,
            title: "Improve startup error details",
            url: "https://github.com/jagentdesk/jagentdesk/issues/55",
          },
        ],
      },
      refName: undefined,
      action: undefined,
      githubPrNumber: undefined,
      runSetup: false,
      jagentdeskHome: "/tmp/jagentdesk-home",
    });
  });
});

// Paseo #11170: live usage reports reach only sources that subscribe to them.
test("pushes reports the daemon updates on its own only to sources that subscribe to them", async () => {
  const messages: SessionOutboundMessage[] = [];
  const listeners = new Set<(report: UsageReportEntry) => void>();
  const pluginRuntime = {
    subscribe: () => () => {},
    subscribeUsageReports: (listener: (report: UsageReportEntry) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as NonNullable<SessionOptions["pluginRuntime"]>;
  const session = createSessionForWireCompatTest({
    messages,
    pluginRuntime,
    clientCapabilities: { [CLIENT_CAPS.explicitEventSubscriptions]: true },
  });
  const report: UsageReportEntry = {
    id: "claude:account",
    account: {},
    fetchedAt: "2026-11-27T12:00:00.000Z",
    sourceId: "claude",
    sourceLabel: "Claude",
    report: { status: "available", windows: [{ id: "five_hour", label: "Session", usedPct: 73 }] },
  };
  const usageMessages = () =>
    messages.filter(
      (message) => message.type === "status" && message.payload.status === "usage_report_changed",
    );

  for (const listener of listeners) listener(report);
  expect(usageMessages()).toEqual([]);

  await session.handleMessage({
    type: "session.events.set_subscription.request",
    requestId: "usage",
    events: ["status.usage_report_changed"],
  });
  for (const listener of listeners) listener(report);
  expect(usageMessages()).toEqual([
    { type: "status", payload: { status: "usage_report_changed", report } },
  ]);

  await session.cleanup();
  expect(listeners.size).toBe(0);
});

test("never pushes live usage reports to apps without explicit event subscriptions", () => {
  const messages: SessionOutboundMessage[] = [];
  const listeners = new Set<(report: UsageReportEntry) => void>();
  createSessionForWireCompatTest({
    messages,
    pluginRuntime: {
      subscribe: () => () => {},
      subscribeUsageReports: (listener: (report: UsageReportEntry) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as NonNullable<SessionOptions["pluginRuntime"]>,
  });
  for (const listener of listeners)
    listener({
      id: "codex:account",
      account: {},
      fetchedAt: "2026-11-27T12:00:00.000Z",
      sourceId: "codex",
      sourceLabel: "Codex",
      report: { status: "available", windows: [] },
    });
  expect(messages.filter((message) => message.type === "status")).toEqual([]);
});
