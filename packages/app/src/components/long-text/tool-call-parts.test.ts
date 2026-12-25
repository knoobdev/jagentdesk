import type { ToolCallDetail } from "@jagentdesk/protocol/agent-types";
import { describe, expect, it } from "vitest";
import { longToolCallParts, toolCallPartsText } from "./tool-call-parts";

const titles = { input: "Input", output: "Output", error: "Error" };
const lines = (count: number) => Array.from({ length: count }, (_, i) => `row ${i}`).join("\n");

function parts(detail: ToolCallDetail | undefined, errorText?: string, drawnByLine = false) {
  return longToolCallParts({ detail, errorText, titles, drawnByLine: () => drawnByLine });
}

describe("longToolCallParts", () => {
  it("leaves a detail that one text can draw to the usual sections", () => {
    expect(parts({ type: "shell", command: "ls", output: lines(20) })).toBeNull();
    expect(parts({ type: "shell", command: "ls" })).toBeNull();
    expect(parts(undefined)).toBeNull();
    expect(parts(undefined, "exit 1")).toBeNull();
  });

  it("takes a shell with many lines or one very wide line, command first", () => {
    const tall = parts({ type: "shell", command: "./scan.sh\n", output: `\n${lines(400)}` });
    expect(tall).toEqual([{ key: "shell", text: `./scan.sh\n\n${lines(400)}`, prompt: true }]);
    expect(parts({ type: "shell", command: "cat a.json", output: "x".repeat(9_000) })).toHaveLength(
      1,
    );
    expect(parts({ type: "shell", command: lines(400) })).toHaveLength(1);
  });

  it("keeps the short parts next to the long one, with their titles", () => {
    const found = parts({ type: "unknown", input: { id: 7 }, output: lines(400) }, "it failed");
    expect(found?.map((part) => [part.title, part.tone])).toEqual([
      ["Input", undefined],
      ["Output", undefined],
      ["Error", "error"],
    ]);
    expect(toolCallPartsText(found ?? [])).toContain('"id": 7');
  });

  it("skips the parts of an unknown detail that say nothing", () => {
    expect(parts({ type: "unknown", input: null, output: lines(400) })).toHaveLength(1);
  });

  it("covers a search, a fetch, plain text, a setup log and an error", () => {
    const long = lines(400);
    expect(parts({ type: "search", query: "q", filePaths: long.split("\n") })).toHaveLength(1);
    expect(parts({ type: "fetch", url: "https://host/a", result: long })?.[0].text).toMatch(
      /^https:\/\/host\/a\n\nrow 0/,
    );
    expect(parts({ type: "plain_text", text: long })).toHaveLength(1);
    expect(
      parts({
        type: "worktree_setup",
        log: long,
        branchName: "b",
        worktreePath: "/w",
        commands: [],
      }),
    ).toHaveLength(1);
    expect(parts({ type: "shell", command: "ls" }, long)).toHaveLength(2);
  });

  it("leaves a highlighted file to its own lines unless one of them is too wide", () => {
    const file = { type: "read", filePath: "a.ts" } as const;
    expect(parts({ ...file, content: lines(900) }, undefined, true)).toBeNull();
    expect(parts({ ...file, content: lines(900) }, undefined, false)).toHaveLength(1);
    expect(parts({ ...file, content: `a\n${"x".repeat(2_000)}` }, undefined, true)).toHaveLength(1);
  });

  it("never replaces a diff", () => {
    expect(
      parts({ type: "edit", filePath: "a.ts", unifiedDiff: lines(900) }, lines(400)),
    ).toBeNull();
  });
});
