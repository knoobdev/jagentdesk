import { randomUUID } from "node:crypto";
import {
  collectTimelineLedgerFacts,
  type LedgerTimelineRow,
  type TimelineLedgerFacts,
} from "./ledger-builder.js";
import type { LedgerFactsResult } from "./ledger-facts-cache.js";
import { readLedgerFileDiffs, readLedgerGitBase } from "./ledger-git.js";
import { mergeSessionLedgerUpdate, type LedgerMergeResult } from "./ledger-merge.js";
import {
  buildLedgerDocument,
  estimateTokens,
  fitHandoff,
  renderHandoffText,
  renderLedgerMarkdown,
  type LedgerDocument,
  applyRecencyWindow,
} from "./ledger-render.js";
import {
  MAX_STORED_HANDOFFS,
  type HandoffMode,
  type HandoffReason,
  type LedgerHandoffRecord,
  type SessionLedgerUpdateInput,
  type StoredSessionLedger,
} from "./ledger-schema.js";
import type { SessionLedgerStore } from "./ledger-store.js";

export const SESSION_LEDGER_INSTRUCTION = [
  "JAgentDesk keeps a session ledger for you so another model can pick this work up without losing context.",
  "Call the update_session_ledger tool during normal work, in the same turn, whenever the user gives you a " +
    "new task (set goal to it in one line, replacing the old goal), you make a decision worth remembering " +
    "(with a one-line reason), open or finish a piece of work, or change what you would do next. Keep entries short. Do not call it for trivial turns. Files, commands, errors and the user's " +
    "messages are recorded automatically; do not repeat them.",
  "Before you create a child agent on a provider other than your own, call list_child_providers and " +
    "pick the entry marked suggested unless the task needs a specific model.",
].join(" ");

/** Size of the ledger view (about 64 KB of Markdown): small enough for a phone on the relay. */
export const LEDGER_VIEW_BUDGET_TOKENS = 16_000;
export const LEDGER_VIEW_CUT_NOTE =
  "_Shortened for display: the oldest command output, answers, diffs and messages are left out. " +
  "Handoffs are fitted to the next model separately._";
/**
 * Newest entries of each list an over-budget view keeps before fitting. Fitting the whole
 * document of a 15k-row agent renders megabytes a few dozen times (seconds of blocked event loop
 * per read); the view only needs the recent end.
 */
const LEDGER_VIEW_LIST_LIMITS = { userMessages: 20, commands: 50, errors: 50, turnAnswers: 10 };

/** Keeps the newest entries of the long lists; user messages are newest first. */
function trimLedgerViewLists(document: LedgerDocument): void {
  const { userMessages, commands, errors, turnAnswers } = LEDGER_VIEW_LIST_LIMITS;
  document.omittedUserMessages += Math.max(0, document.userMessages.length - userMessages);
  document.userMessages = document.userMessages.slice(0, userMessages);
  document.commands = document.commands.slice(-commands);
  document.errors = document.errors.slice(-errors);
  document.turnAnswers = document.turnAnswers.slice(-turnAnswers);
}

/** Renders the view's document, cut to {@link LEDGER_VIEW_BUDGET_TOKENS} when over it. */
function renderLedgerView(input: {
  document: LedgerDocument;
  agentId: string;
  title: string | null;
}): string {
  const { document } = input;
  const render = (current: LedgerDocument) =>
    renderLedgerMarkdown({ document: current, agentTitle: input.title, agentId: input.agentId });
  const full = render(document);
  if (estimateTokens(full) <= LEDGER_VIEW_BUDGET_TOKENS) return full;
  trimLedgerViewLists(document);
  const fitted = fitHandoff({
    document,
    budgetTokens: LEDGER_VIEW_BUDGET_TOKENS - estimateTokens(LEDGER_VIEW_CUT_NOTE),
    render,
  });
  return `${fitted.text}\n\n${LEDGER_VIEW_CUT_NOTE}`;
}

export interface LedgerDocumentInput {
  agentId: string;
  cwd: string;
  rows: readonly LedgerTimelineRow[];
  sinceSeq?: number;
  recentTurns?: number;
}

/**
 * The ledger view of one agent: its timeline as rows, or as facts the caller keeps up to date
 * (`LedgerFactsCache`). Facts come with a version, which lets an unchanged view be reused.
 */
export type LedgerViewInput = {
  agentId: string;
  cwd: string;
  title: string | null;
} & ({ rows: readonly LedgerTimelineRow[] } | { facts: LedgerFactsResult });

/** Agents whose last rendered view is kept. */
const MAX_CACHED_VIEWS = 8;

interface CachedView {
  factsVersion: string;
  cwd: string;
  title: string | null;
  notes: StoredSessionLedger;
  diffs: ReadonlyMap<string, string> | undefined;
  markdown: string;
}

function sameDiffs(
  left: ReadonlyMap<string, string> | undefined,
  right: ReadonlyMap<string, string> | undefined,
): boolean {
  if (!left || !right) return left === right;
  if (left.size !== right.size) return false;
  for (const [file, diff] of left) if (right.get(file) !== diff) return false;
  return true;
}

export interface StageHandoffInput extends LedgerDocumentInput {
  mode: HandoffMode;
  reason: HandoffReason;
  fromProvider: string;
  toProvider: string;
  model: string | null;
  budgetTokens: number;
}

/** Ledger reads, anchored note merges and handoff staging for one daemon. No model is ever called. */
export class SessionContinuity {
  private readonly views = new Map<string, CachedView>();

  constructor(readonly store: SessionLedgerStore) {}

  read(agentId: string): Promise<StoredSessionLedger> {
    return this.store.read(agentId);
  }

  /** Records the git HEAD the first time the ledger sees an agent; edited-file diffs use it. */
  async ensureGitBase(agentId: string, cwd: string): Promise<void> {
    const ledger = await this.store.read(agentId);
    // `null` means the cwd was checked and is not a git checkout.
    if (ledger.git !== undefined) return;
    const base = await readLedgerGitBase(cwd);
    await this.store.update(agentId, (current) =>
      current.git !== undefined ? current : { ...current, git: base },
    );
  }

  async updateNotes(input: {
    agentId: string;
    update: SessionLedgerUpdateInput;
    seq: number;
  }): Promise<LedgerMergeResult> {
    let result: LedgerMergeResult | null = null;
    await this.store.update(input.agentId, (ledger) => {
      result = mergeSessionLedgerUpdate(ledger, input.update, {
        seq: input.seq,
        at: new Date().toISOString(),
        createId: () => randomUUID().slice(0, 8),
      });
      return result.ledger;
    });
    if (!result) throw new Error(`Session ledger update for ${input.agentId} did not run`);
    return result;
  }

  async buildDocument(input: LedgerDocumentInput): Promise<LedgerDocument> {
    const ledger = await this.store.read(input.agentId);
    const facts = collectTimelineLedgerFacts({
      rows: input.rows,
      cwd: input.cwd,
      sinceSeq: input.sinceSeq,
    });
    return buildLedgerDocument({
      facts,
      notes: ledger,
      diffs: await this.readDiffs({ ledger, facts, cwd: input.cwd }),
      sinceSeq: input.sinceSeq,
      recentTurns: input.recentTurns,
    });
  }

  /** Current diffs of the files the facts show edited, when the ledger knows its git base. */
  private async readDiffs(input: {
    ledger: StoredSessionLedger;
    facts: TimelineLedgerFacts;
    cwd: string;
  }): Promise<Map<string, string> | undefined> {
    const changed = input.facts.files
      .filter((file) => file.operations.some((operation) => operation !== "read"))
      .map((file) => file.path);
    return input.ledger.git && changed.length > 0
      ? await readLedgerFileDiffs({ cwd: input.cwd, base: input.ledger.git, paths: changed })
      : undefined;
  }

  /**
   * The ledger view the app's Ledger tab shows. Over {@link LEDGER_VIEW_BUDGET_TOKENS}, it keeps the
   * newest entries of each list and is then cut like a handoff.
   * Uncut, a long autonomous agent (15k timeline rows) rendered 4–5 MB of Markdown: phones on the
   * relay sat on "Loading…" and froze rendering it, once per agent update. With versioned facts, a
   * view whose facts, notes, title and diffs are all unchanged is returned as rendered last time.
   */
  async renderMarkdown(input: LedgerViewInput): Promise<string> {
    const notes = await this.store.read(input.agentId);
    const facts =
      "rows" in input
        ? collectTimelineLedgerFacts({ rows: input.rows, cwd: input.cwd })
        : input.facts.facts;
    const diffs = await this.readDiffs({ ledger: notes, facts, cwd: input.cwd });
    const factsVersion = "facts" in input ? input.facts.version : null;
    const cached = factsVersion === null ? undefined : this.views.get(input.agentId);
    if (
      cached &&
      cached.factsVersion === factsVersion &&
      cached.cwd === input.cwd &&
      cached.title === input.title &&
      cached.notes === notes &&
      sameDiffs(cached.diffs, diffs)
    ) {
      return cached.markdown;
    }
    const document = buildLedgerDocument({ facts, notes, diffs, recentTurns: 0 });
    const markdown = renderLedgerView({ document, agentId: input.agentId, title: input.title });
    if (factsVersion !== null) {
      this.views.delete(input.agentId);
      this.views.set(input.agentId, {
        factsVersion,
        cwd: input.cwd,
        title: input.title,
        notes,
        diffs,
        markdown,
      });
      while (this.views.size > MAX_CACHED_VIEWS) {
        this.views.delete(this.views.keys().next().value!);
      }
    }
    return markdown;
  }

  forgetView(agentId: string): void {
    this.views.delete(agentId);
  }

  /**
   * Builds the handoff (full ledger plus the last turns) or the delta (what changed after
   * `sinceSeq`), fits it to the budget and stages it for the next turn.
   */
  async stageHandoff(input: StageHandoffInput): Promise<LedgerHandoffRecord> {
    const document = await this.buildDocument({
      ...input,
      recentTurns: input.mode === "delta" ? Number.POSITIVE_INFINITY : input.recentTurns,
    });
    if (input.mode !== "delta") applyRecencyWindow(document);
    const fitted = fitHandoff({
      document,
      budgetTokens: input.budgetTokens,
      render: (current) =>
        renderHandoffText({
          document: current,
          mode: input.mode,
          agentId: input.agentId,
          fromProvider: input.fromProvider,
          toProvider: input.toProvider,
        }),
    });
    const seq = input.rows.reduce((latest, row) => Math.max(latest, row.seq), 0);
    const record: LedgerHandoffRecord = {
      id: randomUUID(),
      at: new Date().toISOString(),
      seq,
      fromProvider: input.fromProvider,
      toProvider: input.toProvider,
      model: input.model,
      mode: input.mode,
      reason: input.reason,
      text: fitted.text,
      estimatedTokens: fitted.estimatedTokens,
      budgetTokens: fitted.budgetTokens,
    };
    await this.store.update(input.agentId, (ledger) => ({
      ...ledger,
      handoffs: [...ledger.handoffs, record].slice(-MAX_STORED_HANDOFFS),
      pendingHandoff: { id: record.id, text: record.text },
    }));
    return record;
  }

  /**
   * Spec 40 §5: a child on another provider gets its parent's ledger cut down to the parent's goal,
   * the user's messages (newest first) and the files touched, instead of the parent's transcript.
   */
  async renderChildHandoff(input: {
    parentId: string;
    cwd: string;
    rows: readonly LedgerTimelineRow[];
    fromProvider: string;
    toProvider: string;
    budgetTokens: number;
  }): Promise<string> {
    const facts = collectTimelineLedgerFacts({ rows: input.rows, cwd: input.cwd });
    const parent = await this.store.read(input.parentId);
    const document = buildLedgerDocument({
      facts: { ...facts, commands: [], errors: [], turns: [] },
      notes: { goal: parent.goal ?? null, decisions: [], openItems: [], nextStep: null },
      recentTurns: 0,
    });
    applyRecencyWindow(document);
    return fitHandoff({
      document,
      budgetTokens: input.budgetTokens,
      render: (current) =>
        renderHandoffText({
          document: current,
          mode: "child",
          agentId: input.parentId,
          fromProvider: input.fromProvider,
          toProvider: input.toProvider,
        }),
    }).text;
  }

  /** Renders a handoff without staging it. */
  async renderHandoff(input: StageHandoffInput): Promise<string> {
    const document = await this.buildDocument(input);
    if (input.mode !== "delta") applyRecencyWindow(document);
    return fitHandoff({
      document,
      budgetTokens: input.budgetTokens,
      render: (current) =>
        renderHandoffText({
          document: current,
          mode: input.mode,
          agentId: input.agentId,
          fromProvider: input.fromProvider,
          toProvider: input.toProvider,
        }),
    }).text;
  }

  async peekPendingHandoff(agentId: string): Promise<{ id: string; text: string } | null> {
    return (await this.store.read(agentId)).pendingHandoff;
  }

  async clearPendingHandoff(agentId: string, id: string): Promise<void> {
    await this.store.update(agentId, (ledger) =>
      ledger.pendingHandoff?.id === id ? { ...ledger, pendingHandoff: null } : ledger,
    );
  }

  async discardPendingHandoff(agentId: string): Promise<void> {
    await this.store.update(agentId, (ledger) =>
      ledger.pendingHandoff ? { ...ledger, pendingHandoff: null } : ledger,
    );
  }
}
