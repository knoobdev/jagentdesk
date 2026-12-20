import {
  truncateTurnAnswer,
  type LedgerCommand,
  type LedgerError,
  type LedgerFile,
  type LedgerTurn,
  type LedgerUserMessage,
  type TimelineLedgerFacts,
} from "./ledger-builder.js";
import type { LedgerNote, LedgerOpenItem, StoredSessionLedger } from "./ledger-schema.js";

/** Share of the target model's context window a handoff may take. */
export const HANDOFF_WINDOW_SHARE = 0.6;
/** Used when the target model does not report its context window. */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000;
export const RECENT_TURNS_VERBATIM = 3;

/** Conservative token estimate: about four characters per token for English and code. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function handoffBudgetTokens(contextWindowTokens: number | null | undefined): number {
  const window =
    typeof contextWindowTokens === "number" && contextWindowTokens > 0
      ? contextWindowTokens
      : DEFAULT_CONTEXT_WINDOW_TOKENS;
  return Math.floor(window * HANDOFF_WINDOW_SHARE);
}

export interface LedgerFileWithDiff extends LedgerFile {
  diff?: string | null;
}

/** Everything a ledger view or a handoff renders. Mutated in place while fitting. */
export interface LedgerDocument {
  /** The agent's own record of the task it is on now (`update_session_ledger { goal }`). */
  goal: LedgerNote | null;
  /** The user's messages, newest first. Cut from the end (the oldest) while fitting. */
  userMessages: LedgerUserMessage[];
  /** Oldest user messages cut to fit. */
  omittedUserMessages: number;
  nextStep: LedgerNote | null;
  decisions: LedgerNote[];
  openItems: LedgerOpenItem[];
  files: LedgerFileWithDiff[];
  commands: LedgerCommand[];
  errors: LedgerError[];
  /** Earlier turns: only the final answer is kept. */
  turnAnswers: Array<{ seq: number; text: string }>;
  /** Most recent turns, verbatim. */
  recentTurns: LedgerTurn[];
}

export function buildLedgerDocument(input: {
  facts: TimelineLedgerFacts;
  notes: Pick<StoredSessionLedger, "goal" | "decisions" | "openItems" | "nextStep">;
  diffs?: ReadonlyMap<string, string>;
  /** Notes written at or before this seq are left out (delta handoffs). */
  sinceSeq?: number;
  recentTurns?: number;
}): LedgerDocument {
  const sinceSeq = input.sinceSeq ?? 0;
  const recentCount = input.recentTurns ?? RECENT_TURNS_VERBATIM;
  const turns = input.facts.turns;
  const recentTurns = recentCount > 0 ? turns.slice(-recentCount) : [];
  const earlierTurns = turns.slice(0, turns.length - recentTurns.length);
  return {
    goal: input.notes.goal ?? null,
    userMessages: input.facts.userMessages.toReversed(),
    omittedUserMessages: 0,
    nextStep: input.notes.nextStep,
    decisions: input.notes.decisions.filter((note) => note.seq > sinceSeq),
    openItems: input.notes.openItems.filter(
      (item) => item.seq > sinceSeq || (item.closedSeq ?? 0) > sinceSeq || item.closedSeq == null,
    ),
    files: input.facts.files.map((file) =>
      Object.assign({}, file, { diff: input.diffs?.get(file.path) ?? null }),
    ),
    commands: input.facts.commands.map((command) => Object.assign({}, command)),
    errors: [...input.facts.errors],
    turnAnswers: earlierTurns
      .filter((turn) => turn.answer)
      .map((turn) => ({ seq: turn.seq, text: truncateTurnAnswer(turn.answer ?? "") })),
    recentTurns: recentTurns.map((turn) => Object.assign({}, turn)),
  };
}

export function quoteBlock(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

function fence(text: string, language = ""): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${language}\n${text}\n${ticks}`;
}

/**
 * Spec 42 §2 / 40 §3: never ask the model to act on old requests. Shared with the re-grounding
 * block so both read the same.
 */
export const EARLIER_REQUESTS_NOTE =
  "Earlier requests, newest first. Older ones may already be done — do not act on them unless the " +
  "latest message asks.";

/** "2026-11-15 09:12Z" from an ISO time; empty when the row had no time. */
export function formatMessageTime(at: string | undefined): string {
  if (!at) return "";
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(at);
  return match ? `${match[1]} ${match[2]}Z` : at;
}

/** The user's messages newest first, each with its time, under the "Earlier requests" note. */
export function renderUserMessages(
  messages: LedgerUserMessage[],
  options: { heading: string; omitted?: number },
): string[] {
  if (messages.length === 0) return [];
  const lines = [options.heading, "", EARLIER_REQUESTS_NOTE, ""];
  for (const message of messages) {
    const time = formatMessageTime(message.at);
    lines.push(time ? `${time}:` : "(time unknown):", quoteBlock(message.text));
    if (message.originalLength) {
      lines.push(`(first ${message.text.length} of ${message.originalLength} characters)`);
    }
    lines.push("");
  }
  if (options.omitted && options.omitted > 0) {
    lines.push(`(${options.omitted} older messages left out to fit)`, "");
  }
  return lines;
}

function renderGoal(goal: LedgerNote | null): string[] {
  return goal ? ["## Current goal (recorded by the agent)", "", goal.text, ""] : [];
}

function renderNotes(document: LedgerDocument): string[] {
  const lines: string[] = [];
  if (document.nextStep) {
    lines.push("## Next step", "", document.nextStep.text, "");
  }
  if (document.decisions.length > 0) {
    lines.push("## Decisions", "");
    for (const decision of document.decisions) lines.push(`- ${decision.text}`);
    lines.push("");
  }
  const open = document.openItems.filter((item) => item.closedSeq == null);
  const closed = document.openItems.filter((item) => item.closedSeq != null);
  if (open.length > 0) {
    lines.push("## Open items", "");
    for (const item of open) lines.push(`- [ ] ${item.text}`);
    lines.push("");
  }
  if (closed.length > 0) {
    lines.push("## Done items", "");
    for (const item of closed) lines.push(`- [x] ${item.text}`);
    lines.push("");
  }
  return lines;
}

function renderFiles(files: LedgerFileWithDiff[]): string[] {
  if (files.length === 0) return [];
  const lines = ["## Files", ""];
  for (const file of files) {
    lines.push(`- \`${file.path}\` — ${file.operations.join(", ")}`);
  }
  lines.push("");
  const withDiff = files.filter((file) => file.diff);
  for (const file of withDiff) {
    lines.push(`### Diff: ${file.path}`, "", fence(file.diff ?? "", "diff"), "");
  }
  return lines;
}

function commandStatus(command: LedgerCommand): string {
  if (command.exitCode !== null) return `exit ${command.exitCode}`;
  return command.failed ? "failed" : "ok";
}

function renderCommands(commands: LedgerCommand[]): string[] {
  if (commands.length === 0) return [];
  const lines = ["## Commands", ""];
  for (const command of commands) {
    const status = commandStatus(command);
    lines.push(`- \`${command.command.replace(/\s+/g, " ").slice(0, 500)}\` — ${status}`);
    if (command.outputTail) {
      lines.push("", fence(command.outputTail), "");
    }
  }
  lines.push("");
  return lines;
}

function renderErrors(errors: LedgerError[]): string[] {
  if (errors.length === 0) return [];
  const lines = ["## Errors", ""];
  for (const error of errors) lines.push(`- ${error.message.replace(/\s+/g, " ").slice(0, 600)}`);
  lines.push("");
  return lines;
}

function renderTurnAnswers(answers: LedgerDocument["turnAnswers"]): string[] {
  if (answers.length === 0) return [];
  const lines = ["## Earlier answers (last message of each turn)", ""];
  for (const answer of answers) lines.push(quoteBlock(answer.text), "");
  return lines;
}

function renderRecentTurns(turns: LedgerTurn[], heading: string): string[] {
  if (turns.length === 0) return [];
  const lines = [`## ${heading}`, ""];
  for (const turn of turns) {
    lines.push(`**${turn.from ?? "User"}:**`, "", quoteBlock(turn.userText), "");
    lines.push("**Assistant:**", "", turn.answer ? quoteBlock(turn.answer) : "> (no answer)", "");
  }
  return lines;
}

export function renderLedgerSections(
  document: LedgerDocument,
  options: { recentHeading?: string } = {},
): string {
  return [
    ...renderGoal(document.goal),
    ...renderNotes(document),
    ...renderUserMessages(document.userMessages, {
      heading: "## The user's messages (verbatim)",
      omitted: document.omittedUserMessages,
    }),
    ...renderFiles(document.files),
    ...renderCommands(document.commands),
    ...renderErrors(document.errors),
    ...renderTurnAnswers(document.turnAnswers),
    ...renderRecentTurns(document.recentTurns, options.recentHeading ?? "Recent turns (verbatim)"),
  ]
    .join("\n")
    .trimEnd();
}

/**
 * Cut steps in the order spec 40 §3 sets: old command output, old turn answers, large diffs, then
 * the oldest user messages. When that is not enough the remaining lists are shortened oldest-first.
 * The goal, the next step and the newest user message are never cut. Each step returns false once it has nothing left to cut.
 */
const CUT_STEPS: Array<(document: LedgerDocument) => boolean> = [
  (document) => {
    const command = document.commands.find((entry) => entry.outputTail);
    if (!command) return false;
    delete command.outputTail;
    return true;
  },
  (document) => document.turnAnswers.shift() !== undefined,
  (document) => {
    let largest: LedgerFileWithDiff | null = null;
    for (const file of document.files) {
      if (file.diff && (!largest || file.diff.length > (largest.diff?.length ?? 0))) {
        largest = file;
      }
    }
    if (!largest) return false;
    largest.diff = null;
    return true;
  },
  (document) => {
    if (document.userMessages.length <= 1) return false;
    document.userMessages.pop();
    document.omittedUserMessages += 1;
    return true;
  },
  (document) => document.commands.shift() !== undefined,
  (document) => document.errors.shift() !== undefined,
  (document) => {
    const closedIndex = document.openItems.findIndex((item) => item.closedSeq != null);
    if (closedIndex < 0) return false;
    document.openItems.splice(closedIndex, 1);
    return true;
  },
  (document) => {
    const turn = document.recentTurns.find((entry) => entry.answer && entry.answer.length > 400);
    if (turn?.answer) {
      turn.answer = truncateTurnAnswer(turn.answer).slice(0, 400);
      return true;
    }
    return document.recentTurns.length > 1 ? document.recentTurns.shift() !== undefined : false;
  },
  (document) => (document.files.length > 0 ? document.files.shift() !== undefined : false),
  (document) => document.decisions.shift() !== undefined,
];

export interface FittedHandoff {
  text: string;
  estimatedTokens: number;
  budgetTokens: number;
  overBudget: boolean;
}

/**
 * How much of each list a handoff carries before budget fitting. A fresh session needs where the
 * work stands now, not the whole month: without these limits a long agent's handoff grows with
 * its history until it fills {@link HANDOFF_WINDOW_SHARE} of the window, and every turn of the
 * new session pays for it again. Older rows stay in the timeline (`get_agent_activity`).
 */
export const HANDOFF_RECENCY = {
  userMessages: 20,
  userMessagesVerbatim: 5,
  olderUserMessageChars: 600,
  files: 40,
  filesWithDiff: 5,
  commands: 15,
  failedCommandTails: 3,
  errors: 5,
  turnAnswers: 5,
  decisions: 30,
  closedItems: 5,
} as const;

/**
 * Keeps the newest slice of every list in place; returns false when nothing had to go. Call it on
 * a handoff document before {@link fitHandoff}; the ledger view the user reads is not windowed.
 * `JAGENTDESK_HANDOFF_RECENCY=0` turns it off.
 */
export function applyRecencyWindow(document: LedgerDocument): boolean {
  if (process.env.JAGENTDESK_HANDOFF_RECENCY === "0") return false;
  const limits = HANDOFF_RECENCY;
  const before = JSON.stringify(document).length;
  if (document.userMessages.length > limits.userMessages) {
    document.omittedUserMessages += document.userMessages.length - limits.userMessages;
    document.userMessages = document.userMessages.slice(0, limits.userMessages);
  }
  document.userMessages = document.userMessages.map((message, index) => {
    if (index < limits.userMessagesVerbatim) return message;
    if (message.text.length <= limits.olderUserMessageChars) return message;
    return {
      ...message,
      text: message.text.slice(0, limits.olderUserMessageChars),
      originalLength: message.originalLength ?? message.text.length,
    };
  });
  const filesByRecency = document.files.toSorted((a, b) => b.lastSeq - a.lastSeq);
  const keptFiles = new Set(filesByRecency.slice(0, limits.files));
  const diffFiles = new Set(filesByRecency.slice(0, limits.filesWithDiff));
  document.files = document.files.filter((file) => keptFiles.has(file));
  for (const file of document.files) if (!diffFiles.has(file) && file.diff) file.diff = null;
  document.commands = document.commands.slice(-limits.commands);
  const failedWithTail = new Set(
    document.commands.filter((command) => command.failed).slice(-limits.failedCommandTails),
  );
  for (const command of document.commands) {
    if (!failedWithTail.has(command)) delete command.outputTail;
  }
  document.errors = document.errors.slice(-limits.errors);
  document.turnAnswers = document.turnAnswers.slice(-limits.turnAnswers);
  document.decisions = document.decisions.slice(-limits.decisions);
  const open = document.openItems.filter((item) => item.closedSeq == null);
  const closed = document.openItems.filter((item) => item.closedSeq != null);
  document.openItems = [...open, ...closed.slice(-limits.closedItems)];
  return JSON.stringify(document).length !== before;
}

/** Applies up to `count` cuts in {@link CUT_STEPS} order; returns how many it made. */
export function applyLedgerCuts(document: LedgerDocument, count: number): number {
  for (let made = 0; made < count; made += 1) {
    if (!CUT_STEPS.some((step) => step(document))) return made;
  }
  return count;
}

/**
 * Makes the fewest cuts, in {@link CUT_STEPS} order, after which the text fits the budget. The
 * cut count is found by doubling and then bisecting, so a document thousands of cuts over budget
 * renders a few dozen times instead of once per cut: a 15k-row agent took 40 s of blocked event
 * loop to fit one cut at a time. Bisecting assumes each cut shortens the text. Trial cuts run on
 * copies; the fitted state is written back into `input.document`.
 */
export function fitHandoff(input: {
  document: LedgerDocument;
  budgetTokens: number;
  render: (document: LedgerDocument) => string;
}): FittedHandoff {
  const { budgetTokens, render } = input;
  const fits = (text: string) => estimateTokens(text) <= budgetTokens;
  let base = input.document;
  let text = render(base);
  if (!fits(text)) {
    // Gallop: `base` is over budget; double the cuts until a trial fits or nothing is left to cut.
    let fitted: { document: LedgerDocument; text: string; cuts: number } | null = null;
    for (let count = 1; ; count *= 2) {
      const trial = structuredClone(base);
      const made = applyLedgerCuts(trial, count);
      const trialText = render(trial);
      if (fits(trialText)) {
        fitted = { document: trial, text: trialText, cuts: made };
        break;
      }
      base = trial;
      text = trialText;
      if (made < count) break;
    }
    // Bisect: `base` + `low` cuts is over budget, `base` + `fitted.cuts` fits.
    if (fitted) {
      let low = 0;
      while (fitted.cuts - low > 1) {
        const middle = Math.floor((low + fitted.cuts) / 2);
        const trial = structuredClone(base);
        applyLedgerCuts(trial, middle);
        const trialText = render(trial);
        if (fits(trialText)) fitted = { document: trial, text: trialText, cuts: middle };
        else low = middle;
      }
      base = fitted.document;
      text = fitted.text;
    }
    Object.assign(input.document, base);
  }
  const estimatedTokens = estimateTokens(text);
  return { text, estimatedTokens, budgetTokens, overBudget: estimatedTokens > budgetTokens };
}

export function renderHandoffText(input: {
  document: LedgerDocument;
  mode: "handoff" | "delta" | "child";
  agentId: string;
  fromProvider: string;
  toProvider: string;
}): string {
  if (input.mode === "child") {
    return [
      "<jagentdesk-session-handoff>",
      `Context from your parent agent ${input.agentId} (running on ${input.fromProvider}): what the ` +
        "user asked it, verbatim, and the files it has touched. Your own task follows after this block.",
      "",
      renderLedgerSections(input.document),
      "</jagentdesk-session-handoff>",
    ].join("\n");
  }
  const intro =
    input.mode === "handoff"
      ? [
          "<jagentdesk-session-handoff>",
          `You are taking over JAgentDesk agent ${input.agentId}, which was running on ${input.fromProvider}. ` +
            "This is the session ledger so far: the user's own messages verbatim, the files and commands " +
            "touched, the recorded decisions and the most recent turns. Treat it as your own memory of " +
            "the conversation and continue from the latest user message. Keep the ledger current with " +
            "update_session_ledger.",
          "",
        ]
      : [
          "<jagentdesk-session-handoff>",
          `You are resuming JAgentDesk agent ${input.agentId}. While you were away the session ran on ` +
            `${input.fromProvider}. Below is only what changed since your last turn; everything before ` +
            "that is already in your own history.",
          "",
        ];
  const body = renderLedgerSections(input.document, {
    recentHeading: input.mode === "handoff" ? "Recent turns (verbatim)" : "Turns since you left",
  });
  return [...intro, body, "</jagentdesk-session-handoff>"].join("\n");
}

export function renderLedgerMarkdown(input: {
  document: LedgerDocument;
  agentTitle: string | null;
  agentId: string;
}): string {
  const title = input.agentTitle?.trim() || input.agentId;
  const body = renderLedgerSections(input.document);
  return [`# Session ledger — ${title}`, "", body || "_Nothing recorded yet._"].join("\n");
}
