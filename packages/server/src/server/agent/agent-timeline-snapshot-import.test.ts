import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { nextTestDatabasePath } from "../test-utils/test-database-path.js";
import { AgentManager } from "./agent-manager.js";
import { ensureAgentLoaded } from "./agent-loading.js";
import type { AgentTimelineItem } from "./agent-sdk-types.js";
import { AgentStorage } from "./agent-storage.js";
import { importAgentTimelineSnapshots } from "./agent-timeline-snapshot-import.js";
import type { ProjectedTimelineRow } from "./timeline-projection.js";
import type { ProviderSubagentDescriptor } from "./provider-subagents/store.js";
import { AgentTimeline, createStoredAgentTimeline } from "./timeline/index.js";
import { openTestTimelineDatabase } from "./timeline/testing.js";
import {
  generateClaudeLargeHistory,
  type ClaudeLargeHistory,
} from "./test-utils/large-history/claude-fixture.js";
import { ClaudeAgentClient } from "./providers/claude/agent.js";

const AGENT_ID = "00000000-0000-4000-8000-00000000c0de";
const logger = createTestLogger();
const STAMP = "2026-11-26T00:00:00.000Z";

function tool(callId: string, status: "running" | "completed"): AgentTimelineItem {
  return {
    type: "tool_call",
    callId,
    name: "shell",
    status,
    error: null,
    detail: {
      type: "plain_text",
      label: "npm test",
      ...(status === "completed" ? { text: "ok" } : {}),
    },
  };
}

function child(id: string, toolCallId: string): ProviderSubagentDescriptor {
  return {
    id,
    parentAgentId: "someone-else",
    parentSubagentId: null,
    provider: "claude",
    title: "Explore",
    description: null,
    status: "completed",
    createdAt: STAMP,
    updatedAt: STAMP,
    toolCallId,
    cwd: null,
    subtitle: null,
  };
}

/**
 * Builds rows the way v0.12.10's in-memory projection did, so the snapshot has the shape that
 * version wrote: streamed text merged, a tool updated in place, metrics on the footer.
 */
function projectedHistory(turns: number): {
  timeline: { epoch: string; nextSeq: number; rows: ProjectedTimelineRow[] };
  source: AgentTimeline;
} {
  const source = new AgentTimeline();
  const scope = { agentId: "source" };
  source.create(scope, { epoch: "epoch-1" });
  let clock = 0;
  const at = (turnId: string) => ({
    turnId,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
  });
  for (let turn = 0; turn < turns; turn++) {
    const turnId = `t${turn}`;
    source.append(scope, [
      {
        item: { type: "user_message", text: `Request ${turn}`, messageId: `u${turn}` },
        ...at(turnId),
      },
      { item: { type: "reasoning", text: "Think" }, ...at(turnId) },
      { item: { type: "reasoning", text: "ing" }, ...at(turnId) },
      { item: tool(`call-${turn}`, "running"), ...at(turnId) },
      { item: { type: "assistant_message", text: "Hel" }, ...at(turnId) },
      { item: tool(`call-${turn}`, "completed"), ...at(turnId) },
      { item: { type: "assistant_message", text: "lo" }, ...at(turnId) },
    ]);
    source.stampTurnMetrics(scope, [{ label: "Duration", value: "4s" }], { turnId });
  }
  const head = source.describe(scope)!;
  return {
    timeline: { epoch: head.epoch, nextSeq: head.seq + 1, rows: source.readRows(scope) },
    source,
  };
}

function snapshotFile(input: {
  directory: string;
  agentId: string;
  timeline: { epoch: string; nextSeq: number; rows: ProjectedTimelineRow[] };
  subagents?: unknown[];
  historyVersion?: string;
}): string {
  const file = path.join(input.directory, `${encodeURIComponent(input.agentId)}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      agentId: input.agentId,
      provider: "claude",
      sessionId: "session-1",
      historyVersion: input.historyVersion ?? "v1",
      writtenAt: STAMP,
      timeline: input.timeline,
      subagents: input.subagents ?? [],
    }),
  );
  return file;
}

describe("importing v0.12.10 timeline snapshots", () => {
  let root: string;
  let directory: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "agent-timeline-snapshot-import-"));
    directory = path.join(root, "agent-timelines");
    mkdirSync(directory);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("imports each snapshot with its epoch, sequence numbers and children, then deletes it", async () => {
    const { timeline, source } = projectedHistory(3);
    const kidRows = projectedHistory(1).timeline;
    const file = snapshotFile({
      directory,
      agentId: "agent-a",
      timeline,
      subagents: [
        { subagent: child("kid", "call-0"), timeline: kidRows },
        { subagent: child("silent", "call-1"), timeline: null },
      ],
    });
    const store = createStoredAgentTimeline(openTestTimelineDatabase());

    const result = await importAgentTimelineSnapshots({ directory, timeline: store, logger });

    expect(result).toEqual({ imported: ["agent-a"], kept: [] });
    expect(existsSync(file)).toBe(false);
    expect(existsSync(directory)).toBe(false);
    const scope = { agentId: "agent-a" };
    expect(store.describe(scope)).toMatchObject({
      epoch: "epoch-1",
      seq: timeline.nextSeq - 1,
      providerHistoryPending: false,
      snapshotSource: { provider: "claude", sessionId: "session-1", historyVersion: "v1" },
    });
    // Pages a client asks for read exactly as they did from the projection the snapshot held.
    for (const options of [
      { direction: "tail" as const, limit: 5 },
      { direction: "tail" as const, limit: 0, wholeTurns: true },
      { direction: "before" as const, cursor: { epoch: "epoch-1", seq: 12 }, limit: 4 },
      { direction: "after" as const, cursor: { epoch: "epoch-1", seq: 3 }, limit: 6 },
    ]) {
      expect(store.fetch(scope, options)).toEqual(source.fetch({ agentId: "source" }, options));
    }
    expect(store.listChildren("agent-a")).toEqual(
      expect.arrayContaining([
        {
          subagentId: "kid",
          descriptor: { ...child("kid", "call-0"), parentAgentId: "agent-a" },
          retired: false,
        },
        {
          subagentId: "silent",
          descriptor: { ...child("silent", "call-1"), parentAgentId: "agent-a" },
          retired: false,
        },
      ]),
    );
    expect(store.readRows({ agentId: "agent-a", subagentId: "kid" })).toEqual(kidRows.rows);
    // The next row continues the imported sequence.
    const [commit] = store.append(scope, [{ item: { type: "user_message", text: "next" } }]);
    expect(commit).toMatchObject({ epoch: "epoch-1", row: { seq: timeline.nextSeq } });
  });

  test("imports an 8,000-row snapshot in one go", async () => {
    // Each turn projects to 5 rows (prompt, reasoning, tool, and the reply in two runs around the
    // tool's update), so 1,600 turns make 8,000.
    const { timeline } = projectedHistory(1_600);
    expect(timeline.rows).toHaveLength(8_000);
    snapshotFile({ directory, agentId: "big", timeline });
    const store = createStoredAgentTimeline(openTestTimelineDatabase());

    const startedAt = performance.now();
    const result = await importAgentTimelineSnapshots({ directory, timeline: store, logger });
    const durationMs = performance.now() - startedAt;

    expect(result.imported).toEqual(["big"]);
    expect(store.describe({ agentId: "big" })).toMatchObject({ size: 8_000 });
    expect(store.readRows({ agentId: "big" })).toEqual(timeline.rows);
    // Generous: the import runs once per agent, before the daemon listens.
    expect(durationMs).toBeLessThan(20_000);
  });

  test("keeps a corrupt or unknown file, imports the rest, and creates no history for it", async () => {
    const { timeline } = projectedHistory(2);
    const good = snapshotFile({ directory, agentId: "good", timeline });
    const corrupt = path.join(directory, "corrupt.json");
    writeFileSync(corrupt, '{ "version": 1, "agentId": "corrupt", "timeline": { "rows": [ {');
    const unknown = path.join(directory, "unknown.json");
    writeFileSync(unknown, JSON.stringify({ version: 99, agentId: "unknown" }));
    // A file named for one agent holding another agent's snapshot.
    const mismatched = path.join(directory, "named.json");
    snapshotFile({ directory, agentId: "another", timeline });
    writeFileSync(
      mismatched,
      JSON.stringify({ ...JSON.parse(readFileSync(path.join(directory, "another.json"), "utf8")) }),
    );
    rmSync(path.join(directory, "another.json"));
    const store = createStoredAgentTimeline(openTestTimelineDatabase());

    const result = await importAgentTimelineSnapshots({ directory, timeline: store, logger });

    expect(result.imported).toEqual(["good"]);
    expect(result.kept.map((entry) => entry.file).sort()).toEqual([
      "corrupt.json",
      "named.json",
      "unknown.json",
    ]);
    expect(existsSync(good)).toBe(false);
    for (const file of [corrupt, unknown, mismatched]) expect(existsSync(file)).toBe(true);
    for (const agentId of ["corrupt", "unknown", "named", "another"]) {
      expect(store.describe({ agentId })).toBeNull();
    }
  });

  test("a failed import leaves no part of the history and keeps the file", async () => {
    const { timeline } = projectedHistory(2);
    // Two rows claiming the same source seq cannot both be stored; the second insert fails after
    // the history and the first rows were written.
    const broken = {
      ...timeline,
      rows: [...timeline.rows, { ...timeline.rows.at(-1)!, seqStart: timeline.nextSeq + 1 }],
    };
    const file = snapshotFile({
      directory,
      agentId: "broken",
      timeline: broken,
      subagents: [{ subagent: child("kid", "call-0"), timeline: null }],
    });
    const store = createStoredAgentTimeline(openTestTimelineDatabase());

    const result = await importAgentTimelineSnapshots({ directory, timeline: store, logger });

    expect(result.imported).toEqual([]);
    expect(result.kept).toEqual([
      { file: "broken.json", reason: expect.stringMatching(/^Import failed/) },
    ]);
    expect(existsSync(file)).toBe(true);
    expect(store.describe({ agentId: "broken" })).toBeNull();
    expect(store.listChildren("broken")).toEqual([]);
  });

  test("leaves an agent the store already holds alone, file included", async () => {
    const { timeline } = projectedHistory(1);
    const file = snapshotFile({ directory, agentId: "held", timeline });
    const store = createStoredAgentTimeline(openTestTimelineDatabase());
    store.create({ agentId: "held" }, { epoch: "newer" });

    const result = await importAgentTimelineSnapshots({ directory, timeline: store, logger });

    expect(result.imported).toEqual([]);
    expect(existsSync(file)).toBe(true);
    expect(store.describe({ agentId: "held" })).toMatchObject({ epoch: "newer", size: 0 });
  });

  test("a missing directory imports nothing", async () => {
    const store = createStoredAgentTimeline(openTestTimelineDatabase());
    await expect(
      importAgentTimelineSnapshots({
        directory: path.join(root, "absent"),
        timeline: store,
        logger,
      }),
    ).resolves.toEqual({ imported: [], kept: [] });
  });
});

describe("a long Claude agent across daemon restarts", () => {
  let root: string;
  let history: ClaudeLargeHistory;
  let databaseFile: string;
  const previousConfigDir = process.env.CLAUDE_CONFIG_DIR;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "agent-timeline-reopen-"));
    databaseFile = nextTestDatabasePath();
    history = generateClaudeLargeHistory({
      root,
      size: {
        turns: 8,
        toolsPerTurn: 2,
        promptChars: 80,
        thinkingChars: 80,
        textChars: 80,
        toolOutputChars: 400,
        subagentEvery: 4,
        hugeOutputEvery: 0,
        hugeOutputChars: 0,
        imageEvery: 0,
      },
    });
    process.env.CLAUDE_CONFIG_DIR = history.configDir;
  });
  afterEach(() => {
    if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousConfigDir;
    rmSync(root, { recursive: true, force: true });
  });

  function claudeClient(): ClaudeAgentClient {
    return new ClaudeAgentClient({
      logger,
      queryFactory: () => {
        throw new Error("Opening history must not query Claude");
      },
      resolveBinary: async () => process.execPath,
      resolveVersion: async () => "2.1.220",
    });
  }

  /**
   * One daemon lifetime over the same database file: import snapshots, open the agent, read its
   * tail page and subagents, optionally reload it, close it.
   */
  async function openInFreshDaemon(options?: { reload?: boolean }) {
    const database = openTestTimelineDatabase(databaseFile);
    const timeline = createStoredAgentTimeline(database);
    const home = path.join(root, "home");
    await importAgentTimelineSnapshots({
      directory: path.join(home, "agent-timelines"),
      timeline,
      logger,
    });
    const storage = new AgentStorage(path.join(home, "agents"), logger);
    const manager = new AgentManager({
      clients: { claude: claudeClient() },
      registry: storage,
      timeline,
      logger,
    });
    if (!(await storage.get(AGENT_ID))) {
      await storage.upsert({
        id: AGENT_ID,
        provider: "claude",
        cwd: history.cwd,
        createdAt: STAMP,
        updatedAt: STAMP,
        labels: {},
        metadata: {},
        lastStatus: "closed",
        config: null,
        persistence: { provider: "claude", sessionId: history.sessionId },
      });
    }
    await ensureAgentLoaded(AGENT_ID, {
      agentManager: manager,
      agentStorage: storage,
      logger,
      purpose: "history",
    });
    await manager.hydrateTimelineFromProvider(AGENT_ID);
    const reconciled = options?.reload
      ? await manager.reconcileProviderHistory(AGENT_ID)
      : undefined;
    if (reconciled?.kind === "diverged") throw new Error(`diverged: ${reconciled.reason}`);
    const tail = manager.fetchTimeline(AGENT_ID, {
      direction: "tail",
      limit: 40,
      wholeTurns: true,
    });
    const subagents = manager.listProviderSubagents(AGENT_ID).map(({ id, status, title }) => ({
      id,
      status,
      title,
    }));
    await manager.closeAgent(AGENT_ID);
    await manager.flush();
    await storage.flush();
    database.close();
    return { tail, subagents, reconciled };
  }

  function continueOutside(): void {
    appendFileSync(
      history.transcriptPath,
      `${[
        {
          type: "user",
          uuid: "outside-user",
          parentUuid: null,
          sessionId: history.sessionId,
          timestamp: "2026-09-01T00:00:00.000Z",
          message: { role: "user", content: "Continue from the terminal" },
        },
        {
          type: "assistant",
          uuid: "outside-assistant",
          parentUuid: "outside-user",
          sessionId: history.sessionId,
          timestamp: "2026-09-01T00:00:01.000Z",
          message: {
            id: "msg_outside",
            role: "assistant",
            content: [{ type: "text", text: "Answered in the terminal" }],
            stop_reason: "end_turn",
          },
        },
      ]
        .map((record) => JSON.stringify(record))
        .join("\n")}\n`,
    );
  }

  test("imports the provider history once, keeps it across restarts, and Reload adds what the terminal added", async () => {
    const first = await openInFreshDaemon();
    expect(first.tail.rows.at(-1)?.item).toMatchObject({
      type: "assistant_message",
      text: history.lastAssistantText,
    });
    expect(first.subagents).toHaveLength(2);

    // The daemon holds the history: a restart serves it as it was, epoch included.
    const reopened = await openInFreshDaemon();
    expect(reopened.tail.epoch).toBe(first.tail.epoch);
    expect(reopened.tail.rows).toEqual(first.tail.rows);
    expect(reopened.tail.window).toEqual(first.tail.window);
    expect(reopened.subagents).toEqual(first.subagents);

    // The conversation continued outside the daemon. Opening keeps the held history; Reload agent
    // appends the new turn to it, in the same epoch.
    continueOutside();
    const kept = await openInFreshDaemon();
    expect(kept.tail.rows).toEqual(first.tail.rows);
    const reloaded = await openInFreshDaemon({ reload: true });
    expect(reloaded.reconciled).toEqual({ kind: "appended" });
    expect(reloaded.tail.epoch).toBe(first.tail.epoch);
    expect(reloaded.tail.rows.at(-1)?.item).toMatchObject({
      type: "assistant_message",
      text: "Answered in the terminal",
    });
    const again = await openInFreshDaemon({ reload: true });
    expect(again.reconciled).toEqual({ kind: "unchanged" });
    expect(again.tail.rows).toEqual(reloaded.tail.rows);
  });

  /** Writes the snapshot v0.12.10 would have written for the agent's current history. */
  async function writeLegacySnapshot(): Promise<{ epoch: string; rows: ProjectedTimelineRow[] }> {
    // Project the provider history the way the old daemon did: a full replay in memory.
    const storage = new AgentStorage(path.join(root, "legacy-agents"), logger);
    const manager = new AgentManager({
      clients: { claude: claudeClient() },
      registry: storage,
      logger,
    });
    await storage.upsert({
      id: AGENT_ID,
      provider: "claude",
      cwd: history.cwd,
      createdAt: STAMP,
      updatedAt: STAMP,
      labels: {},
      metadata: {},
      lastStatus: "closed",
      config: null,
      persistence: { provider: "claude", sessionId: history.sessionId },
    });
    await ensureAgentLoaded(AGENT_ID, {
      agentManager: manager,
      agentStorage: storage,
      logger,
      purpose: "history",
    });
    await manager.hydrateTimelineFromProvider(AGENT_ID);
    const page = manager.fetchTimeline(AGENT_ID, { direction: "tail", limit: 0 });
    const subagents = manager.listProviderSubagents(AGENT_ID).map((subagent) => ({
      subagent,
      timeline: (() => {
        const rows = manager.fetchProviderSubagentTimeline(AGENT_ID, subagent.id, {
          direction: "tail",
          limit: 0,
        });
        return { epoch: rows.epoch, nextSeq: rows.window.nextSeq, rows: rows.rows };
      })(),
    }));
    await manager.closeAgent(AGENT_ID);
    await storage.flush();
    const session = await claudeClient().resumeSession(
      { provider: "claude", sessionId: history.sessionId },
      { provider: "claude", cwd: history.cwd },
    );
    const historyVersion = await session.readHistoryVersion!();
    await session.close();
    const directory = path.join(root, "home", "agent-timelines");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, `${AGENT_ID}.json`),
      JSON.stringify({
        version: 1,
        agentId: AGENT_ID,
        provider: "claude",
        sessionId: history.sessionId,
        historyVersion,
        writtenAt: STAMP,
        timeline: { epoch: page.epoch, nextSeq: page.window.nextSeq, rows: page.rows },
        subagents,
      }),
    );
    return { epoch: page.epoch, rows: page.rows };
  }

  test("an upgraded daemon serves the snapshot it imported while the provider history is unchanged", async () => {
    const legacy = await writeLegacySnapshot();

    const first = await openInFreshDaemon();

    expect(existsSync(path.join(root, "home", "agent-timelines"))).toBe(false);
    // The client's cursors stay valid: same epoch, same rows.
    expect(first.tail.epoch).toBe(legacy.epoch);
    expect(first.tail.rows).toEqual(legacy.rows.slice(-first.tail.rows.length));
    expect(first.subagents).toHaveLength(2);
    const second = await openInFreshDaemon();
    expect(second.tail).toEqual(first.tail);
  });

  test("an imported snapshot whose provider history changed since replays it, as before", async () => {
    const legacy = await writeLegacySnapshot();
    continueOutside();

    const first = await openInFreshDaemon();

    expect(first.tail.epoch).not.toBe(legacy.epoch);
    expect(first.tail.rows.at(-1)?.item).toMatchObject({
      type: "assistant_message",
      text: "Answered in the terminal",
    });
    expect(first.subagents).toHaveLength(2);
  });

  test("a session whose timeline the host holds does not keep the history it reads later", async () => {
    const client = claudeClient();
    const held = await client.resumeSession(
      { provider: "claude", sessionId: history.sessionId },
      { provider: "claude", cwd: history.cwd },
    );
    held.discardHistoryReplay?.();
    const heldEvents = [];
    for await (const event of held.streamHistory()) heldEvents.push(event);
    await held.close();
    expect(heldEvents).toEqual([]);

    const replayed = await client.resumeSession(
      { provider: "claude", sessionId: history.sessionId },
      { provider: "claude", cwd: history.cwd },
    );
    const replayedEvents = [];
    for await (const event of replayed.streamHistory()) replayedEvents.push(event);
    await replayed.close();
    expect(replayedEvents.length).toBeGreaterThan(40);
  });
});
