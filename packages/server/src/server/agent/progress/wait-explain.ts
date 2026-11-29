import { basename } from "node:path";

/**
 * ADR-0073 §3: what a waiting background task waits for, read from its loop — the inline command
 * or the script it runs (ADR-0064 §2). `while ! [ -f done ]; do sleep 120; done` waits for `done`
 * to exist and checks every 120 s. Nothing is guessed: a loop whose condition is not one of the
 * known shapes reports the condition's text as a "command".
 */

export interface WaitCondition {
  kind: "file-exists" | "file-missing" | "process-exit" | "log-match" | "command";
  target: string;
  pattern?: string;
}

export interface WaitLoop {
  condition: WaitCondition | null;
  intervalSeconds: number | null;
}

const LOOP = /\b(while|until)\s+([\s\S]+?)\s*;?\s*\bdo\b([\s\S]*?)\bdone\b/;
const TARGET_MAX_CHARS = 80;
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

/** The first wait loop in `text`, or null when it has none. */
export function explainWaitLoop(text: string): WaitLoop | null {
  const match = LOOP.exec(stripComments(text));
  if (!match) return null;
  const [, keyword, rawCondition, body] = match;
  const intervalSeconds = sleepSeconds(body);
  let condition: WaitCondition | null;
  const trimmed = rawCondition.trim();
  if (keyword === "while" && /^(?:true|:|\[\s*1\s*\])$/.test(trimmed)) {
    // `while true; do if <cond>; then break; fi; sleep N; done`: it waits for <cond>.
    const exit = /\bif\s+([\s\S]+?)\s*;?\s*\bthen\b[\s\S]*?\b(?:break|exit)\b/.exec(body);
    condition = exit ? readCondition(exit[1], true) : null;
  } else {
    const negated = trimmed.startsWith("!");
    const expression = negated ? trimmed.slice(1).trim() : trimmed;
    // `until X` and `while ! X` both wait for X to hold; `while X` waits for it to stop holding.
    const waitsForTrue = keyword === "until" ? !negated : negated;
    condition = readCondition(expression, waitsForTrue);
  }
  if (!condition && intervalSeconds === null) return null;
  return { condition, intervalSeconds };
}

function stripComments(text: string): string {
  return text
    .split("\n")
    .map((line) => (/^\s*#/.test(line) ? "" : line))
    .join("\n");
}

function readCondition(expression: string, waitsForTrue: boolean): WaitCondition | null {
  const text = expression.trim().replace(/;$/, "").trim();
  if (!text) return null;
  const inverted = /^!\s*/.test(text);
  const body = inverted ? text.replace(/^!\s*/, "") : text;
  const wantsTrue = inverted ? !waitsForTrue : waitsForTrue;

  const fileTest =
    /^\[\[?\s*(!\s*)?-([efsdr])\s+("[^"]+"|'[^']+'|\S+)\s*\]\]?$/.exec(body) ??
    /^test\s+(!\s*)?-([efsdr])\s+("[^"]+"|'[^']+'|\S+)$/.exec(body);
  if (fileTest) {
    const innerNot = Boolean(fileTest[1]);
    const exists = innerNot ? !wantsTrue : wantsTrue;
    return { kind: exists ? "file-exists" : "file-missing", target: fileName(fileTest[3]) };
  }
  const alive =
    /^kill\s+-0\s+("?\$?\{?[\w]+\}?"?)(?:\s+2>\s*\/dev\/null)?(?:\s*>\s*\/dev\/null)?(?:\s+2>&1)?$/.exec(
      body,
    ) ?? /^ps\s+-p\s+("?\$?\{?[\w]+\}?"?)(?:\s+[^|;&]*)?$/.exec(body);
  if (alive && !wantsTrue) return { kind: "process-exit", target: unquote(alive[1]) };
  const grep = /^grep\s+((?:-[A-Za-z]+\s+)*)("[^"]+"|'[^']+'|\S+)\s+("[^"]+"|'[^']+'|\S+)/.exec(
    body,
  );
  if (grep && wantsTrue) {
    return { kind: "log-match", target: fileName(grep[3]), pattern: unquote(grep[2]) };
  }
  return { kind: "command", target: shorten(wantsTrue ? body : `! ${body}`) };
}

function sleepSeconds(body: string): number | null {
  const match = /\bsleep\s+(\d+(?:\.\d+)?)([smhd]?)\b/.exec(body);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2] || "s";
  const seconds = value * (UNIT_SECONDS[unit] ?? 1);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function unquote(value: string): string {
  return value.replace(/^(["'])(.*)\1$/, "$2");
}

function fileName(value: string): string {
  const path = unquote(value);
  return path.includes("$") ? shorten(path) : basename(path) || path;
}

function shorten(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > TARGET_MAX_CHARS ? `${flat.slice(0, TARGET_MAX_CHARS - 1)}…` : flat;
}

/** Checks a loop made by `nowMs`: one at start, then one per full interval. */
export function countChecks(input: {
  startedAtMs: number;
  nowMs: number;
  intervalSeconds: number | null;
}): { checks: number | null; nextCheckAtMs: number | null } {
  const { startedAtMs, nowMs, intervalSeconds } = input;
  if (intervalSeconds === null || !Number.isFinite(startedAtMs)) {
    return { checks: null, nextCheckAtMs: null };
  }
  const intervalMs = intervalSeconds * 1000;
  const checks = 1 + Math.max(0, Math.floor((nowMs - startedAtMs) / intervalMs));
  return { checks, nextCheckAtMs: startedAtMs + checks * intervalMs };
}
