import { describe, expect, it } from "vitest";
import type { StreamItem, ThoughtItem, ToolCallItem } from "@/types/stream";
import { findOpenToolCall, toolCallSourceOf } from "./open-tool-call";

const timestamp = new Date(0);
const context = { serverId: "srv_1", cwd: "/repo", client: null };

function thought(id: string, text: string, status: ThoughtItem["status"]): ThoughtItem {
  return { kind: "thought", id, text, timestamp, status };
}

function shell(id: string, output: string, status: "running" | "completed"): ToolCallItem {
  return {
    kind: "tool_call",
    id,
    timestamp,
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId: `call_${id}`,
        name: "Bash",
        status,
        error: null,
        detail: { type: "shell", command: "npm test", output },
      },
    },
  };
}

function find(
  itemId: string,
  opened: ThoughtItem | ToolCallItem,
  rows: Partial<{ tail: StreamItem[]; head: StreamItem[] }>,
) {
  return findOpenToolCall({
    itemId,
    shown: toolCallSourceOf(opened, context),
    tail: rows.tail ?? [],
    head: rows.head ?? [],
    context,
  });
}

describe("findOpenToolCall", () => {
  it("reads a thought's newest text while it streams and after it is retained", () => {
    const opened = thought("t1", "First", "loading");
    expect(find("t1", opened, { head: [thought("t1", "First, then", "loading")] })).toEqual({
      toolName: "thinking",
      args: "First, then",
      status: "executing",
    });
    const retained = [thought("t1", "First, then done.", "ready"), shell("c1", "", "running")];
    expect(find("t1", opened, { tail: retained })).toMatchObject({
      args: "First, then done.",
      status: "completed",
    });
  });

  it("reads a running command's newest output", () => {
    const opened = shell("c1", "one", "running");
    expect(find("c1", opened, { head: [shell("c1", "one\ntwo", "completed")] })).toMatchObject({
      serverId: "srv_1",
      toolName: "Bash",
      status: "completed",
      detail: { type: "shell", output: "one\ntwo" },
    });
  });

  it("follows a thought whose id changed when its history page arrived", () => {
    const opened = thought("live", "First", "loading");
    const tail = [thought("other", "Other", "ready"), thought("page", "First, then", "loading")];
    expect(find("live", opened, { tail })).toMatchObject({ args: "First, then" });
  });

  it("finds nothing once the chat no longer has the call", () => {
    expect(find("t1", thought("t1", "First", "loading"), { tail: [] })).toBeNull();
    expect(
      find("t1", thought("t1", "", "loading"), { tail: [thought("t2", "Other", "ready")] }),
    ).toBeNull();
  });
});
