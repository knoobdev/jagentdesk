import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";

import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "./agent-manager.js";
import { ensureAgentLoaded, loadAgentHistory } from "./agent-loading.js";
import { startAgentRun } from "./agent-prompt.js";
import { AgentStorage } from "./agent-storage.js";
import type {
  AgentClient,
  AgentLaunchContext,
  AgentPersistenceHandle,
  AgentResumeSessionOptions,
  AgentSession,
  AgentSessionConfig,
} from "./agent-sdk-types.js";
import { createTestAgentClient, createTestAgentClients } from "../test-utils/fake-agent-client.js";
import { createDaemonTestContext } from "../test-utils/daemon-test-context.js";

test("loads archived records for history and active records with the interactive default", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-loading-purpose-"));
  const logger = createTestLogger();
  const storage = new AgentStorage(path.join(root, "agents"), logger);
  const baseClient = createTestAgentClient("pi");

  const resumeOptions: Array<AgentResumeSessionOptions | undefined> = [];
  const launchContexts: AgentLaunchContext[] = [];
  const resolvedWorkspaceIds: string[] = [];
  const client: AgentClient = {
    provider: baseClient.provider,
    capabilities: baseClient.capabilities,
    createSession: async (
      config: AgentSessionConfig,
      launchContext?: AgentLaunchContext,
    ): Promise<AgentSession> => {
      launchContexts.push(launchContext ?? {});
      return await baseClient.createSession(config, launchContext);
    },
    resumeSession: async (
      handle: AgentPersistenceHandle,
      overrides?: Partial<AgentSessionConfig>,
      launchContext?: AgentLaunchContext,
      options?: AgentResumeSessionOptions,
    ): Promise<AgentSession> => {
      resumeOptions.push(options);
      launchContexts.push(launchContext ?? {});
      return await baseClient.resumeSession(handle, overrides, launchContext);
    },
    fetchCatalog: async (options) => await baseClient.fetchCatalog(options),
    isAvailable: async () => await baseClient.isAvailable(),
  };
  const manager = new AgentManager({
    clients: { pi: client },
    registry: storage,
    resolveWorkspaceProjectResourceApproval: async (workspaceId) => {
      resolvedWorkspaceIds.push(workspaceId);
      return workspaceId === "workspace-active";
    },
    logger,
  });

  const archivedId = "00000000-0000-4000-8000-000000000301";
  const activeId = "00000000-0000-4000-8000-000000000302";

  try {
    const archived = await manager.createAgent({ provider: "pi", cwd: root }, archivedId, {
      workspaceId: "workspace-archived",
    });
    await manager.archiveAgent(archived.id);

    const active = await manager.createAgent({ provider: "pi", cwd: root }, activeId, {
      workspaceId: "workspace-active",
    });
    await manager.closeAgent(active.id);

    await ensureAgentLoaded(archived.id, { agentManager: manager, agentStorage: storage, logger });
    await ensureAgentLoaded(active.id, { agentManager: manager, agentStorage: storage, logger });

    expect(resumeOptions).toEqual([{ purpose: "history" }, { purpose: "interactive" }]);
    expect(resolvedWorkspaceIds).toEqual(["workspace-active"]);
    expect(launchContexts[2]?.approveProjectResources).toBeUndefined();
    expect(launchContexts[3]?.approveProjectResources).toBe(true);
  } finally {
    await Promise.all([
      manager.closeAgent(archivedId).catch(() => undefined),
      manager.closeAgent(activeId).catch(() => undefined),
    ]);
    await manager.flush().catch(() => undefined);
    await storage.flush().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

test.each([false, true])(
  "loads history after its working directory is removed (archived: %s)",
  async (archived) => {
    const root = await mkdtemp(path.join(tmpdir(), "agent-loading-missing-cwd-"));
    const worktree = path.join(root, "managed-worktree");
    await mkdir(worktree, { recursive: true });
    const logger = createTestLogger();
    const storage = new AgentStorage(path.join(root, "agents"), logger);
    const manager = new AgentManager({
      clients: createTestAgentClients(),
      registry: storage,
      logger,
    });

    const agentId = "00000000-0000-4000-8000-000000000501";

    try {
      const agent = await manager.createAgent({ provider: "codex", cwd: worktree }, agentId, {
        workspaceId: "workspace-worktree",
      });
      await startAgentRun(manager, agent.id, "what did you change", logger, {});
      // Dispatching a run does not finish it: the provider appends the reply to its
      // history afterwards, and the turn is finalized only once that append lands.
      // Archive after the turn is finalized so the transcript this test reads back is
      // already on disk when the worktree goes away.
      await expect.poll(() => manager.getAgent(agent.id)?.lifecycle).toBe("idle");
      if (archived) await manager.archiveAgent(agent.id);
      else await manager.closeAgent(agent.id);
      await manager.flush();
      await storage.flush();

      // Archiving the workspace removes the worktree it owned. The agent's history is
      // persisted and reading it must not depend on that directory still being there.
      await rm(worktree, { recursive: true, force: true });

      const loaded = await ensureAgentLoaded(agentId, {
        agentManager: manager,
        agentStorage: storage,
        logger,
        purpose: "history",
      });

      expect(loaded.id).toBe(agentId);
      // The transcript is replayed from the provider's persisted history, so the reply the
      // agent gave before the worktree went away is still readable.
      const replies = manager
        .getTimeline(agentId)
        .filter((item) => item.type === "assistant_message");
      expect(replies.length).toBeGreaterThan(0);
      expect(
        replies.every((item) => item.type === "assistant_message" && item.text.length > 0),
      ).toBe(true);
    } finally {
      await manager.closeAgent(agentId).catch(() => undefined);
      await manager.flush().catch(() => undefined);
      await storage.flush().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("timeline requests read unarchived stored history with a deleted cwd", async () => {
  const ctx = await createDaemonTestContext();
  const cwd = await mkdtemp(path.join(tmpdir(), "timeline-deleted-cwd-"));
  try {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd });
    await ctx.client.sendMessage(agent.id, "remember this conversation");
    await ctx.client.waitForFinish(agent.id, 15000);
    const before = await ctx.client.fetchAgentTimeline(agent.id);
    await ctx.daemon.daemon.agentManager.closeAgent(agent.id);
    await ctx.daemon.daemon.agentManager.flush();
    await rm(cwd, { recursive: true, force: true });
    const after = await ctx.client.fetchAgentTimeline(agent.id);
    expect(after.entries).toEqual(before.entries);
    expect(after.entries.length).toBeGreaterThan(0);
    await expect(ctx.client.sendMessage(agent.id, "continue")).rejects.toThrow(
      "Working directory does not exist",
    );
    await expect(ctx.client.createAgent({ provider: "codex", cwd })).rejects.toThrow(
      "Working directory does not exist",
    );
    await mkdir(cwd);
    await ctx.client.sendMessage(agent.id, "continue after restoring directory");
    expect((await ctx.client.waitForFinish(agent.id, 15000)).status).toBe("idle");
  } finally {
    await ctx.cleanup();
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);

test("timeline reads keep runnable unarchived agents interactive for the next prompt", async () => {
  const clients = createTestAgentClients();
  const base = clients.codex!;
  const purposes: Array<AgentResumeSessionOptions | undefined> = [];
  const client: AgentClient = {
    provider: base.provider,
    capabilities: base.capabilities,
    createSession: (config, context) => base.createSession(config, context),
    resumeSession: (handle, overrides, context, options) => {
      purposes.push(options);
      return base.resumeSession(handle, overrides, context, options);
    },
    fetchCatalog: (options) => base.fetchCatalog(options),
    isAvailable: () => base.isAvailable(),
  };
  const ctx = await createDaemonTestContext({ agentClients: { codex: client } });
  const cwd = await mkdtemp(path.join(tmpdir(), "timeline-interactive-"));
  try {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd });
    await ctx.daemon.daemon.agentManager.closeAgent(agent.id);
    await ctx.client.fetchAgentTimeline(agent.id);
    expect(purposes).toEqual([{ purpose: "interactive" }]);
    await ctx.client.sendMessage(agent.id, "continue after opening history");
    expect((await ctx.client.waitForFinish(agent.id, 15000)).status).toBe("idle");
    const timeline = await ctx.client.fetchAgentTimeline(agent.id);
    expect(timeline.entries.length).toBeGreaterThan(0);
    await ctx.daemon.daemon.agentManager.closeAgent(agent.id);
    await rm(cwd, { recursive: true, force: true });
    await ctx.client.fetchAgentTimeline(agent.id);
    await mkdir(cwd);
    const manager = ctx.daemon.daemon.agentManager;
    await Promise.all([
      manager.tryRunOutOfBand(agent.id, "first prompt"),
      manager.tryRunOutOfBand(agent.id, "second prompt"),
    ]);
    expect(purposes).toEqual([
      { purpose: "interactive" },
      { purpose: "history" },
      undefined, // Reload uses the provider's interactive default.
    ]);
  } finally {
    await ctx.cleanup();
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);

test("reads the stored history when the provider session fails or is slow to reopen", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-loading-stored-history-"));
  const logger = createTestLogger();
  const storage = new AgentStorage(path.join(root, "agents"), logger);
  const baseClient = createTestAgentClient("pi");
  let reopen: "fail" | "hang" | "open" = "open";
  let release: (() => void) | null = null;
  const client: AgentClient = {
    provider: baseClient.provider,
    capabilities: baseClient.capabilities,
    createSession: async (config, launchContext) =>
      await baseClient.createSession(config, launchContext),
    resumeSession: async (handle, overrides, launchContext) => {
      // What the user's daemon logged when an OpenCode child session was gone.
      if (reopen === "fail")
        throw new Error("OpenCode /api/session/child-2/permission failed (HTTP 404)");
      if (reopen === "hang")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return await baseClient.resumeSession(handle, overrides, launchContext);
    },
    fetchCatalog: async (options) => await baseClient.fetchCatalog(options),
    isAvailable: async () => await baseClient.isAvailable(),
  };
  const manager = new AgentManager({ clients: { pi: client }, registry: storage, logger });
  const agentId = "00000000-0000-4000-8000-000000000311";
  const deps = {
    agentManager: manager,
    agentStorage: storage,
    logger,
    purpose: "history" as const,
  };

  try {
    await manager.createAgent({ provider: "pi", cwd: root }, agentId, { workspaceId: "workspace" });
    await manager.appendTimelineItem(agentId, { type: "user_message", text: "build it" });
    await manager.appendTimelineItem(agentId, { type: "assistant_message", text: "built" });
    await manager.closeAgent(agentId);
    expect(manager.hasStoredHistory(agentId)).toBe(true);

    reopen = "fail";
    const failed = await loadAgentHistory(agentId, deps);
    expect(failed).toMatchObject({
      kind: "stored",
      record: { id: agentId },
      providerError: "OpenCode /api/session/child-2/permission failed (HTTP 404)",
    });
    expect(manager.getAgent(agentId)).toBeNull();
    expect(manager.fetchTimeline(agentId).rows.map((row) => row.item)).toMatchObject([
      { type: "user_message", text: "build it" },
      { type: "assistant_message", text: "built" },
    ]);

    reopen = "hang";
    const slow = await loadAgentHistory(agentId, { ...deps, resumeDeadlineMs: 20 });
    expect(slow).toMatchObject({ kind: "stored", providerError: null });
    expect(manager.fetchTimeline(agentId).rows).toHaveLength(2);
    // The resume that outlasted the read keeps going and loads the agent.
    await vi.waitFor(() => expect(release).not.toBeNull());
    release!();
    await vi.waitFor(() => expect(manager.getAgent(agentId)).not.toBeNull());
    expect(await loadAgentHistory(agentId, deps)).toMatchObject({ kind: "live" });
  } finally {
    await manager.closeAgent(agentId).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

test("a resume that fails without a stored history fails the history read", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-loading-no-history-"));
  const logger = createTestLogger();
  const storage = new AgentStorage(path.join(root, "agents"), logger);
  const baseClient = createTestAgentClient("pi");
  const agentId = "00000000-0000-4000-8000-000000000312";
  const writer = new AgentManager({ clients: { pi: baseClient }, registry: storage, logger });
  await writer.createAgent({ provider: "pi", cwd: root }, agentId, { workspaceId: "workspace" });
  await writer.closeAgent(agentId);
  // A daemon whose timeline does not hold the agent (its history is still to be imported).
  const failing: AgentClient = {
    provider: baseClient.provider,
    capabilities: baseClient.capabilities,
    createSession: async (config, launchContext) =>
      await baseClient.createSession(config, launchContext),
    resumeSession: async () => {
      throw new Error("provider is down");
    },
    fetchCatalog: async (options) => await baseClient.fetchCatalog(options),
    isAvailable: async () => await baseClient.isAvailable(),
  };
  const manager = new AgentManager({ clients: { pi: failing }, registry: storage, logger });
  try {
    expect(manager.hasStoredHistory(agentId)).toBe(false);
    await expect(
      loadAgentHistory(agentId, {
        agentManager: manager,
        agentStorage: storage,
        logger,
        purpose: "history",
      }),
    ).rejects.toThrow("provider is down");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a timeline request answers from the stored history when the provider cannot reopen", async () => {
  const clients = createTestAgentClients();
  const base = clients.codex!;
  let reopenFails = false;
  const client: AgentClient = {
    provider: base.provider,
    capabilities: base.capabilities,
    createSession: (config, context) => base.createSession(config, context),
    resumeSession: async (handle, overrides, context, options) => {
      // The user's OpenCode parent failed to reopen because one child session answered 404.
      if (reopenFails)
        throw new Error("OpenCode /api/session/child-2/permission failed (HTTP 404)");
      return await base.resumeSession(handle, overrides, context, options);
    },
    fetchCatalog: (options) => base.fetchCatalog(options),
    isAvailable: () => base.isAvailable(),
  };
  const ctx = await createDaemonTestContext({ agentClients: { codex: client } });
  const cwd = await mkdtemp(path.join(tmpdir(), "timeline-provider-down-"));
  try {
    const agent = await ctx.client.createAgent({ provider: "codex", cwd });
    await ctx.client.sendMessage(agent.id, "remember this conversation");
    await ctx.client.waitForFinish(agent.id, 15000);
    const before = await ctx.client.fetchAgentTimeline(agent.id);
    await ctx.daemon.daemon.agentManager.closeAgent(agent.id);

    reopenFails = true;
    const after = await ctx.client.fetchAgentTimeline(agent.id);
    expect(after.error).toBeNull();
    expect(after.entries.length).toBeGreaterThan(0);
    expect(after.entries).toEqual(before.entries);
    expect(after.agent).toMatchObject({
      id: agent.id,
      lastError: "OpenCode /api/session/child-2/permission failed (HTTP 404)",
    });

    reopenFails = false;
    await ctx.client.sendMessage(agent.id, "continue once the provider is back");
    expect((await ctx.client.waitForFinish(agent.id, 15000)).status).toBe("idle");
  } finally {
    await ctx.cleanup();
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);
