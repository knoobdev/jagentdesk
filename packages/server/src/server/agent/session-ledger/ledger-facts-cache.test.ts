import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentTimelineItem, ToolCallDetail } from "../agent-sdk-types.js";
import { AgentTimelineStore } from "../agent-timeline-store.js";
import { AgentTimeline } from "../timeline/index.js";
import type { InspectableTimelineBackend } from "../timeline/testing.js";
import { TIMELINE_CONTRACT_BACKENDS } from "../timeline/testing.js";
import { collectTimelineLedgerFacts } from "./ledger-builder.js";
import { LedgerFactsCache, type LedgerFactsSource } from "./ledger-facts-cache.js";
import { SessionContinuity } from "./session-continuity.js";
import { SessionLedgerStore } from "./ledger-store.js";

const AGENT = "agent-1";
const CWD = "/repo";

/** Deterministic PRNG so a failing seed replays. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shell(
  callId: string,
  status: "running" | "completed" | "failed",
  exitCode: number | null,
): AgentTimelineItem {
  const detail = {
    type: "shell" as const,
    command: `npm test -- ${callId}`,
    ...(status === "running" ? {} : { output: `line 1\nline 2\n${callId} done`, exitCode }),
  };
  if (status === "failed") {
    return { type: "tool_call", callId, name: "shell", status, error: "boom", detail };
  }
  return { type: "tool_call", callId, name: "shell", status, error: null, detail };
}

function fileDetail(
  kind: "read" | "edit" | "write",
  filePath: string,
  completed: boolean,
  deleted: boolean,
): ToolCallDetail {
  if (kind === "read") return { type: "read", filePath };
  if (kind === "write") return { type: "write", filePath };
  if (!completed) return { type: "edit", filePath };
  const unifiedDiff = deleted ? "--- a/x\n+++ /dev/null\n" : "--- a/x\n+++ b/x\n";
  return { type: "edit", filePath, unifiedDiff };
}

function fileTool(
  callId: string,
  kind: "read" | "edit" | "write",
  file: string,
  status: "running" | "completed",
  deleted = false,
): AgentTimelineItem {
  const detail = fileDetail(kind, path.join(CWD, file), status === "completed", deleted);
  return { type: "tool_call", callId, name: kind, status, error: null, detail };
}

type Completion = () => AgentTimelineItem;

/** Writes random history to the store, the way providers and the daemon write it. */
class HistoryWriter {
  private turn = 0;
  private call = 0;
  private readonly calls: Completion[] = [];
  private clientMessages: string[] = [];
  /** Each action returns its name, or null when it could not run now. */
  private readonly actions: Array<[weight: number, run: () => string | null]> = [
    [10, () => this.userMessage()],
    [15, () => this.reply()],
    [5, () => this.write({ type: "reasoning", text: "thinking " }, "reasoning")],
    [25, () => this.toolCall()],
    [7, () => this.reemitCall()],
    [4, () => this.write({ type: "error", message: `Error ${this.turn}` }, "error")],
    [
      3,
      () =>
        this.write(
          { type: "assistant_message", text: "[System Error] provider exited" },
          "system-error",
        ),
    ],
    [3, () => this.deliveredMessage()],
    [
      3,
      () =>
        this.write({ type: "notification", level: "info", message: "Switched" }, "notification"),
    ],
    [
      3,
      () =>
        this.write(
          { type: "compaction", status: this.random() < 0.5 ? "loading" : "completed" },
          "compaction",
        ),
    ],
    [4, () => this.metadata()],
    [2, () => this.rewind()],
    [0.5, () => this.replaceHistory()],
    [15.5, () => this.write({ type: "todo", items: [] }, "todo")],
  ];

  constructor(
    private readonly store: AgentTimelineStore,
    private readonly random: () => number,
    private readonly backend: InspectableTimelineBackend,
  ) {}

  step(): string {
    for (;;) {
      let roll = this.random() * 100;
      for (const [weight, run] of this.actions) {
        roll -= weight;
        if (roll >= 0) continue;
        const done = run();
        if (done) return done;
        break;
      }
    }
  }

  private pick<T>(values: readonly T[]): T {
    return values[Math.floor(this.random() * values.length)]!;
  }

  private write(item: AgentTimelineItem, name: string): string {
    this.store.append(AGENT, item);
    return name;
  }

  private userMessage(): string {
    this.turn += 1;
    const clientMessageId = `client-${this.turn}`;
    this.clientMessages.push(clientMessageId);
    const text = this.random() < 0.1 ? "   " : `Request ${this.turn}: ${"x".repeat(this.turn % 7)}`;
    return this.write(
      { type: "user_message", text, messageId: `m-${this.turn}`, clientMessageId },
      "user",
    );
  }

  /** Streamed reply chunks merge into the last row. */
  private reply(): string {
    const chunks = 1 + Math.floor(this.random() * 3);
    for (let chunk = 0; chunk < chunks; chunk += 1) {
      this.store.append(AGENT, {
        type: "assistant_message",
        text: `Answer ${this.turn}.${chunk} `,
      });
    }
    return "assistant";
  }

  private toolCall(): string {
    this.call += 1;
    const callId = `call-${this.call}`;
    const kind = this.pick(["shell", "read", "edit", "write"] as const);
    const file = `src/file-${Math.floor(this.random() * 6)}.ts`;
    const deleted = this.random() < 0.2;
    const failed = this.random() < 0.3;
    const complete: Completion =
      kind === "shell"
        ? () => shell(callId, failed ? "failed" : "completed", failed ? 2 : 0)
        : () => fileTool(callId, kind, file, "completed", deleted);
    this.store.append(
      AGENT,
      kind === "shell" ? shell(callId, "running", null) : fileTool(callId, kind, file, "running"),
    );
    if (this.random() < 0.7) this.store.append(AGENT, complete());
    this.calls.push(complete);
    return "tool";
  }

  /** A provider re-emits a call: recent ones mostly, sometimes one from long ago. */
  private reemitCall(): string | null {
    if (this.calls.length === 0) return null;
    const recent = this.random() < 0.8;
    const index = recent
      ? Math.max(0, this.calls.length - 1 - Math.floor(this.random() * 4))
      : Math.floor(this.random() * this.calls.length);
    return this.write(this.calls[index]!(), recent ? "update-recent" : "update-old");
  }

  private deliveredMessage(): string {
    this.call += 1;
    return this.write(
      {
        type: "tool_call",
        callId: `delivered-${this.call}`,
        name: "external_message",
        status: "completed",
        error: null,
        detail: { type: "plain_text", label: "CI", text: `External ${this.call}` },
      },
      "delivered",
    );
  }

  /** Edits outside the fold change no fact. */
  private metadata(): string | null {
    if (this.clientMessages.length === 0) return null;
    this.store.enrichSubmittedUserMessage(AGENT, this.pick(this.clientMessages), `p-${this.turn}`);
    this.store.stampTurnMetrics(AGENT, [{ label: "Tokens", value: "12" }]);
    return "metadata";
  }

  /** A rewind: a recent prompt and every row after it leave the conversation. */
  private rewind(): string | null {
    const prompts = this.store.getPromptRows(AGENT).slice(-3);
    if (prompts.length === 0) return null;
    const retireFromSeq = this.pick(prompts).seqStart;
    this.backend.retire({ agentId: AGENT }, { retireFromSeq, selectChildren: () => [] });
    return "rewind";
  }

  /** History replaced (provider history reimported): a new epoch. */
  private replaceHistory(): string {
    const rows = this.store.getRows(AGENT).slice(0, Math.floor(this.random() * 20));
    this.store.initialize(AGENT, {
      rows: rows.map(({ seq, timestamp, item }) => ({ seq, timestamp, item })),
    });
    this.calls.length = 0;
    this.clientMessages = [];
    return "replace";
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sourceOf(store: AgentTimelineStore): LedgerFactsSource {
  return {
    head: (agentId) => store.getVersionedHead(agentId),
    firstRowTouchedAfter: (agentId, seq) => store.firstRowTouchedAfter(agentId, seq),
    readRows: (agentId, from, limit) => store.getRowsFrom(agentId, from, limit ?? undefined),
  };
}

function factsFromAllRows(store: AgentTimelineStore) {
  return collectTimelineLedgerFacts({
    rows: store.fetch(AGENT, { direction: "tail", limit: 0 }).rows,
    cwd: CWD,
  });
}

describe.each(TIMELINE_CONTRACT_BACKENDS)("LedgerFactsCache on the $name backend", ({ create }) => {
  function setup(options: { undoableRows?: number; pageRows?: number } = {}) {
    const backend = create();
    const store = new AgentTimelineStore(new AgentTimeline(backend));
    store.initialize(AGENT, {});
    const cache = new LedgerFactsCache(sourceOf(store), options);
    return { backend, store, cache };
  }

  it.each([1, 2, 3, 4, 5, 6])(
    "equals a full rebuild after every write of random history (seed %i)",
    async (seed) => {
      // A small undo window so writes to old rows also take the full-rebuild path; small pages so
      // folds span several pages.
      const { backend, store, cache } = setup(
        seed % 2 === 0 ? { undoableRows: 8, pageRows: 5 } : { pageRows: 64 },
      );
      const writer = new HistoryWriter(store, prng(seed), backend);
      const seen = new Set<string>();
      for (let step = 0; step < 600; step += 1) {
        seen.add(writer.step());
        if (step % 3 === 0 || step > 560) {
          expect((await cache.read(AGENT, CWD)).facts).toEqual(factsFromAllRows(store));
        }
      }
      expect(seen).toEqual(
        new Set([
          "user",
          "assistant",
          "reasoning",
          "tool",
          "update-recent",
          "update-old",
          "error",
          "system-error",
          "delivered",
          "notification",
          "compaction",
          "metadata",
          "rewind",
          "replace",
          "todo",
        ]),
      );
    },
  );

  it("keeps the version while nothing that changes a fact was written", async () => {
    const { store, cache } = setup();
    store.append(AGENT, { type: "user_message", text: "Fix it", clientMessageId: "c1" });
    const first = await cache.read(AGENT, CWD);
    store.enrichSubmittedUserMessage(AGENT, "c1", "p1");
    expect((await cache.read(AGENT, CWD)).version).toBe(first.version);
    store.append(AGENT, { type: "assistant_message", text: "Done" });
    const next = await cache.read(AGENT, CWD);
    expect(next.version).not.toBe(first.version);
    // The earlier result is a snapshot: later folding leaves it as it was.
    expect(first.facts.turns[0]!.answer).toBeNull();
    expect(next.facts.turns[0]!.answer).toBe("Done");
  });

  it("folds only the rows written since the last read", async () => {
    const { store } = setup();
    for (let index = 0; index < 300; index += 1) {
      store.append(AGENT, { type: "user_message", text: `Message ${index}` });
    }
    const reads: Array<[number, number | null]> = [];
    const source = sourceOf(store);
    const counting = new LedgerFactsCache(
      {
        ...source,
        readRows: (agentId, from, limit) => {
          reads.push([from, limit]);
          return source.readRows(agentId, from, limit);
        },
      },
      { pageRows: 128 },
    );
    await counting.read(AGENT, CWD);
    await counting.read(AGENT, CWD);
    store.append(AGENT, { type: "assistant_message", text: "Reply" });
    await counting.read(AGENT, CWD);
    // Three pages from the first row, nothing for the unchanged read, then the one new row.
    expect(reads).toEqual([
      [1, 128],
      [129, 128],
      [257, 128],
      [301, 128],
    ]);
  });

  it("lets go of an agent's fold once nobody has read it for a while", async () => {
    const { store } = setup();
    for (let index = 0; index < 20; index += 1) {
      store.append(AGENT, { type: "user_message", text: `Message ${index}` });
    }
    const reads: number[] = [];
    const source = sourceOf(store);
    const cache = new LedgerFactsCache(
      {
        ...source,
        readRows: (agentId, from, limit) => {
          reads.push(from);
          return source.readRows(agentId, from, limit);
        },
      },
      { pageRows: 128, idleMs: 30 },
    );
    const first = await cache.read(AGENT, CWD);
    // Read again within the idle time: the fold is kept and nothing is read.
    await new Promise((resolve) => setTimeout(resolve, 10));
    await cache.read(AGENT, CWD);
    expect(reads).toEqual([1]);
    // Idle longer than that: the fold is gone, and the next read folds the history again.
    await new Promise((resolve) => setTimeout(resolve, 80));
    const again = await cache.read(AGENT, CWD);
    expect(reads).toEqual([1, 1]);
    expect(again.facts).toEqual(first.facts);
    expect(again.version).not.toBe(first.version);
  });

  it("lets writes land between the pages of a full fold and still returns every row", async () => {
    const { store } = setup();
    for (let index = 0; index < 40; index += 1) {
      store.append(AGENT, shell(`call-${index}`, "running", null));
      store.append(AGENT, { type: "user_message", text: `Message ${index}` });
    }
    const source = sourceOf(store);
    let page = 0;
    const cache = new LedgerFactsCache(
      {
        ...source,
        readRows: (agentId, from, limit) => {
          const rows = source.readRows(agentId, from, limit);
          page += 1;
          if (page === 2) {
            // While the fold yields: a folded call completes, a new row arrives.
            store.append(AGENT, shell("call-0", "completed", 1));
            store.append(AGENT, { type: "assistant_message", text: "Meanwhile" });
          }
          return rows;
        },
      },
      { pageRows: 10 },
    );
    const result = await cache.read(AGENT, CWD);
    expect(result.facts).toEqual(factsFromAllRows(store));
    expect(result.facts.commands[0]).toMatchObject({ exitCode: 1, failed: true });
  });

  it("keeps a returned result as it was while a later read rewinds past an older turn", async () => {
    const { store } = setup();
    store.append(AGENT, { type: "user_message", text: "First" });
    store.append(AGENT, shell("call-1", "running", null));
    store.append(AGENT, { type: "assistant_message", text: "First answer" });
    store.append(AGENT, { type: "user_message", text: "Second" });
    store.append(AGENT, { type: "assistant_message", text: "Second answer" });
    const source = sourceOf(store);
    const seenWhileFolding: unknown[] = [];
    let kept: Awaited<ReturnType<LedgerFactsCache["read"]>> | undefined;
    const cache = new LedgerFactsCache(
      {
        ...source,
        readRows: (agentId, from, limit) => {
          if (kept) seenWhileFolding.push(structuredClone(kept.facts));
          return source.readRows(agentId, from, limit);
        },
      },
      { pageRows: 1 },
    );
    kept = await cache.read(AGENT, CWD);
    const snapshot = structuredClone(kept.facts);
    expect(snapshot.turns[0]!.answer).toBe("First answer");
    // The first turn's call completes: the fold takes its rows back out, past the first answer,
    // and folds them again a page at a time.
    store.append(AGENT, shell("call-1", "completed", 0));
    await cache.read(AGENT, CWD);
    expect(seenWhileFolding.length).toBeGreaterThan(1);
    for (const seen of seenWhileFolding) expect(seen).toEqual(snapshot);
    expect(kept.facts).toEqual(snapshot);
  });

  describe("a read that fails", () => {
    const unhandled: unknown[] = [];
    function recordUnhandled(reason: unknown): void {
      unhandled.push(reason);
    }
    beforeEach(() => {
      unhandled.length = 0;
      process.on("unhandledRejection", recordUnhandled);
    });
    afterEach(() => {
      process.off("unhandledRejection", recordUnhandled);
    });
    /** Lets Node report rejections nobody handled. */
    async function settle(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    it("rejects to the caller only when the agent is unknown", async () => {
      const { cache } = setup();
      await expect(cache.read("agent-gone", CWD)).rejects.toThrow(/Unknown agent/);
      await settle();
      expect(unhandled).toEqual([]);
      // The next read of that agent is not stuck behind the failed one.
      await expect(cache.read("agent-gone", CWD)).rejects.toThrow(/Unknown agent/);
      await settle();
      expect(unhandled).toEqual([]);
    });

    it("rejects to the caller only when the agent is deleted while the fold yields", async () => {
      const { store } = setup();
      for (let index = 0; index < 20; index += 1) {
        store.append(AGENT, { type: "user_message", text: `Message ${index}` });
      }
      const source = sourceOf(store);
      const cache = new LedgerFactsCache(
        {
          ...source,
          readRows: (agentId, from, limit) => {
            const rows = source.readRows(agentId, from, limit);
            store.delete(AGENT);
            return rows;
          },
        },
        { pageRows: 5 },
      );
      await expect(cache.read(AGENT, CWD)).rejects.toThrow(/Unknown agent/);
      await settle();
      expect(unhandled).toEqual([]);
    });
  });
});

describe("ledger view from cached facts", () => {
  it("renders byte-identical Markdown to the view built from every row", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ledger-facts-"));
    dirs.push(home);
    const continuity = new SessionContinuity(
      new SessionLedgerStore(
        async () => path.join(home, "a.ledger.json"),
        pino({ level: "silent" }),
      ),
    );
    const { create } = TIMELINE_CONTRACT_BACKENDS[1]!;
    const backend = create();
    const store = new AgentTimelineStore(new AgentTimeline(backend));
    store.initialize(AGENT, {});
    const cache = new LedgerFactsCache(sourceOf(store));
    const writer = new HistoryWriter(store, prng(42), backend);
    for (let round = 0; round < 12; round += 1) {
      for (let step = 0; step < 150; step += 1) writer.step();
      if (round === 5) {
        await continuity.updateNotes({
          agentId: AGENT,
          update: { goal: "Ship it", decisions: ["Keep the cache"] },
          seq: store.getHead(AGENT).seq,
        });
      }
      const title = round % 4 === 0 ? "Renamed" : "Agent";
      const fromRows = await continuity.renderMarkdown({
        agentId: AGENT,
        cwd: CWD,
        rows: store.fetch(AGENT, { direction: "tail", limit: 0 }).rows,
        title,
      });
      const fromFacts = await continuity.renderMarkdown({
        agentId: AGENT,
        cwd: CWD,
        facts: await cache.read(AGENT, CWD),
        title,
      });
      expect(fromFacts).toBe(fromRows);
      // Read again unchanged: served from the view cache, still identical.
      expect(
        await continuity.renderMarkdown({
          agentId: AGENT,
          cwd: CWD,
          facts: await cache.read(AGENT, CWD),
          title,
        }),
      ).toBe(fromRows);
    }
  });
});
