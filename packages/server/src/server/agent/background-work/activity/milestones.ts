import type {
  AgentBackgroundWorkActivityMilestonePayload,
  AgentBackgroundWorkActivityProgressPayload,
} from "@jagentdesk/protocol/messages";
import stripAnsi from "strip-ansi";
import { maskSecrets } from "./mask.js";

/**
 * ADR-0068 §2: progress and milestones read from a background task's output and from the
 * commands its processes run. Plain pattern matching, no model. The progress bar only shows a
 * clear `N/M` or `%`; everything else is a timestamped milestone.
 */

export type ActivityPhase = "install" | "build" | "test" | "lint";

export interface TestCounts {
  passed?: number;
  failed?: number;
  skipped?: number;
  total?: number;
  /** "packages" for `go test`'s per-package lines; tests otherwise. */
  unit?: string;
}

/** The most milestones kept per task; the first error and the latest ones win. */
export const MAX_MILESTONES = 60;
const MAX_TEXT_CHARS = 200;
/** A partial line longer than this is parsed as it is, so a stream without newlines still counts. */
const MAX_PENDING_LINE = 16 * 1024;
/** Footer lines (mocha, node --test) merge into one summary when they come this close together. */
const SUMMARY_MERGE_LINES = 12;

const UNIT_WORDS =
  "tests?|specs?|steps?|files?|items?|suites?|modules?|packages?|chunks?|crates?|tasks?|cases?|assets?|entries";
const N_OF_M_AFTER_UNIT = new RegExp(
  `\\b(${UNIT_WORDS})\\b[^\\d\\n]{0,12}?(\\d+)\\s*/\\s*(\\d+)\\b`,
  "i",
);
const N_OF_M_BEFORE_UNIT = new RegExp(`\\b(\\d+)\\s*/\\s*(\\d+)\\s+(${UNIT_WORDS})\\b`, "i");
const STEP_N_OF_M = /\b(step|test|file|item|task|stage|phase)\s+(\d+)\s+of\s+(\d+)\b/i;
/** `[3/12] Linking`, cargo's `Building [=====>  ] 45/120: serde`. */
const BRACKET_N_OF_M = /^\s*\[\s*(\d+)\s*\/\s*(\d+)\s*\]|\]\s+(\d+)\s*\/\s*(\d+)\s*:/;
/** pytest's `[ 45%]` at the end of a line. */
const PYTEST_PERCENT = /\[\s*(\d{1,3})%\]\s*$/;
/** webpack's `45% building 12/30 entries`, `Progress: 62%`, `Downloading 30%`. */
const LEADING_PERCENT = /^\s*(?:<[a-z]>\s*\[[\w.]+\]\s*)?(\d{1,3}(?:\.\d+)?)%\s+[a-z]/i;
const WORD_PERCENT =
  /\b(?:progress|downloading|uploading|building|compiling|bundling|processing|completed?|done)\b[:\s]*(\d{1,3}(?:\.\d+)?)\s*%|(\d{1,3}(?:\.\d+)?)\s*%\s*(?:complete|completed|done)\b/i;

/** The progress a line shows, if it shows one clearly. */
export function parseProgress(line: string): AgentBackgroundWorkActivityProgressPayload | null {
  // Tables (coverage reports) are full of percentages that are not progress.
  if (line.includes("|")) return null;
  // A line that leads with a percentage (webpack) gives the overall progress; the counts after
  // it are per stage.
  const leading = LEADING_PERCENT.exec(line);
  if (leading && Number(leading[1]) <= 100) return { percent: Number(leading[1]) };
  const step = STEP_N_OF_M.exec(line);
  if (step) return fraction(Number(step[2]), Number(step[3]), unitOf(step[1]));
  const after = N_OF_M_AFTER_UNIT.exec(line);
  if (after) return fraction(Number(after[2]), Number(after[3]), unitOf(after[1]));
  const before = N_OF_M_BEFORE_UNIT.exec(line);
  if (before) return fraction(Number(before[1]), Number(before[2]), unitOf(before[3]));
  const bracket = BRACKET_N_OF_M.exec(line);
  if (bracket) {
    const current = Number(bracket[1] ?? bracket[3]);
    const total = Number(bracket[2] ?? bracket[4]);
    return fraction(current, total, "steps");
  }
  const percent =
    PYTEST_PERCENT.exec(line)?.[1] ??
    (() => {
      const match = WORD_PERCENT.exec(line);
      return match ? (match[1] ?? match[2]) : undefined;
    })();
  if (percent !== undefined) {
    const value = Number(percent);
    if (value >= 0 && value <= 100) return { percent: value };
  }
  return null;
}

function fraction(
  current: number,
  total: number,
  unit: string,
): AgentBackgroundWorkActivityProgressPayload | null {
  if (!(total > 0) || current < 0 || current > total || total > 1_000_000) return null;
  return { current, total, unit };
}

function unitOf(word: string): string {
  const lower = word.toLowerCase();
  if (lower === "entries") return "items";
  if (lower === "case" || lower === "cases" || lower.startsWith("spec")) return "tests";
  if (lower === "stage" || lower === "phase") return "steps";
  return lower.endsWith("s") ? lower : `${lower}s`;
}

const COUNT_WORDS: Record<string, keyof TestCounts> = {
  passed: "passed",
  passing: "passed",
  pass: "passed",
  ok: "passed",
  failed: "failed",
  failing: "failed",
  fail: "failed",
  failures: "failed",
  errors: "failed",
  error: "failed",
  skipped: "skipped",
  pending: "skipped",
  todo: "skipped",
  ignored: "skipped",
  xfailed: "skipped",
  deselected: "skipped",
  total: "total",
  tests: "total",
};

/**
 * A test summary line: jest/vitest/pytest/cargo/go/mocha/node --test and plain
 * "Tests: x passed, y failed". `partial` marks footer lines that only carry one count.
 */
export function parseTestSummary(line: string): { counts: TestCounts; partial: boolean } | null {
  const text = stripPrefix(line);
  // jest: "Tests:       2 failed, 45 passed, 47 total"; plain "Tests: 4 passed, 0 failed".
  const jest = /^Tests:\s+(.+)$/i.exec(text);
  if (jest) return whole(countPairs(jest[1]));
  // vitest: "Tests  45 passed | 2 failed (47)"; skip "Test Files  2 passed (2)".
  const vitest = /^Tests\s{2,}(.+?)(?:\s+\((\d+)\))?$/.exec(text);
  if (vitest) {
    const counts = countPairs(vitest[1]);
    if (counts && vitest[2]) counts.total = Number(vitest[2]);
    return whole(counts);
  }
  // cargo: "test result: ok. 45 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out".
  const cargo = /^test result: (?:ok|FAILED)\.\s+(.+)$/.exec(text);
  if (cargo) return whole(countPairs(cargo[1]));
  // pytest: "==== 45 passed, 2 failed, 1 skipped in 1.23s ====".
  const pytest = /^=+\s+(.+?)\s+in\s+[\d.]+s(?:\s+\([^)]*\))?\s+=+$/.exec(text);
  if (pytest) return whole(countPairs(pytest[1]));
  // go: "ok  \texample.com/pkg\t0.123s", "FAIL\texample.com/pkg\t0.1s".
  const go = /^(ok|FAIL)\s+\S+\s+(?:\(cached\)|[\d.]+s)/.exec(text);
  if (go) {
    return {
      counts: go[1] === "ok" ? { passed: 1, unit: "packages" } : { failed: 1, unit: "packages" },
      partial: true,
    };
  }
  // mocha: "45 passing (2s)", "2 failing", "1 pending".
  const mocha = /^(\d+)\s+(passing|failing|pending)(?:\s+\([^)]*\))?$/.exec(text);
  if (mocha) return { counts: { [COUNT_WORDS[mocha[2]]]: Number(mocha[1]) }, partial: true };
  // node --test: "# pass 4", "ℹ fail 0", "# tests 4".
  const tap = /^(?:#|ℹ)\s+(tests|pass|fail|skipped|todo)\s+(\d+)$/.exec(text);
  if (tap) return { counts: { [COUNT_WORDS[tap[1]]]: Number(tap[2]) }, partial: true };
  return null;
}

function whole(counts: TestCounts | null): { counts: TestCounts; partial: boolean } | null {
  return counts ? { counts, partial: false } : null;
}

/** "45 passed, 2 failed, 47 total" → counts; null without a single known count. */
function countPairs(text: string): TestCounts | null {
  const counts: TestCounts = {};
  let found = false;
  for (const match of text.matchAll(/(\d+)\s+([a-z]+)/gi)) {
    const key = COUNT_WORDS[match[2].toLowerCase()];
    if (!key || key === "unit") continue;
    counts[key] = (counts[key] ?? 0) + Number(match[1]);
    found = true;
  }
  return found ? counts : null;
}

/** Spinners, check marks and timestamps some runners put first. */
function stripPrefix(line: string): string {
  return line.replace(/^\s*(?:[✓✔✗✖×❯›>]\s*)?/, "").trimEnd();
}

/**
 * A line that says a build or an install finished: webpack's "compiled successfully", vite's
 * "✓ built in 1.2s", npm's "added 120 packages".
 */
export function parseResultLine(
  line: string,
): Omit<AgentBackgroundWorkActivityMilestonePayload, "at"> | null {
  const text = line.trim();
  if (/^webpack\b.*\bcompiled\b.*\bsuccessfully\b/i.test(text))
    return { kind: "build", status: "ok" };
  if (/^webpack\b.*\bcompiled with \d+ errors?\b/i.test(text)) {
    return { kind: "build", status: "failed" };
  }
  if (/^(?:✓\s*)?built in [\d.]+\s*m?s\b/.test(text)) return { kind: "build", status: "ok" };
  if (/^(?:Compiled|Built) successfully\b/i.test(text)) return { kind: "build", status: "ok" };
  if (/^Failed to compile\b/i.test(text)) return { kind: "build", status: "failed" };
  const npm = /^(?:added|changed) (\d+) packages?\b.*\bin [\d.]+m?s$/.exec(text);
  if (npm) return { kind: "install", total: Number(npm[1]) };
  if (/^up to date\b.*\bin [\d.]+m?s$/.exec(text)) return { kind: "install", total: 0 };
  return null;
}

const ERROR_PATTERNS = [
  /^\s*(?:Uncaught\s+)?(?:[A-Z][A-Za-z]*)?Error(?:\s*\[[^\]]+\])?:\s+\S/,
  /^\s*FAIL\s+\S/,
  /^npm ERR!/,
  /^npm error\b/,
  /^(?:yarn|pnpm) ERR/i,
  /^error(?:\[E\d+\])?:\s+\S/,
  /^ERROR in\b/,
  /^\s*--- FAIL:/,
  /^E\s{2,}\S/,
  /\berror TS\d+:/,
  /^Traceback \(most recent call last\):/,
  /^\s*panic:/,
  /^fatal:\s/,
];

export function isErrorLine(line: string): boolean {
  return ERROR_PATTERNS.some((pattern) => pattern.test(line));
}

const PHASES: ReadonlyArray<[ActivityPhase, RegExp]> = [
  [
    "test",
    /\b(?:(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+(?:test|t)\b|vitest\b|jest\b|pytest\b|mocha\b|cargo\s+(?:test|nextest)\b|go\s+test\b|node\s+--test\b|playwright\s+test\b|rspec\b|phpunit\b|ctest\b)/,
  ],
  [
    "install",
    /\b(?:(?:npm|pnpm|bun)\s+(?:install|i|ci|add)\b|yarn(?:\s+(?:install|add)\b|\s*$)|pip3?\s+install\b|poetry\s+install\b|uv\s+(?:sync|pip\s+install)\b|bundle\s+install\b|cargo\s+fetch\b|go\s+mod\s+download\b|pod\s+install\b|composer\s+install\b)/,
  ],
  [
    "lint",
    /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?lint\b|eslint\b|oxlint\b|biome\s+(?:check|lint)\b|ruff\b|flake8\b|cargo\s+clippy\b|golangci-lint\b|rubocop\b)/,
  ],
  [
    "build",
    /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|tsc\b|tsgo\b|webpack\b|vite\s+build\b|next\s+build\b|rollup\b|esbuild\b|cargo\s+build\b|go\s+build\b|make\b|gradle\w*\b|mvn\b|xcodebuild\b|swift\s+build\b|expo\s+export\b)/,
  ],
];

/** The phase a running command is in: install, build, test or lint. */
export function phaseOfCommand(command: string): ActivityPhase | null {
  for (const [phase, pattern] of PHASES) {
    if (pattern.test(command)) return phase;
  }
  return null;
}

/** Folds output and the tree's commands into progress and milestones. */
export class MilestoneTracker {
  private readonly items: AgentBackgroundWorkActivityMilestonePayload[] = [];
  private readonly partialLines = new Map<string, string>();
  private readonly seenPhases = new Set<ActivityPhase>();
  private progressValue: AgentBackgroundWorkActivityProgressPayload | null = null;
  private hasError = false;
  private summary: { milestone: AgentBackgroundWorkActivityMilestonePayload; line: number } | null =
    null;
  private lineNumber = 0;
  private version = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Bumps on every change, so the sampler sends only when something moved. */
  get revision(): number {
    return this.version;
  }

  get progress(): AgentBackgroundWorkActivityProgressPayload | null {
    return this.progressValue;
  }

  get milestones(): AgentBackgroundWorkActivityMilestonePayload[] {
    return this.items;
  }

  /** Output text from one source; lines may arrive split across chunks. */
  pushOutput(sourceId: string, text: string, reset = false): void {
    let pending = reset ? "" : (this.partialLines.get(sourceId) ?? "");
    pending += text;
    // `\r` redraws a line in place; each redraw is a line of its own here.
    const lines = pending.split(/\r\n|\n|\r/);
    pending = lines.pop() ?? "";
    if (pending.length > MAX_PENDING_LINE) {
      lines.push(pending);
      pending = "";
    }
    this.partialLines.set(sourceId, pending);
    for (const line of lines) this.readLine(stripAnsi(line));
  }

  /** The commands running now; the first command seen in each phase becomes a milestone. */
  observeCommands(commands: readonly string[]): void {
    for (const command of commands) {
      const phase = phaseOfCommand(command);
      if (!phase || this.seenPhases.has(phase)) continue;
      this.seenPhases.add(phase);
      this.add({ kind: "phase", phase });
    }
  }

  /** The task ended. */
  finish(input: { status: string; exitCode: number | null }): void {
    for (const [sourceId, pending] of this.partialLines) {
      if (pending) this.readLine(stripAnsi(pending));
      this.partialLines.set(sourceId, "");
    }
    if (this.items.some((item) => item.kind === "end")) return;
    this.add({ kind: "end", status: input.status, exitCode: input.exitCode });
  }

  private readLine(raw: string): void {
    this.lineNumber++;
    const line = raw.trimEnd();
    if (!line.trim()) return;
    const progress = parseProgress(line);
    if (progress && !sameProgress(progress, this.progressValue)) {
      this.progressValue = progress;
      this.version++;
    }
    const summary = parseTestSummary(line);
    if (summary) this.addSummary(summary);
    const result = summary ? null : parseResultLine(line);
    if (result) this.add(result);
    if (!this.hasError && !summary && isErrorLine(line)) {
      this.hasError = true;
      this.add({ kind: "error", text: clip(maskSecrets(line.trim())) });
    }
  }

  private addSummary(summary: { counts: TestCounts; partial: boolean }): void {
    const recent = this.summary && this.lineNumber - this.summary.line <= SUMMARY_MERGE_LINES;
    if (summary.partial && recent && this.summary) {
      const target = this.summary.milestone;
      for (const [key, value] of Object.entries(summary.counts)) {
        if (key === "unit") {
          target.unit = value as string;
          continue;
        }
        const field = key as "passed" | "failed" | "skipped" | "total";
        target[field] =
          summary.counts.unit === "packages"
            ? (target[field] ?? 0) + (value as number)
            : (value as number);
      }
      target.at = new Date(this.now()).toISOString();
      this.summary.line = this.lineNumber;
      this.version++;
      return;
    }
    const milestone = this.add({ kind: "tests", ...summary.counts });
    this.summary = { milestone, line: this.lineNumber };
  }

  private add(
    fields: Omit<AgentBackgroundWorkActivityMilestonePayload, "at">,
  ): AgentBackgroundWorkActivityMilestonePayload {
    const milestone = { at: new Date(this.now()).toISOString(), ...fields };
    this.items.push(milestone);
    if (this.items.length > MAX_MILESTONES) {
      // Keep the first error; drop the oldest of the rest.
      const index = this.items.findIndex((item) => item.kind !== "error");
      this.items.splice(index >= 0 ? index : 0, 1);
    }
    this.version++;
    return milestone;
  }
}

function sameProgress(
  a: AgentBackgroundWorkActivityProgressPayload,
  b: AgentBackgroundWorkActivityProgressPayload | null,
): boolean {
  return (
    b !== null &&
    a.current === b.current &&
    a.total === b.total &&
    a.percent === b.percent &&
    a.unit === b.unit
  );
}

function clip(text: string): string {
  return text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS - 1)}…` : text;
}
