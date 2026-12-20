import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "../agent-sdk-types.js";
import { collectTimelineLedgerFacts, type LedgerTimelineRow } from "./ledger-builder.js";
import { mergeSessionLedgerUpdate } from "./ledger-merge.js";
import {
  applyLedgerCuts,
  buildLedgerDocument,
  estimateTokens,
  fitHandoff,
  handoffBudgetTokens,
  renderHandoffText,
} from "./ledger-render.js";
import { emptySessionLedger } from "./ledger-schema.js";
import { SessionLedgerStore } from "./ledger-store.js";
import {
  LEDGER_VIEW_BUDGET_TOKENS,
  LEDGER_VIEW_CUT_NOTE,
  SessionContinuity,
} from "./session-continuity.js";

function rows(items: AgentTimelineItem[]): LedgerTimelineRow[] {
  return items.map((item, index) => ({ seq: index + 1, item }));
}

function shell(callId: string, command: string, exitCode: number, output = ""): AgentTimelineItem {
  return {
    type: "tool_call",
    callId,
    name: "Bash",
    status: exitCode === 0 ? "completed" : "failed",
    error: exitCode === 0 ? null : `exit ${exitCode}`,
    detail: { type: "shell", command, exitCode, output },
  } as AgentTimelineItem;
}

function edit(callId: string, filePath: string): AgentTimelineItem {
  return {
    type: "tool_call",
    callId,
    name: "Edit",
    status: "completed",
    error: null,
    detail: { type: "edit", filePath, oldString: "a", newString: "b" },
  };
}

function ids() {
  let next = 0;
  return () => `n${++next}`;
}

describe("mergeSessionLedgerUpdate", () => {
  it("appends decisions and open items anchored to the seq, closes done items, replaces next step", () => {
    const createId = ids();
    const first = mergeSessionLedgerUpdate(
      emptySessionLedger("a1"),
      {
        decisions: ["Use SQLite — no server to run"],
        openItems: ["Write migration", "Add index"],
        nextStep: "Write the migration",
      },
      { seq: 4, at: "t1", createId },
    );
    expect(first.added).toEqual({ decisions: 1, openItems: 2 });
    expect(first.ledger.decisions[0]).toMatchObject({
      text: "Use SQLite — no server to run",
      seq: 4,
    });

    const second = mergeSessionLedgerUpdate(
      first.ledger,
      {
        decisions: ["use sqlite —  no server to run", "Keep the API flat"],
        openItems: [{ text: "write migration", done: true }, "Add index"],
        nextStep: "Add the index",
      },
      { seq: 9, at: "t2", createId },
    );
    expect(second.ledger.decisions.map((note) => [note.text, note.seq])).toEqual([
      ["Use SQLite — no server to run", 4],
      ["Keep the API flat", 9],
    ]);
    expect(second.closed).toBe(1);
    expect(second.added.openItems).toBe(0);
    expect(second.ledger.openItems.map((item) => [item.text, item.seq, item.closedSeq])).toEqual([
      ["Write migration", 4, 9],
      ["Add index", 4, null],
    ]);
    expect(second.ledger.nextStep).toMatchObject({ text: "Add the index", seq: 9 });
    expect(second.nextStepChanged).toBe(true);
  });

  it("replaces the goal with a new one and keeps it when no goal is sent", () => {
    const createId = ids();
    const first = mergeSessionLedgerUpdate(
      emptySessionLedger("a1"),
      { goal: "Port the importer" },
      { seq: 3, at: "t1", createId },
    );
    expect(first.goalChanged).toBe(true);
    expect(first.ledger.goal).toMatchObject({ text: "Port the importer", seq: 3 });
    const second = mergeSessionLedgerUpdate(
      first.ledger,
      { decisions: ["Keep the CLI flags"] },
      { seq: 5, at: "t2", createId },
    );
    expect(second.goalChanged).toBe(false);
    expect(second.ledger.goal?.text).toBe("Port the importer");
    const third = mergeSessionLedgerUpdate(
      second.ledger,
      { goal: "Write the release notes" },
      { seq: 9, at: "t3", createId },
    );
    expect(third.ledger.goal).toMatchObject({ text: "Write the release notes", seq: 9 });
  });

  it("closes an item by id", () => {
    const createId = ids();
    const first = mergeSessionLedgerUpdate(
      emptySessionLedger("a1"),
      { openItems: ["Ship it"] },
      { seq: 1, at: "t", createId },
    );
    const id = first.ledger.openItems[0]!.id;
    const second = mergeSessionLedgerUpdate(
      first.ledger,
      { openItems: [{ text: id, done: true }] },
      { seq: 2, at: "t", createId },
    );
    expect(second.ledger.openItems[0]?.closedSeq).toBe(2);
  });
});

describe("collectTimelineLedgerFacts", () => {
  it("reads user messages verbatim, files, commands with failing tails, errors and turn answers", () => {
    const longGoal = "x".repeat(4100);
    const failingOutput = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");
    const facts = collectTimelineLedgerFacts({
      cwd: "/repo",
      rows: rows([
        { type: "user_message", text: "Fix the parser. Do not touch tests." },
        {
          type: "tool_call",
          callId: "r1",
          name: "Read",
          status: "completed",
          error: null,
          detail: { type: "read", filePath: "/repo/src/parser.ts" },
        },
        edit("e1", "/repo/src/parser.ts"),
        shell("s1", "npm test", 1, failingOutput),
        shell("s2", "git status", 0, "clean"),
        { type: "assistant_message", text: "Working on it" },
        { type: "assistant_message", text: "Parser fixed." },
        { type: "user_message", text: longGoal },
        { type: "assistant_message", text: "[System Error] Claude usage limit reached" },
      ]),
    });
    expect(facts.userMessages[0]).toEqual({ seq: 1, text: "Fix the parser. Do not touch tests." });
    expect(facts.userMessages[1]?.text).toHaveLength(4000);
    expect(facts.userMessages[1]?.originalLength).toBe(4100);
    expect(facts.files).toEqual([
      {
        path: "src/parser.ts",
        operations: ["read", "edit"],
        firstSeq: 2,
        lastSeq: 3,
        lastOperation: "edit",
      },
    ]);
    expect(facts.commands[0]).toMatchObject({ command: "npm test", exitCode: 1, failed: true });
    expect(facts.commands[0]?.outputTail?.split("\n")).toHaveLength(20);
    expect(facts.commands[0]?.outputTail?.startsWith("line 11")).toBe(true);
    expect(facts.commands[1]).toEqual({
      seq: 5,
      command: "git status",
      exitCode: 0,
      failed: false,
    });
    expect(facts.errors).toEqual([{ seq: 9, message: "Claude usage limit reached" }]);
    expect(facts.turns.map((turn) => turn.answer)).toEqual(["Parser fixed.", null]);
  });

  it("keeps only rows after sinceSeq", () => {
    const facts = collectTimelineLedgerFacts({
      rows: rows([
        { type: "user_message", text: "one" },
        { type: "assistant_message", text: "1" },
        { type: "user_message", text: "two" },
        { type: "assistant_message", text: "2" },
      ]),
      sinceSeq: 2,
    });
    expect(facts.userMessages.map((message) => message.text)).toEqual(["two"]);
    expect(facts.latestSeq).toBe(4);
  });
});

function fitHandoffOneCut(document: Parameters<typeof applyLedgerCuts>[0]): boolean {
  return applyLedgerCuts(document, 1) === 1;
}

describe("fitHandoff", () => {
  function bigDocument() {
    const items: AgentTimelineItem[] = [];
    items.push({ type: "user_message", text: "An old request that is done." });
    for (let turn = 0; turn < 40; turn += 1) {
      items.push({ type: "user_message", text: `Request ${turn}` });
      items.push(shell(`s${turn}`, `npm run build-${turn}`, 1, "error\n".repeat(200)));
      items.push(edit(`e${turn}`, `/repo/src/file-${turn}.ts`));
      items.push({ type: "assistant_message", text: `Answer ${turn} ${"a".repeat(1800)}` });
    }
    const facts = collectTimelineLedgerFacts({ rows: rows(items), cwd: "/repo" });
    const diffs = new Map(facts.files.map((file) => [file.path, "+".repeat(3000)]));
    const notes = mergeSessionLedgerUpdate(
      emptySessionLedger("a1"),
      {
        goal: "GOAL: keep the public API unchanged.",
        decisions: ["Keep v1 routes"],
        nextStep: "NEXT: rerun the build",
      },
      { seq: 3, at: "t", createId: ids() },
    ).ledger;
    return buildLedgerDocument({ facts, notes, diffs });
  }

  it("fits a handoff into 60 % of a small window and never cuts the goal, the next step or the newest message", () => {
    const document = bigDocument();
    const render = (current: typeof document) =>
      renderHandoffText({
        document: current,
        mode: "handoff",
        agentId: "a1",
        fromProvider: "Claude",
        toProvider: "Codex",
      });
    const unfitted = estimateTokens(render(document));
    const budget = handoffBudgetTokens(16_000);
    expect(budget).toBe(9_600);
    expect(unfitted).toBeGreaterThan(budget);

    const fitted = fitHandoff({ document, budgetTokens: budget, render });
    expect(fitted.overBudget).toBe(false);
    expect(fitted.estimatedTokens).toBeLessThanOrEqual(budget);
    expect(fitted.text).toContain("GOAL: keep the public API unchanged.");
    expect(fitted.text).toContain("Request 39");
    expect(fitted.text).toContain("NEXT: rerun the build");
    expect(fitted.text).toContain("Earlier requests, newest first.");
  });

  it("cuts the oldest user messages before the newest, and never the newest one", () => {
    const items: AgentTimelineItem[] = [];
    for (let turn = 0; turn < 60; turn += 1) {
      items.push({ type: "user_message", text: `Request ${turn} ${"r".repeat(400)}` });
      items.push({ type: "assistant_message", text: `Answer ${turn}` });
    }
    const facts = collectTimelineLedgerFacts({ rows: rows(items) });
    const document = buildLedgerDocument({
      facts,
      notes: emptySessionLedger("a1"),
      recentTurns: 0,
    });
    const render = (current: typeof document) =>
      renderHandoffText({
        document: current,
        mode: "handoff",
        agentId: "a1",
        fromProvider: "Claude",
        toProvider: "Codex",
      });
    const fitted = fitHandoff({ document, budgetTokens: 2_000, render });
    expect(fitted.text).toContain("Request 59 ");
    expect(fitted.text).not.toContain("Request 0 ");
    expect(fitted.text.indexOf("Request 59 ")).toBeLessThan(fitted.text.indexOf("Request 58 "));
    expect(fitted.text).toMatch(/\(\d+ older messages left out to fit\)/);
  });

  it("lists user messages newest first with their time under the earlier-requests note", () => {
    const facts = collectTimelineLedgerFacts({
      rows: [
        {
          seq: 1,
          item: { type: "user_message", text: "Read the old report" },
          timestamp: "2026-11-01T09:12:00.000Z",
        },
        {
          seq: 2,
          item: { type: "user_message", text: "Continue" },
          timestamp: "2026-11-20T16:40:00.000Z",
        },
      ],
    });
    const text = renderHandoffText({
      document: buildLedgerDocument({ facts, notes: emptySessionLedger("a1"), recentTurns: 0 }),
      mode: "handoff",
      agentId: "a1",
      fromProvider: "Claude",
      toProvider: "Codex",
    });
    expect(text).toContain(
      "Earlier requests, newest first. Older ones may already be done — do not act on them unless the latest message asks.",
    );
    expect(text.indexOf("2026-11-20 16:40Z:\n> Continue")).toBeGreaterThan(0);
    expect(text.indexOf("2026-11-20 16:40Z")).toBeLessThan(text.indexOf("2026-11-01 09:12Z"));
    expect(text).not.toContain("Current goal");
  });

  it("cuts old command output first", () => {
    const document = bigDocument();
    const render = (current: typeof document) =>
      renderHandoffText({
        document: current,
        mode: "handoff",
        agentId: "a1",
        fromProvider: "Claude",
        toProvider: "Codex",
      });
    const full = estimateTokens(render(document));
    // A budget just under the full size only needs the oldest command output removed.
    const fitted = fitHandoff({ document, budgetTokens: full - 100, render });
    expect(document.commands[0]?.outputTail).toBeUndefined();
    expect(document.commands.at(-1)?.outputTail).toBeDefined();
    expect(document.turnAnswers).toHaveLength(37);
    expect(fitted.overBudget).toBe(false);
  });

  it("fits a document thousands of cuts over budget in a few renders, with the one-cut-at-a-time result", () => {
    const items: AgentTimelineItem[] = [];
    for (let turn = 0; turn < 30; turn += 1) {
      items.push({ type: "user_message", text: `Request ${turn} ${"r".repeat(300)}` });
      for (let command = 0; command < 25; command += 1) {
        items.push(
          shell(`s${turn}-${command}`, `npm test -- ${turn}/${command}`, 1, "x\n".repeat(30)),
        );
      }
      items.push({ type: "assistant_message", text: `Answer ${turn} ${"a".repeat(1200)}` });
    }
    const facts = collectTimelineLedgerFacts({ rows: rows(items) });
    const build = () =>
      buildLedgerDocument({ facts, notes: emptySessionLedger("a1"), recentTurns: 0 });
    let renders = 0;
    const render = (current: ReturnType<typeof build>) => {
      renders += 1;
      return renderHandoffText({
        document: current,
        mode: "handoff",
        agentId: "a1",
        fromProvider: "Claude",
        toProvider: "Codex",
      });
    };
    // The cut order fitHandoff follows, one cut and one render at a time.
    const reference = build();
    let referenceText = render(reference);
    let referenceCuts = 0;
    while (estimateTokens(referenceText) > 2_000 && fitHandoffOneCut(reference)) {
      referenceCuts += 1;
      referenceText = render(reference);
    }
    expect(referenceCuts).toBeGreaterThan(700);

    renders = 0;
    const fitted = fitHandoff({ document: build(), budgetTokens: 2_000, render });
    expect(fitted.text).toBe(referenceText);
    expect(renders).toBeLessThan(40);
  });
});

describe("SessionContinuity", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the ledger view of a long autonomous agent small enough for a phone", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ledger-home-"));
    dirs.push(home);
    const continuity = new SessionContinuity(
      new SessionLedgerStore(
        async () => path.join(home, "a1.ledger.json"),
        pino({ level: "silent" }),
      ),
    );
    // The shape of the agent behind the frozen phone: ~15k rows of long autonomous turns.
    const items: AgentTimelineItem[] = [];
    for (let turn = 0; turn < 300; turn += 1) {
      items.push({
        type: "user_message",
        text: `Step ${turn}. ${"Do the next item. ".repeat(60)}`,
      });
      for (let command = 0; command < 20; command += 1) {
        items.push(
          shell(
            `s${turn}-${command}`,
            `npm run check -- ${turn}/${command}`,
            command % 4 === 0 ? 1 : 0,
            "error TS2345\n".repeat(60),
          ),
        );
      }
      for (let file = 0; file < 25; file += 1)
        items.push(edit(`e${turn}-${file}`, `/repo/src/f${(turn * 7 + file) % 400}.ts`));
      items.push({
        type: "assistant_message",
        text: `Step ${turn} done. ${"Summary. ".repeat(200)}`,
      });
    }
    const timeline = rows(items);
    expect(timeline.length).toBeGreaterThan(14_000);
    await continuity.updateNotes({
      agentId: "a1",
      update: {
        goal: "GOAL: ship the platform round",
        decisions: Array.from({ length: 12 }, (_, index) => `Decision ${index}`),
        openItems: Array.from({ length: 5 }, (_, index) => `Open item ${index}`),
        nextStep: "NEXT: run the next step",
      },
      seq: timeline.length,
    });

    const markdown = await continuity.renderMarkdown({
      agentId: "a1",
      cwd: "/repo",
      rows: timeline,
      title: "Big agent",
    });
    expect(estimateTokens(markdown)).toBeLessThanOrEqual(LEDGER_VIEW_BUDGET_TOKENS);
    expect(markdown).toContain("GOAL: ship the platform round");
    expect(markdown).toContain("NEXT: run the next step");
    expect(markdown).toContain("Decision 11");
    expect(markdown).toContain("- [ ] Open item 4");
    expect(markdown).toContain("Step 299.");
    expect(markdown.endsWith(LEDGER_VIEW_CUT_NOTE)).toBe(true);
  });

  it("leaves a small ledger view uncut", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ledger-home-"));
    dirs.push(home);
    const continuity = new SessionContinuity(
      new SessionLedgerStore(
        async () => path.join(home, "a1.ledger.json"),
        pino({ level: "silent" }),
      ),
    );
    const markdown = await continuity.renderMarkdown({
      agentId: "a1",
      cwd: "/repo",
      rows: rows([
        { type: "user_message", text: "Fix the parser" },
        { type: "assistant_message", text: "Fixed." },
      ]),
      title: "Small agent",
    });
    expect(markdown).toContain("Fix the parser");
    expect(markdown).not.toContain(LEDGER_VIEW_CUT_NOTE);
  });

  it("persists notes, includes git diffs of edited files and stages a delta after a seq", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "ledger-repo-"));
    const home = mkdtempSync(path.join(os.tmpdir(), "ledger-home-"));
    dirs.push(repo, home);
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@t",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@t",
        },
      });
    git("init", "-q");
    writeFileSync(path.join(repo, "a.txt"), "one\n");
    git("add", ".");
    git("commit", "-qm", "init");

    const ledgerPath = path.join(home, "agent-1.ledger.json");
    const logger = pino({ level: "silent" });
    const continuity = new SessionContinuity(
      new SessionLedgerStore(async () => ledgerPath, logger),
    );
    await continuity.ensureGitBase("agent-1", repo);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    writeFileSync(path.join(repo, "b.txt"), "new file\n");
    await continuity.updateNotes({
      agentId: "agent-1",
      update: { decisions: ["Rename one to two"] },
      seq: 2,
    });

    const timeline = rows([
      { type: "user_message", text: "Change a.txt and add b.txt" },
      edit("e1", path.join(repo, "a.txt")),
      {
        type: "tool_call",
        callId: "w1",
        name: "Write",
        status: "completed",
        error: null,
        detail: { type: "write", filePath: path.join(repo, "b.txt"), content: "new file\n" },
      },
      { type: "assistant_message", text: "Done." },
    ]);
    const handoff = await continuity.stageHandoff({
      agentId: "agent-1",
      cwd: repo,
      rows: timeline,
      mode: "handoff",
      reason: "manual",
      fromProvider: "Claude",
      toProvider: "Codex",
      model: "gpt-5",
      budgetTokens: 10_000,
    });
    expect(handoff.text).toContain("-one");
    expect(handoff.text).toContain("+two");
    expect(handoff.text).toContain("+new file");
    expect(handoff.text).toContain("Rename one to two");

    // A fresh store reads the same file back.
    const reread = new SessionContinuity(new SessionLedgerStore(async () => ledgerPath, logger));
    expect((await reread.peekPendingHandoff("agent-1"))?.id).toBe(handoff.id);
    await reread.clearPendingHandoff("agent-1", handoff.id);
    expect(await reread.peekPendingHandoff("agent-1")).toBeNull();

    await reread.updateNotes({ agentId: "agent-1", update: { decisions: ["Later call"] }, seq: 6 });
    const delta = await reread.stageHandoff({
      agentId: "agent-1",
      cwd: repo,
      rows: [
        ...timeline,
        { seq: 5, item: { type: "user_message", text: "Now explain" } },
        { seq: 6, item: { type: "assistant_message", text: "Explained." } },
      ],
      sinceSeq: 4,
      mode: "delta",
      reason: "manual",
      fromProvider: "Codex",
      toProvider: "Claude",
      model: null,
      budgetTokens: 10_000,
    });
    expect(delta.text).toContain("Now explain");
    expect(delta.text).toContain("Later call");
    expect(delta.text).not.toContain("Change a.txt and add b.txt");
    expect(delta.text).not.toContain("Rename one to two");
    expect(delta.estimatedTokens).toBeLessThan(handoff.estimatedTokens);
  });
});

describe("applyRecencyWindow", () => {
  test("keeps the newest slice of each list and counts what it left out", async () => {
    const { applyRecencyWindow, HANDOFF_RECENCY } = await import("./ledger-render.js");
    const document = {
      goal: null,
      nextStep: null,
      userMessages: Array.from({ length: 60 }, (_, index) => ({ seq: 600 - index, text: `request ${60 - index} ${"x".repeat(900)}` })),
      omittedUserMessages: 0,
      decisions: Array.from({ length: 50 }, (_, index) => ({ seq: index, text: `decision ${index}` })),
      openItems: [],
      files: [],
      commands: [],
      errors: [],
      turnAnswers: [],
      recentTurns: [],
    } as unknown as Parameters<typeof applyRecencyWindow>[0];
    expect(applyRecencyWindow(document)).toBe(true);
    expect(document.userMessages).toHaveLength(HANDOFF_RECENCY.userMessages);
    expect(document.omittedUserMessages).toBe(40);
    expect(document.userMessages[0]!.text.startsWith("request 60 ")).toBe(true);
    expect(document.userMessages[0]!.text.length).toBeGreaterThan(900);
    expect(document.userMessages[10]!.text).toHaveLength(HANDOFF_RECENCY.olderUserMessageChars);
    expect(document.decisions.at(-1)!.text).toBe("decision 49");
    expect(document.decisions).toHaveLength(HANDOFF_RECENCY.decisions);
  });
});
