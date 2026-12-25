import {
  LedgerFactCollector,
  type LedgerTimelineRow,
  type TimelineLedgerFacts,
} from "./ledger-builder.js";

/** What the cache reads of an agent's timeline; the agent manager backs it with the timeline store. */
export interface LedgerFactsSource {
  /** Identity and position of the history: a new epoch or retirement means it was rewritten. */
  head(agentId: string): LedgerFactsHead;
  /**
   * The smallest `seqStart` of an active row a write after `seq` added or changed; null when none.
   * Writes that leave a row's item and time as they are (provider message ids, turn metrics) may
   * go unreported: they change no fact.
   */
  firstRowTouchedAfter(agentId: string, seq: number): number | null;
  /** Up to `limit` active rows anchored at or after `fromSeqStart`, oldest first. */
  readRows(
    agentId: string,
    fromSeqStart: number,
    limit: number | null,
  ): readonly LedgerTimelineRowWithStart[];
}

export interface LedgerFactsHead {
  epoch: string;
  seq: number;
  retirementCount: number;
}

export interface LedgerTimelineRowWithStart extends LedgerTimelineRow {
  seqStart: number;
}

/**
 * Rows a later write can change and still be refolded from where they sit. A write touching an
 * older row (a provider re-emitting a tool call from long ago) rebuilds the whole fold instead.
 */
const UNDOABLE_ROWS = 2048;
/** Rows read and folded at a time while a fold may yield. */
const PAGE_ROWS = 100;
/**
 * Work between two yields to the event loop. Pages are counted in time, not rows: on a loaded
 * machine 400 rows took over 100 ms, past the 100 ms a request may hold the daemon (spec 47 B12).
 */
const SLICE_MS = 8;
/** Catch-up rounds that yield between pages; the last round then runs without yielding. */
const YIELDING_ROUNDS = 3;
/** Agents whose fold is kept. The fold holds the facts, not the rows: about 3 MB per 20,000 rows. */
const MAX_AGENTS = 8;
/**
 * A fold nobody read for this long is let go, so the daemon holds the facts only while a Ledger
 * tab follows the agent (every 5 s) and not for every agent that was ever opened.
 */
const IDLE_MS = 60_000;

interface Fold {
  epoch: string;
  retirementCount: number;
  cwd: string;
  /** Timeline head the fold has seen every write up to. */
  seq: number;
  collector: LedgerFactCollector;
  /** `seqStart` of each undoable row, oldest first; matches the collector's undoable rows. */
  undoableStarts: number[];
  facts: TimelineLedgerFacts;
  version: number;
}

export interface LedgerFactsResult {
  facts: TimelineLedgerFacts;
  /** Changes whenever the facts do. */
  version: string;
}

function emptyFold(head: LedgerFactsHead, cwd: string, version: number): Fold {
  const collector = new LedgerFactCollector(cwd);
  collector.trackUndo = true;
  return {
    epoch: head.epoch,
    retirementCount: head.retirementCount,
    cwd,
    seq: 0,
    collector,
    undoableStarts: [],
    facts: collector.facts(),
    version,
  };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * The timeline facts of the session ledger (`collectTimelineLedgerFacts` over every row), kept per
 * agent and brought up to date by refolding only the rows written or changed since the last read
 * (spec 47 B12). An unchanged agent costs one head read; a new row costs reading and folding that
 * row. A new epoch (history replaced), a rewind or a restart folds the whole history again, a page
 * at a time so other requests run in between; the result always equals a fold of every row as
 * the history stands when it is returned.
 */
export class LedgerFactsCache {
  private readonly folds = new Map<string, Fold>();
  private readonly reads = new Map<string, Promise<unknown>>();
  private readonly idleTimers = new Map<string, NodeJS.Timeout>();
  private nextVersion = 1;
  private readonly undoableRows: number;
  private readonly pageRows: number;
  private readonly idleMs: number;

  constructor(
    private readonly source: LedgerFactsSource,
    options: { undoableRows?: number; pageRows?: number; idleMs?: number } = {},
  ) {
    this.undoableRows = options.undoableRows ?? UNDOABLE_ROWS;
    this.pageRows = options.pageRows ?? PAGE_ROWS;
    this.idleMs = options.idleMs ?? IDLE_MS;
  }

  /**
   * Reads of one agent run one at a time: they share its fold. The caller gets the very promise
   * that is chained on: returning `next` while keeping `next.finally(...)` would leave a second
   * promise that rejects with nobody handling it, and an unhandled rejection stops the daemon.
   */
  read(agentId: string, cwd: string): Promise<LedgerFactsResult> {
    const previous = this.reads.get(agentId) ?? Promise.resolve();
    const tracked: Promise<LedgerFactsResult> = previous
      .catch(() => undefined)
      .then(() => this.readNow(agentId, cwd))
      .catch((error: unknown) => {
        // Most often the agent was deleted; nothing is left to keep a fold for.
        this.folds.delete(agentId);
        throw error;
      })
      .finally(() => {
        if (this.reads.get(agentId) === tracked) this.reads.delete(agentId);
      });
    this.reads.set(agentId, tracked);
    return tracked;
  }

  forget(agentId: string): void {
    this.folds.delete(agentId);
    clearTimeout(this.idleTimers.get(agentId));
    this.idleTimers.delete(agentId);
  }

  /** (Re)starts the agent's idle timer; a read in flight when it fires keeps the fold. */
  private keepWhileRead(agentId: string): void {
    clearTimeout(this.idleTimers.get(agentId));
    const timer = setTimeout(() => {
      this.idleTimers.delete(agentId);
      if (!this.reads.has(agentId)) this.folds.delete(agentId);
    }, this.idleMs);
    timer.unref();
    this.idleTimers.set(agentId, timer);
  }

  private async readNow(agentId: string, cwd: string): Promise<LedgerFactsResult> {
    let fold = this.folds.get(agentId);
    for (let round = 0; ; round += 1) {
      const yielding = round < YIELDING_ROUNDS;
      const head = this.source.head(agentId);
      if (
        !fold ||
        fold.epoch !== head.epoch ||
        fold.retirementCount !== head.retirementCount ||
        fold.cwd !== cwd ||
        head.seq < fold.seq
      ) {
        fold = emptyFold(head, cwd, this.takeVersion());
      }
      if (head.seq === fold.seq) break;
      const reached = await this.catchUp({ agentId, fold, head, yielding });
      if (!reached) fold = undefined;
      // Without yields nothing was written meanwhile: the fold is at the head.
      else if (!yielding) break;
    }
    this.folds.delete(agentId);
    this.folds.set(agentId, fold);
    this.keepWhileRead(agentId);
    while (this.folds.size > MAX_AGENTS) this.forget(this.folds.keys().next().value!);
    return { facts: fold.facts, version: `${fold.epoch}:${fold.version}` };
  }

  private takeVersion(): number {
    const version = this.nextVersion;
    this.nextVersion += 1;
    return version;
  }

  /**
   * Refolds the rows written or changed after `fold.seq`, up to `head`. Writes that land while it
   * yields have later seqs and are caught by the next round. False when a changed row sits before
   * the undo window: only a fold from scratch can take it in.
   */
  private async catchUp(input: {
    agentId: string;
    fold: Fold;
    head: LedgerFactsHead;
    yielding: boolean;
  }): Promise<boolean> {
    const { agentId, fold, head } = input;
    const touched = this.source.firstRowTouchedAfter(agentId, fold.seq);
    if (touched === null) {
      // Only writes that change no fact happened.
      fold.seq = head.seq;
      return true;
    }
    // New rows start after every folded row. With every row in the window, nothing is older than
    // its first row.
    const firstUndoable = fold.undoableStarts[0];
    if (firstUndoable !== undefined && touched < firstUndoable) return false;
    const keep = lowerBound(fold.undoableStarts, touched);
    fold.collector.rewind(fold.undoableStarts.length - keep);
    fold.undoableStarts.length = keep;
    let from = touched;
    let sliceStarted = performance.now();
    for (;;) {
      const rows = this.source.readRows(agentId, from, input.yielding ? this.pageRows : null);
      for (const row of rows) {
        fold.collector.add(row.seq, row.item, row.timestamp);
        fold.undoableStarts.push(row.seqStart);
      }
      this.trimUndo(fold);
      const last = rows.at(-1);
      if (!input.yielding || !last || rows.length < this.pageRows) break;
      from = last.seqStart + 1;
      if (performance.now() - sliceStarted >= SLICE_MS) {
        await yieldToEventLoop();
        sliceStarted = performance.now();
      }
    }
    fold.seq = head.seq;
    fold.facts = fold.collector.facts();
    fold.version = this.takeVersion();
    return true;
  }

  private trimUndo(fold: Fold): void {
    const drop = fold.undoableStarts.length - this.undoableRows;
    if (drop <= 0) return;
    fold.collector.keepUndoableRows(this.undoableRows);
    fold.undoableStarts.splice(0, drop);
  }
}

/** First index whose value is at or after `value`. */
function lowerBound(values: readonly number[], value: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
