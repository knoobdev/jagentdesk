import { describe, expect, it } from "vitest";
import { WSOutboundMessageSchema } from "@jagentdesk/protocol/messages";
import { validateWSOutboundMessage } from "@jagentdesk/protocol/validation/ws-outbound";

// Phones validate with zod alone (the shim has no generated validators). The desktop path, with
// generated validators for the hot messages, must accept and reject exactly what zod does, with
// the same declared fields.
const samples: unknown[] = [
  { type: "pong", payload: {} },
  {
    type: "session",
    message: {
      type: "jira.connections.list.response",
      payload: { requestId: "r1", connections: [] },
    },
  },
  { type: "session", message: { type: "not-a-real-message", payload: {} } },
  { type: "session", message: { type: "agent.spec_mode.state", payload: { agentId: 1 } } },
  {
    type: "session",
    message: {
      type: "agent_stream",
      payload: {
        agentId: "agent-1",
        timestamp: "2026-07-22T18:00:00.000Z",
        event: { type: "turn_started", provider: "claude" },
      },
    },
  },
  { type: "session", message: { type: "agent_stream", payload: { agentId: 1 } } },
  { type: "session", message: [] },
  { nope: true },
  null,
];

describe("phone (zod) and desktop (generated) ws-outbound validation", () => {
  it.each(samples.map((sample, index) => [index, sample]))(
    "sample %i matches zod",
    (_index, sample) => {
      const aot = validateWSOutboundMessage(sample);
      const shim = WSOutboundMessageSchema.safeParse(sample);
      expect(shim.success).toBe(aot.success);
      // zod strips keys the schema does not declare; zod-aot passes them through. Every declared
      // field (including defaults) must match.
      if (aot.success && shim.success) expect(aot.data).toMatchObject(shim.data as object);
    },
  );

  it("accepts at least one real message", () => {
    expect(samples.some((sample) => WSOutboundMessageSchema.safeParse(sample).success)).toBe(true);
  });
});
