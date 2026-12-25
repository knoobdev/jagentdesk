import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../../../test-utils/test-logger.js";
import { AgentManager } from "../agent-manager.js";
import type { AgentStreamEvent, AgentTimelineItem } from "../agent-sdk-types.js";
import {
  MOCK_LOAD_TEST_DEFAULT_MODEL_ID,
  MockLoadTestAgentClient,
  syntheticReasoningText,
} from "./mock-load-test-agent.js";

type PermissionRequestedEvent = Extract<AgentStreamEvent, { type: "permission_requested" }>;

function expectSinglePermissionRequest(events: AgentStreamEvent[]): PermissionRequestedEvent {
  const permissions = events.filter(
    (event): event is PermissionRequestedEvent => event.type === "permission_requested",
  );
  expect(permissions).toHaveLength(1);
  const [permission] = permissions;
  if (!permission) {
    throw new Error("permission request missing");
  }
  return permission;
}

describe("MockLoadTestAgentClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("default model is a five minute foreground stream with token-rate intervals", async () => {
    const client = new MockLoadTestAgentClient();

    const { models } = await client.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/mock-models",
      force: false,
    });

    expect(models[0]).toMatchObject({
      id: MOCK_LOAD_TEST_DEFAULT_MODEL_ID,
      isDefault: true,
      metadata: {
        durationMs: 300_000,
        intervalMs: 40,
      },
    });
  });

  test("rejects the configured number of prompts before starting a retry", async () => {
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
      featureValues: { mockPromptRejections: 1 },
    });

    await expect(session.startTurn("Reject this prompt.")).rejects.toThrow(
      "Requested mock prompt rejection",
    );

    await expect(session.startTurn("Accept this retry.")).resolves.toEqual({
      turnId: expect.any(String),
    });
    await session.interrupt();
  });

  test("can withhold the provider user-message echo until an immediate interrupt", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.startTurn("Withhold synthetic user message until interrupted.", {
      clientMessageId: "client-message-1",
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events.some((event) => event.type === "timeline")).toBe(false);

    await session.interrupt();
    expect(events.map((event) => event.type)).toEqual(["turn_canceled"]);
  });

  test("can emit the provider user-message echo before accepting the turn", async () => {
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.startTurn("Emit synthetic user message before accepting turn.", {
      clientMessageId: "client-message-1",
    });

    expect(events).toContainEqual({
      type: "timeline",
      provider: "mock",
      turnId: expect.any(String),
      item: {
        type: "user_message",
        text: "Emit synthetic user message before accepting turn.",
        messageId: expect.any(String),
        clientMessageId: "client-message-1",
      },
    });
    await session.interrupt();
  });

  test("can place the provider echo beyond a bounded timeline tail", async () => {
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.run("Emit 205 assistant messages before synthetic user message.", {
      clientMessageId: "client-message-1",
    });

    const timelineItems = events.flatMap((event) =>
      event.type === "timeline" ? [event.item] : [],
    );
    expect(timelineItems.filter((item) => item.type === "assistant_message")).toHaveLength(205);
    expect(timelineItems.at(-1)).toMatchObject({
      type: "user_message",
      clientMessageId: "client-message-1",
    });
  });

  test("returns schema-shaped JSON for structured branch-name generation", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });

    const resultPromise = session.run(
      [
        "Generate a title and a git branch name for a coding agent from the user prompt and attachments.",
        "Title: a short human-readable sentence-case label for the task (no slug rules, max 80 characters).",
        "Branch: concise lowercase slug using letters, numbers, hyphens, and slashes only.",
        "Return JSON only with fields 'title' and 'branch'.",
        "",
        "<user-prompt>",
        "Fix login bug",
        "</user-prompt>",
      ].join("\n"),
    );
    await vi.advanceTimersByTimeAsync(0);

    await expect(resultPromise).resolves.toMatchObject({
      sessionId: session.id,
      finalText: JSON.stringify({ title: "Fix login bug", branch: "fix-login-bug" }),
      canceled: false,
    });
  });

  test("emits sub-word tokens, reasoning, and sequential tool calls during a foreground turn", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    const resultPromise = session.run("Exercise the app while terminals are busy.");

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await resultPromise;
    unsubscribe();

    expect(
      events.map((event) => event.type).filter((type) => type === "turn_started"),
    ).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: "turn_completed",
      provider: "mock",
    });
    expect(result).toMatchObject({
      sessionId: session.id,
      finalText: "Synthetic load test complete",
      canceled: false,
    });

    const timelineItems = events.flatMap((event): AgentTimelineItem[] =>
      event.type === "timeline" ? [event.item] : [],
    );

    const assistantTokens = timelineItems.filter((item) => item.type === "assistant_message");
    const reasoningTokens = timelineItems.filter((item) => item.type === "reasoning");
    const toolCalls = timelineItems.filter((item) => item.type === "tool_call");

    // Many small token deltas, not a few big chunks.
    expect(assistantTokens.length).toBeGreaterThan(200);
    expect(reasoningTokens.length).toBeGreaterThan(20);

    // Average token length should be sub-word (a few characters).
    const avgTokenLength =
      assistantTokens.reduce(
        (sum, item) => sum + (item.type === "assistant_message" ? item.text.length : 0),
        0,
      ) / assistantTokens.length;
    expect(avgTokenLength).toBeLessThan(10);

    // First assistant token starts the cycle header.
    expect(assistantTokens[0]).toMatchObject({
      type: "assistant_message",
      text: expect.stringContaining("##"),
    });

    // Sequential tool calls fire: read, grep, edit, bash.
    const toolNames = toolCalls
      .filter((item) => item.type === "tool_call" && item.status === "running")
      .map((item) => (item.type === "tool_call" ? item.name : ""));
    expect(toolNames.slice(0, 4)).toEqual(["read", "grep", "edit", "bash"]);

    // Each tool transitions running → completed.
    const completedNames = toolCalls
      .filter((item) => item.type === "tool_call" && item.status === "completed")
      .map((item) => (item.type === "tool_call" ? item.name : ""));
    expect(completedNames).toContain("read");
    expect(completedNames).toContain("grep");
    expect(completedNames).toContain("edit");
    expect(completedNames).toContain("bash");
  });

  test("interrupt cancels the active foreground turn and stops future chunks", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    await session.startTurn("Cancel the synthetic stream.");
    await vi.advanceTimersByTimeAsync(0);

    await session.interrupt();
    const eventCountAfterInterrupt = events.length;
    await vi.advanceTimersByTimeAsync(10_000);
    unsubscribe();

    expect(events.at(-1)).toMatchObject({
      type: "turn_canceled",
      provider: "mock",
      reason: "Interrupted",
    });
    expect(events).toHaveLength(eventCountAfterInterrupt);
  });

  test("runs `run shell:` lines in the agent folder and reports them as shell tool calls", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "jad-mock-shell-"));
    try {
      const client = new MockLoadTestAgentClient();
      const session = await client.createSession({
        provider: "mock",
        cwd,
        model: "ten-second-stream",
      });
      const events: AgentStreamEvent[] = [];
      const unsubscribe = session.subscribe((event) => events.push(event));
      const result = await session.run("run shell: mkdir made && pwd\nrun shell: exit 3");
      unsubscribe();
      const finished = events.flatMap((event) =>
        event.type === "timeline" &&
        event.item.type === "tool_call" &&
        event.item.status !== "running"
          ? [event.item]
          : [],
      );
      expect(finished).toMatchObject([
        {
          status: "completed",
          detail: { type: "shell", command: "mkdir made && pwd", cwd, exitCode: 0 },
        },
        { status: "failed", detail: { type: "shell", command: "exit 3", exitCode: 3 } },
      ]);
      expect(existsSync(join(cwd, "made"))).toBe(true);
      expect(result.finalText).toBe("Ran 2 shell commands.");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("emits a terminal failure without an assistant provider message", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    await session.startTurn("Emit a synthetic turn failure.");
    await vi.advanceTimersByTimeAsync(0);
    unsubscribe();

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "timeline",
        item: expect.objectContaining({ type: "user_message" }),
      }),
    );
    expect(
      events.filter(
        (event) => event.type === "timeline" && event.item.type === "assistant_message",
      ),
    ).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({
      type: "turn_failed",
      error: "Requested mock provider failure",
    });
  });

  test("a background wake ends the turn, then fails the task and answers in a turn nobody sent", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    const { turnId } = await session.startTurn(
      "Emit synthetic background wake after 1000ms reply after 500ms",
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(events.at(-1)).toMatchObject({ type: "turn_completed", turnId });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "background_work",
        items: [expect.objectContaining({ kind: "shell" })],
      }),
    );

    await vi.advanceTimersByTimeAsync(1000);
    const wake = events.find((event) => event.type === "turn_started" && event.turnId !== turnId);
    expect(wake).toBeDefined();
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "background_work_ended",
        end: expect.objectContaining({ status: "failed" }),
      }),
    );
    expect(events.at(-1)).toMatchObject({ type: "turn_started" });

    await vi.advanceTimersByTimeAsync(500);
    unsubscribe();
    expect(events.at(-1)).toMatchObject({
      type: "turn_completed",
      turnId: wake && "turnId" in wake ? wake.turnId : undefined,
    });
  });

  test.each(["opencode", "claude"] as const)(
    "synthetic %s subagents: three run in parallel beside background work, the last one fails",
    async (shape) => {
      vi.useFakeTimers();
      const client = new MockLoadTestAgentClient();
      const session = await client.createSession({
        provider: "mock",
        cwd: process.cwd(),
        model: "ten-second-stream",
      });
      const events: AgentStreamEvent[] = [];
      const unsubscribe = session.subscribe((event) => events.push(event));

      const { turnId } = await session.startTurn(
        `Emit synthetic subagents ${shape} finish after 1000ms with background work`,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(events.at(-1)).toMatchObject({ type: "turn_completed", turnId });
      const launches = events.flatMap((event) =>
        event.type === "timeline" && event.item.type === "tool_call" ? [event.item] : [],
      );
      expect(launches.map((launch) => launch.name)).toEqual(
        Array(3).fill(shape === "opencode" ? "subagent" : "Agent"),
      );
      expect(launches.every((launch) => launch.detail.type === "sub_agent")).toBe(true);
      const upserts = () =>
        events.flatMap((event) =>
          event.type === "provider_subagent" && event.event.type === "upsert" ? [event.event] : [],
        );
      // Each child names the call that launched it, so the parent's row opens it.
      expect(upserts().map((upsert) => upsert.toolCallId)).toEqual(
        launches.map((launch) => launch.callId),
      );
      expect(events).toContainEqual(
        expect.objectContaining({ type: "background_work", items: [expect.anything()] }),
      );

      await vi.advanceTimersByTimeAsync(1000);
      unsubscribe();
      expect(
        upserts()
          .slice(3)
          .map((upsert) => upsert.status),
      ).toEqual(["completed", "completed", "failed"]);
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "provider_subagent",
          event: expect.objectContaining({
            type: "timeline",
            item: expect.objectContaining({ type: "error" }),
          }),
        }),
      );
    },
  );

  test("synthetic subagents can each stream reasoning tokens over a set time before they finish", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));
    const childRows = (id: string) =>
      events.flatMap((event) =>
        event.type === "provider_subagent" &&
        event.event.type === "timeline" &&
        event.event.id === id
          ? [event.event.item]
          : [],
      );
    const reasoning = (id: string) =>
      childRows(id).flatMap((item) => (item.type === "reasoning" ? [item.text] : []));

    await session.startTurn(
      "Emit synthetic subagents count 5 thinking 40 tokens over 2000 ms finish after 500 ms",
    );
    await vi.advanceTimersByTimeAsync(0);
    const ids = [
      ...new Set(
        events.flatMap((event) =>
          event.type === "provider_subagent" && event.event.type === "upsert"
            ? [event.event.id]
            : [],
        ),
      ),
    ];
    expect(ids).toHaveLength(5);

    // Halfway, each child has streamed about half its tokens and none has finished.
    await vi.advanceTimersByTimeAsync(1000);
    for (const id of ids) {
      expect(reasoning(id).length).toBeGreaterThanOrEqual(15);
      expect(reasoning(id).length).toBeLessThanOrEqual(25);
    }
    expect(childRows(ids[0]).some((item) => item.type === "assistant_message")).toBe(false);

    // The finish waits for the thinking to end, then the answer closes the thought.
    await vi.advanceTimersByTimeAsync(1100);
    unsubscribe();
    for (const id of ids) {
      expect(reasoning(id).join("")).toBe(syntheticReasoningText(40));
    }
    const rows = childRows(ids[0]);
    expect(rows.at(-1)).toMatchObject({ type: "assistant_message" });
    expect(rows.findIndex((item) => item.type === "reasoning")).toBe(1);
  });

  test("streams one thought of its own over a set time, then answers", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const items: AgentTimelineItem[] = [];
    const unsubscribe = session.subscribe((event) => {
      if (event.type === "timeline") items.push(event.item);
    });
    const thought = () => items.flatMap((item) => (item.type === "reasoning" ? [item.text] : []));

    await session.startTurn("Think 40 tokens over 2000 ms");
    await vi.advanceTimersByTimeAsync(1000);
    expect(thought().length).toBeGreaterThanOrEqual(15);
    expect(thought().length).toBeLessThanOrEqual(25);
    expect(items.some((item) => item.type === "assistant_message")).toBe(false);

    await vi.advanceTimersByTimeAsync(1100);
    unsubscribe();
    expect(thought().join("")).toBe(syntheticReasoningText(40));
    expect(items.at(-1)).toMatchObject({ type: "assistant_message", text: "Done thinking." });
  });

  test("a background wake chain answers each task in its own turn and ends with no work", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    const { turnId } = await session.startTurn(
      "Emit synthetic background wake after 1000ms reply after 500ms chain 3 tasks 2",
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(3 * 1500);
    unsubscribe();

    const turns = events.flatMap((event) =>
      event.type === "turn_started" || event.type === "turn_completed"
        ? [`${event.type}:${event.turnId === turnId ? "sent" : "wake"}`]
        : [],
    );
    expect(turns).toEqual([
      "turn_started:sent",
      "turn_completed:sent",
      ...Array.from({ length: 3 }, () => ["turn_started:wake", "turn_completed:wake"]).flat(),
    ]);
    const workLists = events.flatMap((event) =>
      event.type === "background_work" ? [event.items?.length ?? 0] : [],
    );
    expect(workLists[0]).toBe(2);
    expect(workLists.at(-1)).toBe(0);
    expect(workLists.slice(1, -1).every((count) => count > 0)).toBe(true);
  });

  test("emits turn_started before the submitted user message", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    await session.startTurn("Order the submitted prompt.", {
      clientMessageId: "client-message-1",
    });
    await vi.advanceTimersByTimeAsync(0);
    unsubscribe();

    expect(
      events
        .slice(0, 2)
        .map((event) =>
          event.type === "timeline" ? `${event.type}:${event.item.type}` : event.type,
        ),
    ).toEqual(["turn_started", "timeline:user_message"]);
  });

  test("emits the free-write question scenario selected by prompt", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    const resultPromise = session.run("Emit synthetic questions: two free-write questions.");
    await vi.advanceTimersByTimeAsync(0);

    const permission = expectSinglePermissionRequest(events);
    expect(permission.request).toMatchObject({
      provider: "mock",
      name: "MockQuestions",
      kind: "question",
      input: {
        questions: [
          {
            question: "What is the GitHub private repo URL to push to?",
            header: "repoUrl",
            options: [],
            multiSelect: false,
          },
          {
            question: "What should the first commit message be?",
            header: "commitMessage",
            options: [],
            multiSelect: false,
          },
        ],
      },
    });

    await session.respondToPermission(permission.request.id, {
      behavior: "allow",
      updatedInput: {
        answers: {
          repoUrl: "git@github.com:user/private-repo.git",
          commitMessage: "Initialize private repo",
        },
      },
    });
    await expect(resultPromise).resolves.toMatchObject({
      sessionId: session.id,
      finalText: "Synthetic questions resolved",
      canceled: false,
    });
    unsubscribe();
  });

  test("uses one continuous assistant stream for bursty rendering measurements", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "bursty-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));

    await session.startTurn("Measure paced rendering.");
    await vi.advanceTimersByTimeAsync(0);

    const timelineItems = events.flatMap((event) =>
      event.type === "timeline" ? [event.item] : [],
    );
    expect(timelineItems.filter((item) => item.type === "assistant_message")).not.toHaveLength(0);
    expect(
      timelineItems.filter((item) => item.type === "reasoning" || item.type === "tool_call"),
    ).toEqual([]);
    await session.interrupt();
    unsubscribe();
  });

  test("emits a settled assistant Markdown image path selected by prompt", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "ten-second-stream",
    });
    const events: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((event) => events.push(event));
    const markdown = "![Fixture image](screenshots/fixture.png)";

    const resultPromise = session.run(`Emit settled assistant image Markdown: ${markdown}`);
    await vi.advanceTimersByTimeAsync(0);

    expect(
      events.flatMap((event): AgentTimelineItem[] =>
        event.type === "timeline" && event.item.type === "assistant_message" ? [event.item] : [],
      ),
    ).toEqual([
      expect.objectContaining({
        type: "assistant_message",
        text: markdown,
      }),
    ]);
    await expect(resultPromise).resolves.toMatchObject({
      sessionId: session.id,
      finalText: markdown,
      canceled: false,
    });
    unsubscribe();
  });

  test("closes each code block in two arrivals with a pause after the first backtick", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "e2e-fast-stream",
    });
    const deltas: string[] = [];
    const unsubscribe = session.subscribe((event) => {
      if (event.type === "timeline" && event.item.type === "assistant_message") {
        deltas.push(event.item.text);
      }
    });

    const resultPromise = session.run("Stream a code block with a split closing fence.");
    await vi.advanceTimersByTimeAsync(100);
    expect(deltas).toEqual([expect.stringContaining("```ts\n"), "`"]);
    // The lone backtick is all there is for most of the pause.
    await vi.advanceTimersByTimeAsync(600);
    expect(deltas.at(-1)).toBe("`");
    await vi.runAllTimersAsync();

    const finalText = deltas.join("");
    await expect(resultPromise).resolves.toMatchObject({ finalText, canceled: false });
    expect(finalText.match(/^```$/gm)).toHaveLength(2);
    expect(deltas.filter((delta) => delta === "`")).toHaveLength(2);
    unsubscribe();
  });

  test("holds one running tool call with no other activity for the requested time", async () => {
    vi.useFakeTimers();
    const client = new MockLoadTestAgentClient();
    const session = await client.createSession({
      provider: "mock",
      cwd: process.cwd(),
      model: "e2e-fast-stream",
    });
    const activity: string[] = [];
    const unsubscribe = session.subscribe((event) => {
      if (event.type !== "timeline") {
        activity.push(event.type);
      } else if (event.item.type === "tool_call") {
        activity.push(`tool_call:${event.item.status}`);
      } else {
        activity.push(event.item.type);
      }
    });

    const resultPromise = session.run("Hold a running shell tool call for 60000ms.");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(activity).toEqual(["turn_started", "user_message", "tool_call:running"]);

    await vi.advanceTimersByTimeAsync(1);
    await expect(resultPromise).resolves.toMatchObject({
      finalText: "Held command completed.",
      canceled: false,
    });
    expect(activity.slice(3, 5)).toEqual(["tool_call:completed", "assistant_message"]);
    unsubscribe();
  });

  test("agent manager coalesces adjacent assistant tokens into fewer messages", async () => {
    vi.useFakeTimers();
    const workdir = mkdtempSync(join(tmpdir(), "jagentdesk-mock-load-test-"));
    try {
      const client = new MockLoadTestAgentClient();
      const manager = new AgentManager({
        clients: { mock: client },
        idFactory: () => "00000000-0000-4000-8000-000000000001",
        logger: createTestLogger(),
      });
      const agent = await manager.createAgent(
        {
          provider: "mock",
          cwd: workdir,
          model: "ten-second-stream",
        },
        "00000000-0000-4000-8000-000000000001",
        { workspaceId: undefined },
      );

      const resultPromise = manager.runAgent(
        agent.id,
        "Stress the agent stream while terminal panes are active.",
      );
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(10_000);
      await resultPromise;

      const timeline = manager.getTimeline(agent.id);
      const assistantMessages = timeline.filter((item) => item.type === "assistant_message");
      const toolCalls = timeline.filter((item) => item.type === "tool_call");

      // The provider streams sub-word tokens; the coalescer batches them within
      // its flush window, so the timeline must contain materially fewer messages
      // than the underlying token deltas would suggest, and each message must
      // hold multiple tokens worth of text.
      expect(assistantMessages.length).toBeGreaterThan(0);
      const totalAssistantChars = assistantMessages.reduce(
        (sum, item) => sum + (item.type === "assistant_message" ? item.text.length : 0),
        0,
      );
      const avgMessageLength = totalAssistantChars / assistantMessages.length;
      expect(avgMessageLength).toBeGreaterThan(8);
      const longestMessage = assistantMessages
        .map((item) => (item.type === "assistant_message" ? item.text.length : 0))
        .reduce((max, length) => Math.max(max, length), 0);
      expect(longestMessage).toBeGreaterThan(20);

      // The cycle header is at the start of the stream. It can straddle the first
      // two messages, because the coalescer flushes the leading token of a burst
      // on its own before batching the rest.
      const assistantText = assistantMessages
        .map((item) => (item.type === "assistant_message" ? item.text : ""))
        .join("");
      expect(assistantText).toContain("## Cycle 1");

      // Tool calls land in expected order at least once.
      const runningTools = toolCalls
        .filter((item) => item.type === "tool_call" && item.status === "completed")
        .map((item) => (item.type === "tool_call" ? item.name : ""));
      expect(runningTools).toEqual(expect.arrayContaining(["read", "grep", "edit", "bash"]));
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });
});
