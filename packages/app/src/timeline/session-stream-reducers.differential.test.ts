import { describe, expect, it, vi } from "vitest";
import type { StreamItem } from "@/types/stream";

// processTimelineResponse once with the indexed hydration and once with the event-by-event
// reducer it replaced (the oracle), on pages over live state: a streaming head, optimistic user
// rows, an epoch change, older and newer pages. The results must be equal.
const hydration = vi.hoisted(() => ({ useOracle: false }));
vi.mock("@/types/stream", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/types/stream")>();
  return {
    ...actual,
    hydrateStreamState: (...args: Parameters<typeof actual.hydrateStreamState>) =>
      hydration.useOracle
        ? actual.hydrateStreamStateByEvents(...args)
        : actual.hydrateStreamState(...args),
  };
});

const { processTimelineResponse } = await import("./session-stream-reducers");
const { createUserMessage } = await import("@/types/stream");
type Input = Parameters<typeof processTimelineResponse>[0];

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

const TEXTS = ["", " ", "Hello", " world", "## Step\n\n- a"];

function randomInput(seed: number): Input {
  const rand = mulberry32(seed);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(rand() * values.length)]!;
  const chance = (p: number) => rand() < p;
  const startSeq = 1 + Math.floor(rand() * 50);
  const count = 10 + Math.floor(rand() * 80);
  const entries: Input["payload"]["entries"] = [];
  let turn = 1;
  for (let offset = 0; offset < count; offset += 1) {
    const seq = startSeq + offset;
    if (chance(0.06)) turn += 1;
    const roll = rand();
    let item: Record<string, unknown>;
    if (roll < 0.3) {
      item = {
        type: "assistant_message",
        text: pick(TEXTS),
        ...(chance(0.6) ? { messageId: pick(["m1", "m2", "m3"]) } : {}),
      };
    } else if (roll < 0.45) {
      item = { type: "reasoning", text: pick(TEXTS) };
    } else if (roll < 0.85) {
      const status = pick(["running", "completed", "failed", "canceled"]);
      item = {
        type: "tool_call",
        callId: pick(["c1", "c2", "c3", "c4", "c5"]),
        name: pick(["Read", "Bash", "TodoWrite"]),
        status,
        detail: pick([
          { type: "read", filePath: "/repo/a.ts" },
          { type: "shell", command: "ls", output: pick(TEXTS) },
        ]),
        error: status === "failed" ? { message: "boom" } : null,
      };
    } else if (roll < 0.95) {
      item = {
        type: "user_message",
        text: pick(TEXTS.slice(2)),
        messageId: `u${seq}`,
        ...(chance(0.5) ? { clientMessageId: pick(["cm1", "cm2"]) } : {}),
      };
    } else {
      item = pick([
        { type: "error", message: "bad" },
        {
          type: "compaction",
          status: pick(["loading", "completed"]),
          trigger: "auto",
          preTokens: 1,
        },
      ]);
    }
    entries.push({
      seqStart: seq,
      seqEnd: seq,
      provider: "claude",
      ...(chance(0.9) ? { turnId: `turn-${turn}` } : {}),
      item,
      timestamp: new Date(1_000 + seq).toISOString(),
    });
  }

  // Live state the page lands on: optimistic user rows, a streaming reply or thought.
  const currentTail: StreamItem[] = [];
  const currentHead: StreamItem[] = [];
  if (chance(0.5)) {
    currentTail.push(
      createUserMessage({
        id: "cm1",
        clientMessageId: "cm1",
        text: "Hello",
        timestamp: new Date(900),
      }),
    );
  }
  if (chance(0.4)) {
    currentHead.push({
      kind: "assistant_message",
      id: pick(["m1", "m3", "live"]),
      messageId: pick(["m1", "m3"]),
      text: "streaming",
      timestamp: new Date(5_000),
      timelineCursor: { epoch: "epoch-1", seq: startSeq + count + 1 },
    });
  }
  if (chance(0.2)) {
    currentHead.push({
      kind: "thought",
      id: "live-thought",
      text: "thinking",
      status: "loading",
      timestamp: new Date(5_001),
      timelineCursor: { epoch: "epoch-1", seq: startSeq + count + 2 },
    });
  }
  const direction = pick(["tail", "after", "before"] as const);
  const epoch = chance(0.15) ? "epoch-2" : "epoch-1";
  return {
    payload: {
      agentId: "agent-1",
      direction,
      projection: "projected",
      reset: chance(0.2),
      epoch,
      window: { minSeq: 1, maxSeq: startSeq + count, nextSeq: startSeq + count + 1 },
      startCursor: { seq: startSeq },
      endCursor: { seq: startSeq + count - 1 },
      entries,
      error: null,
      hasNewer: chance(0.2),
      hasOlder: chance(0.5),
    },
    currentTail,
    currentHead,
    currentCursor: chance(0.5)
      ? { epoch: "epoch-1", startSeq: Math.max(1, startSeq - 5), endSeq: startSeq + 3 }
      : undefined,
    isInitializing: chance(0.5),
    hasActiveInitDeferred: chance(0.5),
    initRequestDirection: pick(["tail", "after"] as const),
    sendingClientMessageIds: chance(0.3) ? ["cm1"] : [],
  };
}

function run(input: Input, useOracle: boolean) {
  hydration.useOracle = useOracle;
  try {
    return processTimelineResponse(input);
  } finally {
    hydration.useOracle = false;
  }
}

describe("processTimelineResponse with indexed hydration", () => {
  it("matches the event-by-event reducer on 300 random pages over live state", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const input = randomInput(seed);
      expect(run(input, false), `seed ${seed}`).toEqual(run(input, true));
    }
  });

  it("matches it when a live continuation shares the page's message id (v0.15.0 duplicate rows)", () => {
    const messageId = "assistant-with-steer";
    const input: Input = {
      payload: {
        agentId: "agent-1",
        direction: "tail",
        projection: "projected",
        reset: false,
        epoch: "epoch-1",
        window: { minSeq: 1, maxSeq: 101, nextSeq: 102 },
        startCursor: { seq: 99 },
        endCursor: { seq: 101 },
        entries: [
          {
            seqStart: 100,
            seqEnd: 100,
            provider: "claude",
            item: { type: "assistant_message", text: "before the message", messageId },
            timestamp: new Date(1100).toISOString(),
          },
          {
            seqStart: 101,
            seqEnd: 101,
            provider: "claude",
            item: {
              type: "tool_call",
              callId: "between",
              name: "Read",
              status: "completed",
              detail: { type: "read", filePath: "/tmp/example.ts" },
              error: null,
            },
            timestamp: new Date(1101).toISOString(),
          },
        ],
        error: null,
        hasNewer: false,
        hasOlder: false,
      },
      currentTail: [],
      currentHead: [
        {
          kind: "assistant_message",
          id: messageId,
          messageId,
          text: "after the message",
          timestamp: new Date(2102),
          timelineCursor: { epoch: "epoch-1", seq: 102 },
        },
      ],
      currentCursor: undefined,
      isInitializing: true,
      hasActiveInitDeferred: true,
      initRequestDirection: "tail",
      sendingClientMessageIds: [],
    };
    const result = run(input, false);
    expect(result).toEqual(run(input, true));
    const rows = [...result.tail, ...result.head];
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });
});
