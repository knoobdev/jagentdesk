import { describe, expect, it } from "vitest";
import type { AgentStreamEventPayload } from "@jagentdesk/protocol/messages";
import { hydrateStreamState, hydrateStreamStateByEvents } from "./stream";

// hydrateStreamState writes through indexes; hydrateStreamStateByEvents is the event-by-event
// reducer it replaced and stays as the oracle. Both must produce the same rows for any page.

type HydrateEvents = Parameters<typeof hydrateStreamState>[0];
type HydrateOptions = Parameters<typeof hydrateStreamState>[1];

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEXTS = ["", " ", "\n", "Hello", " world", "## Step\n\n- a\n- b", "```ts\nconst a = 1;\n```"];
const TOOL_NAMES = ["Read", "Bash", "Edit", "ExitPlanMode", "TodoWrite", "update_plan", "Grep"];
const STATUSES = ["running", "completed", "failed", "canceled"] as const;
const LIFECYCLE = [
  "turn_started",
  "turn_completed",
  "turn_failed",
  "turn_canceled",
  "thread_started",
  "permission_requested",
  "permission_resolved",
  "attention_required",
] as const;

type Rand = () => number;
const pickFrom =
  (rand: Rand) =>
  <T>(values: readonly T[]): T =>
    values[Math.floor(rand() * values.length)]!;

function randomToolCall(rand: Rand): Record<string, unknown> {
  const pick = pickFrom(rand);
  const status = pick(STATUSES);
  return {
    type: "tool_call",
    callId: pick(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"]),
    name: pick(TOOL_NAMES),
    status,
    detail: pick([
      { type: "read", filePath: `/repo/${pick(["a", "b"])}.ts` },
      { type: "shell", command: "npm test", output: pick(TEXTS) },
      {
        type: "unknown",
        input: { todos: [{ content: "write it", status: "in_progress", activeForm: "Writing" }] },
        output: null,
      },
      { type: "unknown", input: { plan: [{ step: "plan it", status: "pending" }] }, output: null },
    ]),
    error: status === "failed" && rand() < 0.7 ? { message: "boom" } : null,
    ...(rand() < 0.2 ? { metadata: { attempt: Math.floor(rand() * 3) } } : {}),
  };
}

function randomUserMessage(rand: Rand): Record<string, unknown> {
  const pick = pickFrom(rand);
  const clientMessageId = rand() < 0.4 ? pick(["cm1", "cm2", "cm3"]) : undefined;
  const messageId = rand() < 0.5 ? pick(["u1", "u2"]) : undefined;
  return {
    type: "user_message",
    text: pick(TEXTS),
    ...(messageId ? { messageId } : {}),
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}

function randomRareItem(rand: Rand): Record<string, unknown> {
  const pick = pickFrom(rand);
  return pick([
    { type: "todo", items: [{ text: "a", completed: rand() < 0.5 }] },
    { type: "error", message: pick(["bad", "worse"]) },
    { type: "notification", level: pick(["info", "error"]), message: "note" },
    { type: "compaction", status: pick(["loading", "completed"]), trigger: "auto", preTokens: 10 },
    {
      type: "plugin",
      pluginId: "memory",
      id: pick(["p1", "p2"]),
      kind: "card",
      version: 1,
      data: {},
    },
  ]);
}

function randomEvent(rand: Rand, provider: string, turnId: string | undefined) {
  const pick = pickFrom(rand);
  const roll = rand();
  if (roll >= 0.83 && roll < 0.9) {
    return { type: pick(LIFECYCLE), provider, turnId } as unknown as AgentStreamEventPayload;
  }
  let item: Record<string, unknown>;
  if (roll < 0.25) {
    const messageId = rand() < 0.6 ? pick(["m1", "m2", "m3"]) : undefined;
    item = { type: "assistant_message", text: pick(TEXTS), ...(messageId ? { messageId } : {}) };
  } else if (roll < 0.4) {
    item = { type: "reasoning", text: pick(TEXTS) };
  } else if (roll < 0.75) {
    item = randomToolCall(rand);
  } else if (roll < 0.83) {
    item = randomUserMessage(rand);
  } else {
    item = randomRareItem(rand);
  }
  return { type: "timeline", provider, turnId, item } as AgentStreamEventPayload;
}

function randomPage(
  seed: number,
  count: number,
): { events: HydrateEvents; options: HydrateOptions } {
  const rand = mulberry32(seed);
  const events: HydrateEvents = [];
  let turn = 1;
  let time = 1_000;
  for (let index = 0; index < count; index += 1) {
    if (rand() < 0.05) turn += 1;
    const turnNumber = rand() < 0.15 ? Math.max(1, turn - 1) : turn;
    const turnId = rand() < 0.1 ? undefined : `turn-${turnNumber}`;
    const provider = rand() < 0.7 ? "claude" : "codex";
    // Repeated timestamps exercise id collisions.
    if (rand() >= 0.2) time += 1;
    const timelineCursor = rand() < 0.8 ? { epoch: "epoch-1", seq: index + 1 } : undefined;
    const event = randomEvent(rand, provider, turnId);
    events.push({ event, timestamp: new Date(time), timelineCursor, turnId });
  }
  const options: HydrateOptions = {
    ...(rand() < 0.5 ? { source: "canonical" as const } : {}),
    ...(rand() < 0.3 ? { reservedItemIds: new Set(["m1", "m2"]) } : {}),
  };
  return { events, options };
}

function linearPageItem(index: number): Record<string, unknown> {
  if (index % 4 === 0) {
    return { type: "assistant_message", text: `step ${index}`, messageId: `m${index}` };
  }
  if (index % 4 === 1) return { type: "reasoning", text: `thinking ${index}` };
  return {
    type: "tool_call",
    callId: `call-${index >> 1}`,
    name: "Bash",
    status: index % 4 === 2 ? "running" : "completed",
    detail: { type: "shell", command: "ls", output: "out" },
    error: null,
  };
}

/** Every fourth event is one the indexes cannot take, so it goes through the reducer. */
function reducerHeavyPageItem(index: number): Record<string, unknown> {
  if (index % 4 !== 3) return linearPageItem(index);
  const kind = (index >> 2) % 3;
  if (kind === 0) return { type: "todo", items: [{ text: `task ${index}`, completed: false }] };
  if (kind === 1) {
    return {
      type: "plugin",
      pluginId: "memory",
      id: `p${index}`,
      kind: "card",
      version: 1,
      data: {},
    };
  }
  return { type: "user_message", text: `question ${index}`, messageId: `u${index}` };
}

function bestOfThree(run: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const startedAt = performance.now();
    run();
    best = Math.min(best, performance.now() - startedAt);
  }
  return best;
}

function timeline(item: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { type: "timeline", provider: "claude", item, ...extra } as AgentStreamEventPayload;
}

describe("hydrateStreamState matches the event-by-event reducer", () => {
  it("on 400 random pages", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const { events, options } = randomPage(seed, 40 + (seed % 7) * 30);
      const expected = hydrateStreamStateByEvents(events, options);
      const actual = hydrateStreamState(events, options);
      expect(actual, `seed ${seed}`).toEqual(expected);
    }
  });

  it("on a reply that a tool call interrupted under one message id (v0.15.0 duplicate rows)", () => {
    const events: HydrateEvents = [
      {
        event: timeline({ type: "assistant_message", text: "before", messageId: "m" }),
        timestamp: new Date(1),
      },
      {
        event: timeline({
          type: "tool_call",
          callId: "read-1",
          name: "Read",
          status: "completed",
          detail: { type: "read", filePath: "/a.ts" },
          error: null,
        }),
        timestamp: new Date(2),
      },
      {
        event: timeline({ type: "assistant_message", text: "after", messageId: "m" }),
        timestamp: new Date(3),
      },
      {
        event: timeline({ type: "assistant_message", text: " more", messageId: "m" }),
        timestamp: new Date(3),
      },
    ];
    for (const options of [
      undefined,
      { source: "canonical" as const },
      { reservedItemIds: new Set(["m"]) },
    ]) {
      const actual = hydrateStreamState(events, options);
      expect(actual).toEqual(hydrateStreamStateByEvents(events, options));
      expect(new Set(actual.map((row) => row.id)).size).toBe(actual.length);
    }
  });

  it("on thinking that continues across chunks and turns (2f8a73e12a)", () => {
    const events: HydrateEvents = [
      {
        event: timeline({ type: "reasoning", text: "Thinking" }, { turnId: "t1" }),
        timestamp: new Date(1),
      },
      {
        event: timeline({ type: "reasoning", text: " more" }, { turnId: "t1" }),
        timestamp: new Date(2),
      },
      {
        event: timeline({ type: "reasoning", text: " " }, { turnId: "t1" }),
        timestamp: new Date(3),
      },
      {
        event: timeline({ type: "reasoning", text: "Next turn" }, { turnId: "t2" }),
        timestamp: new Date(4),
      },
      {
        event: {
          type: "turn_started",
          provider: "claude",
          turnId: "t2",
        } as AgentStreamEventPayload,
        timestamp: new Date(5),
      },
      {
        event: timeline({ type: "reasoning", text: "again" }, { turnId: "t2" }),
        timestamp: new Date(6),
      },
      {
        event: timeline({ type: "assistant_message", text: "Answer" }, { turnId: "t2" }),
        timestamp: new Date(7),
      },
      {
        event: timeline({ type: "reasoning", text: "trailing" }, { turnId: "t2" }),
        timestamp: new Date(8),
      },
    ];
    expect(hydrateStreamState(events)).toEqual(hydrateStreamStateByEvents(events));
  });

  it("on rows the reducer appended whose ids later rows must not reuse", () => {
    // User, task-list and plugin rows go through the reducer; the assistant rows after them take
    // the indexed path and must still see those ids when they pick their own.
    for (const first of [
      { type: "user_message", text: "hi", messageId: "m1" },
      { type: "plugin", pluginId: "memory", id: "m1", kind: "card", version: 1, data: {} },
    ]) {
      const events: HydrateEvents = [
        {
          event: timeline({ type: "user_message", text: "start", messageId: "u0" }),
          timestamp: new Date(1),
        },
        { event: timeline(first), timestamp: new Date(2) },
        {
          event: timeline({ type: "assistant_message", text: "reply", messageId: "m1" }),
          timestamp: new Date(3),
        },
        {
          event: timeline({ type: "assistant_message", text: "more", messageId: "m1" }),
          timestamp: new Date(3),
        },
      ];
      expect(hydrateStreamState(events), first.type).toEqual(hydrateStreamStateByEvents(events));
    }
  });

  it("hydrates a 40,000-row page in linear time", () => {
    const events: HydrateEvents = [];
    for (let index = 0; index < 40_000; index += 1) {
      const item = linearPageItem(index);
      events.push({
        event: timeline(item, { turnId: `turn-${Math.floor(index / 5_000)}` }),
        timestamp: new Date(index),
        timelineCursor: { epoch: "e", seq: index + 1 },
      });
    }
    const startedAt = performance.now();
    const rows = hydrateStreamState(events);
    const elapsed = performance.now() - startedAt;
    expect(rows.length).toBe(30_000);
    // The event-by-event reducer needs tens of seconds here; linear hydration well under one.
    expect(elapsed).toBeLessThan(3_000);
  });

  it("hydrates a page where every fourth event takes the reducer no slower than the reducer", () => {
    const events: HydrateEvents = [];
    for (let index = 0; index < 5_000; index += 1) {
      events.push({
        event: timeline(reducerHeavyPageItem(index), { turnId: "turn-1" }),
        timestamp: new Date(index),
        timelineCursor: { epoch: "e", seq: index + 1 },
      });
    }
    // Both in one run, best of three, so machine load does not decide.
    let indexedRows: unknown;
    let byEventsRows: unknown;
    const indexed = bestOfThree(() => {
      indexedRows = hydrateStreamState(events);
    });
    const byEvents = bestOfThree(() => {
      byEventsRows = hydrateStreamStateByEvents(events);
    });
    expect(indexedRows).toEqual(byEventsRows);
    expect(indexed).toBeLessThanOrEqual(byEvents);
  }, 30_000);
});
