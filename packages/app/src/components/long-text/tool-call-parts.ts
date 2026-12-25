import type { ToolCallDetail } from "@jagentdesk/protocol/agent-types";
import { hasMeaningfulToolCallDetail } from "@/utils/tool-call-detail-state";
import { isLongText } from "./split";

export interface ToolCallTextPart {
  key: string;
  text: string;
  /** Named above the text: "Input", "Output", "Error". */
  title?: string;
  tone?: "error";
  /** The text is a command and starts at a prompt. */
  prompt?: boolean;
  font?: "ui";
}

export interface ToolCallPartTitles {
  input: string;
  output: string;
  error: string;
}

/** A command and what it printed, as one text. */
export function shellText(command: string, output: string | null | undefined): string {
  const printed = (output ?? "").replace(/^\n+/, "");
  const typed = command.replace(/\n+$/, "");
  return printed ? `${typed}\n\n${printed}` : typed;
}

export function fetchText(url: string, result: string | null | undefined): string {
  return result ? `${url}\n\n${result}` : url;
}

export function serializeUnknownValue(value: unknown): string {
  try {
    return (typeof value === "string" ? value : JSON.stringify(value, null, 2)) ?? "";
  } catch {
    return String(value);
  }
}

type SearchDetail = Extract<ToolCallDetail, { type: "search" }>;

function searchParts(detail: SearchDetail): ToolCallTextPart[] {
  const parts: ToolCallTextPart[] = [
    { key: "search-content", text: detail.content ?? "" },
    { key: "search-files", text: (detail.filePaths ?? []).join("\n") },
    {
      key: "search-web-results",
      text: (detail.webResults ?? []).map((entry) => `${entry.title}\n${entry.url}`).join("\n\n"),
    },
    { key: "search-annotations", text: (detail.annotations ?? []).join("\n\n") },
  ];
  const found = parts.filter((part) => part.text.length > 0);
  return found.length > 0 ? found : [{ key: "search-query", text: detail.query, font: "ui" }];
}

type UnknownDetail = Extract<ToolCallDetail, { type: "unknown" }>;

function unknownParts(detail: UnknownDetail, titles: ToolCallPartTitles): ToolCallTextPart[] {
  if (typeof detail.input === "string" && detail.output === null) {
    return [{ key: "unknown-plain-text", text: detail.input, font: "ui" }];
  }
  return [
    { key: "unknown-input", title: titles.input, value: detail.input },
    { key: "unknown-output", title: titles.output, value: detail.output },
  ].flatMap(({ value, ...part }) => {
    const meaningful = hasMeaningfulToolCallDetail({
      type: "unknown",
      input: value ?? null,
      output: null,
    });
    return meaningful ? [{ ...part, text: serializeUnknownValue(value) }] : [];
  });
}

/** What a detail says as plain text; null for the ones that draw something else (a diff). */
function detailParts(
  detail: ToolCallDetail | undefined,
  titles: ToolCallPartTitles,
): ToolCallTextPart[] | null {
  switch (detail?.type) {
    case undefined:
      return [];
    case "shell":
      return [{ key: "shell", text: shellText(detail.command, detail.output), prompt: true }];
    case "worktree_setup":
      return [{ key: "worktree-setup", text: detail.log.replace(/^\n+/, "") }];
    case "read":
    case "write":
      return [{ key: detail.type, text: detail.content ?? "" }];
    case "fetch":
      return [{ key: "fetch", text: fetchText(detail.url, detail.result) }];
    case "search":
      return searchParts(detail);
    case "plain_text":
      return [{ key: "plain-text", text: detail.text ?? "", font: "ui" }];
    case "unknown":
      return unknownParts(detail, titles);
    default:
      return null;
  }
}

/** Details made of one text that gets longer while the call runs: output, a log, a thought. */
export function isGrowingText(detail: ToolCallDetail | undefined): boolean {
  switch (detail?.type) {
    case "shell":
    case "worktree_setup":
    case "plain_text":
      return true;
    case "unknown":
      return typeof detail.input === "string" && detail.output === null;
    default:
      return false;
  }
}

/**
 * The detail as texts to draw in blocks, or null when every text in it is short enough to draw
 * whole. `drawnByLine` says a file's content is highlighted, so each line is a text of its own and
 * only its widest line matters. A growing text is always drawn in blocks: it would otherwise
 * change its scroller, and lose the reader's place, on the piece that makes it long.
 */
export function longToolCallParts({
  detail,
  errorText,
  titles,
  drawnByLine,
  isGrowing = false,
}: {
  detail: ToolCallDetail | undefined;
  errorText: string | undefined;
  titles: ToolCallPartTitles;
  drawnByLine: (content: string, filePath: string) => boolean;
  isGrowing?: boolean;
}): ToolCallTextPart[] | null {
  const described = detailParts(detail, titles);
  if (!described) return null;
  const error: ToolCallTextPart[] = errorText
    ? [{ key: "error", title: titles.error, text: errorText, tone: "error" }]
    : [];
  const parts = [...described, ...error].filter((part) => part.text.length > 0);
  if (isGrowing) return parts.length > 0 ? parts : null;
  const isLong = (part: ToolCallTextPart) => {
    if (!isLongText(part.text)) return false;
    const file = detail?.type === "read" || detail?.type === "write" ? detail : null;
    if (!file || part.key !== file.type || !drawnByLine(part.text, file.filePath)) return true;
    return part.text.split("\n").some(isLongText);
  };
  return parts.some(isLong) ? parts : null;
}

/** Everything the parts say, for the clipboard. */
export function toolCallPartsText(parts: readonly ToolCallTextPart[]): string {
  return parts.map((part) => part.text).join("\n\n");
}
