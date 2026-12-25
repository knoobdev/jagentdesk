import { describe, expect, test } from "vitest";

import { SessionInboundMessageSchema, SessionOutboundMessageSchema } from "./messages.js";

// Spec 07.5.12 / ADR-0096: the remote.approvals.* RPCs ride the session envelope.
const rule = {
  id: "rap_1",
  scope: { kind: "chat", agentId: "agent-1", title: null },
  target: { key: "ssh:srv_1", label: "Build box" },
  createdAt_ms: 1,
  lastUsedAt_ms: null,
};

describe("remote.approvals messages", () => {
  test("parses the three requests", () => {
    for (const message of [
      { type: "remote.approvals.list.request", requestId: "r1", observe: true },
      { type: "remote.approvals.set_bypass.request", requestId: "r2", bypass: true },
      { type: "remote.approvals.remove.request", requestId: "r3", ruleId: "rap_1" },
    ])
      expect(SessionInboundMessageSchema.parse(message)).toEqual(message);
  });

  test("parses the list response and the full-state push", () => {
    const list = {
      type: "remote.approvals.list.response",
      payload: { requestId: "r1", bypass: false, rules: [rule], subscriptionId: "s1" },
    };
    const changed = {
      type: "remote.approvals.changed",
      payload: {
        subscriptionId: "s1",
        bypass: true,
        rules: [{ ...rule, scope: { kind: "host" } }],
      },
    };
    expect(SessionOutboundMessageSchema.parse(list)).toEqual(list);
    expect(SessionOutboundMessageSchema.parse(changed)).toEqual(changed);
  });

  test("an old client's permission answer without an action id still parses", () => {
    const answer = {
      type: "agent_permission_response",
      agentId: "agent-1",
      requestId: "p1",
      response: { behavior: "allow" },
    };
    expect(SessionInboundMessageSchema.parse(answer)).toEqual(answer);
  });
});
