import { describe, expect, it, vi } from "vitest";
import * as generated from "@jagentdesk/protocol/generated/validation/ws-outbound.aot";
import * as shim from "./ws-outbound-zod-validator";

// Phones run `validateWSOutboundMessage` with metro.config.cjs swapping the generated module for
// the shim. Run that exact path here: the generated module is replaced by the shim for the
// validator only (the `generated` import above is the real module, read before the mock applies to
// the dynamic import below).
vi.mock("@jagentdesk/protocol/generated/validation/ws-outbound.aot", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const native = await import("./ws-outbound-zod-validator");
  globalThis.__realWsOutboundAot = real;
  return native;
});

declare global {
  // eslint-disable-next-line no-var
  var __realWsOutboundAot: Record<string, unknown> | undefined;
}

describe("native (Hermes) ws-outbound validator path", () => {
  it("exports every name the generated module exports", async () => {
    await import("@jagentdesk/protocol/validation/ws-outbound");
    const realExports = Object.keys(globalThis.__realWsOutboundAot ?? generated).filter(
      (name) => name === "WSOutboundEnvelope" || name === "SessionOutboundMessageValidators",
    );
    expect(realExports.sort()).toEqual(["SessionOutboundMessageValidators", "WSOutboundEnvelope"]);
    for (const name of realExports) expect(shim).toHaveProperty(name);
    const realTags = Object.keys(
      (globalThis.__realWsOutboundAot ?? generated).SessionOutboundMessageValidators as object,
    ).sort();
    expect(Object.keys(shim.SessionOutboundMessageValidators).sort()).toEqual(realTags);
  });

  it("accepts the relay/tailnet challenge and session messages through validateWSOutboundMessage", async () => {
    const { validateWSOutboundMessage } =
      await import("@jagentdesk/protocol/validation/ws-outbound");
    const challenge = validateWSOutboundMessage({ type: "challenge", nonce: "bm9uY2U" });
    expect(challenge.success).toBe(true);
    expect(validateWSOutboundMessage({ type: "pong" }).success).toBe(true);
    const session = validateWSOutboundMessage({
      type: "session",
      message: {
        type: "jira.connections.list.response",
        payload: { requestId: "r1", connections: [], error: null },
      },
    });
    expect(session.success).toBe(true);
    expect(
      validateWSOutboundMessage({
        type: "session",
        message: { type: "not-a-real-message", payload: {} },
      }).success,
    ).toBe(false);
  });

  it("accepts a full agent.ledger.get.response, durable fields included, without dropping fields", async () => {
    const { validateWSOutboundMessage } =
      await import("@jagentdesk/protocol/validation/ws-outbound");
    const note = (id: string, seq: number) => ({
      id,
      text: `note ${id}`,
      seq,
      at: "2026-11-29T10:00:00Z",
    });
    const ledger = {
      markdown: "# Session ledger — agent",
      goal: note("g", 1),
      decisions: Array.from({ length: 12 }, (_, index) => note(`d${index}`, index)),
      openItems: Array.from({ length: 5 }, (_, index) => ({
        ...note(`o${index}`, index),
        closedSeq: index === 0 ? 9 : null,
        closedAt: index === 0 ? "2026-11-29T11:00:00Z" : null,
      })),
      nextStep: note("n", 20),
      handoffs: [],
      providerSessions: [
        {
          provider: "claude",
          model: null,
          sessionId: "s1",
          turns: 40,
          lastUsedAt: "2026-11-29T12:00:00Z",
          current: true,
        },
      ],
      compactions: [
        {
          id: "c1",
          at: "2026-11-29T09:00:00Z",
          provider: "claude",
          trigger: "auto",
          preTokens: 160000,
          postTokens: 20000,
          inferred: false,
          summary: "Summary",
        },
        {
          id: "c2",
          at: "2026-11-29T10:00:00Z",
          provider: "claude",
          trigger: null,
          preTokens: null,
          postTokens: null,
          inferred: true,
          summary: null,
        },
      ],
      regroundings: [
        {
          id: "r1",
          at: "2026-11-29T10:01:00Z",
          compactionId: "c2",
          text: "Re-grounding",
          estimatedTokens: 300,
        },
      ],
    };
    const message = {
      type: "agent.ledger.get.response",
      payload: { requestId: "r1", agentId: "a1", ledger, error: null },
    };
    const result = validateWSOutboundMessage({ type: "session", message });
    expect(result.success).toBe(true);
    expect(result.success && result.data).toEqual({ type: "session", message });
  });
});

describe("native (Hermes) path reads messages from a newer daemon", () => {
  const entry = (seq: number, item: Record<string, unknown>) => ({
    provider: "claude",
    item,
    timestamp: "2026-11-29T00:00:00.000Z",
    seqStart: seq,
    seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }],
    collapsed: [],
  });
  const page = (entries: unknown[]) => ({
    type: "session",
    message: {
      type: "fetch_agent_timeline_response",
      payload: {
        requestId: "request-1",
        agentId: "agent-1",
        agent: null,
        direction: "tail",
        projection: "projected",
        epoch: "epoch-1",
        reset: false,
        staleCursor: false,
        gap: false,
        window: { minSeq: 1, maxSeq: 3, nextSeq: 4 },
        startCursor: null,
        endCursor: null,
        hasOlder: false,
        hasNewer: false,
        entries,
        error: null,
        // A field this client has never heard of.
        cacheHint: "from a newer daemon",
      },
    },
  });

  it("keeps the message, ignores the unknown field and skips the unknown list item", async () => {
    const { validateWSOutboundMessage } =
      await import("@jagentdesk/protocol/validation/ws-outbound");
    const before = entry(1, { type: "assistant_message", text: "Before" });
    const after = entry(3, { type: "assistant_message", text: "After" });

    const result = validateWSOutboundMessage(
      page([before, entry(2, { type: "hologram", frames: 3 }), after]),
    );

    expect(result.success).toBe(true);
    if (!result.success || result.data.type !== "session") throw new Error("expected a session");
    const message = result.data.message;
    if (message.type !== "fetch_agent_timeline_response") throw new Error(message.type);
    expect(message.payload.entries).toEqual([before, after]);
    expect(result.skipped).toEqual([["message", "payload", "entries", 1]]);
  });

  it("still rejects a known item that is missing a required field", async () => {
    const { validateWSOutboundMessage } =
      await import("@jagentdesk/protocol/validation/ws-outbound");

    const result = validateWSOutboundMessage(page([entry(1, { type: "assistant_message" })]));

    expect(result).toMatchObject({ success: false, unknownVariant: false });
  });
});
