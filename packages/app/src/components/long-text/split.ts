import { isWeb } from "@/constants/platform";

/**
 * iOS draws a `<Text>` as one bitmap and draws nothing at all once a side of that bitmap passes
 * the GPU's limit: 16,384 px, or 8,192 px on older phones. At three pixels to a point that is a
 * command output of 150 to 300 lines, or one unwrapped line of 380 to 760 characters. Text past
 * the numbers below is drawn as several wrapped blocks instead, each well inside the limit.
 */
const LONG_LINES = 120;
const LONG_LINE_CHARS = 300;
const LONG_CHARS = 12_000;

const BLOCK_LINES = 40;
const BLOCK_CHARS = 2_000;

/** An empty line at the edge of a block has no height of its own. */
const ZERO_WIDTH_SPACE = "\u200b";

/** Whether this device has to draw the text in blocks. A browser draws text of any size. */
export function needsBlocks(text: string): boolean {
  return !isWeb && isLongText(text);
}

export function isLongText(text: string): boolean {
  if (text.length > LONG_CHARS) return true;
  let lines = 1;
  let lineStart = 0;
  for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", lineStart)) {
    if (end - lineStart > LONG_LINE_CHARS) return true;
    lines += 1;
    if (lines > LONG_LINES) return true;
    lineStart = end + 1;
  }
  return text.length - lineStart > LONG_LINE_CHARS;
}

/** The text as blocks to draw one under the other; each block starts on a line of its own. */
export function splitIntoBlocks(text: string): string[] {
  const blocks: string[] = [];
  let lines: string[] = [];
  let chars = 0;
  const flush = () => {
    if (lines.length === 0) return;
    blocks.push(lines.map((line) => line || ZERO_WIDTH_SPACE).join("\n"));
    lines = [];
    chars = 0;
  };
  for (const line of text.split("\n")) {
    for (const piece of splitLine(line)) {
      if (lines.length === BLOCK_LINES || chars + piece.length > BLOCK_CHARS) flush();
      lines.push(piece);
      chars += piece.length;
    }
  }
  flush();
  return blocks;
}

function splitLine(line: string): string[] {
  if (line.length <= BLOCK_CHARS) return [line];
  const pieces: string[] = [];
  let start = 0;
  while (start < line.length) {
    let end = Math.min(start + BLOCK_CHARS, line.length);
    // Never between the two halves of an emoji.
    if (end < line.length && isHighSurrogate(line.charCodeAt(end - 1))) end -= 1;
    pieces.push(line.slice(start, end));
    start = end;
  }
  return pieces;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
