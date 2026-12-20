import { describe, expect, it } from "vitest";
import {
  buildAgentAttentionNotificationPayload,
  buildFailoverAttentionNotificationPayload,
  findLatestAssistantMessageFromTimeline,
  findLatestPermissionRequest,
  legacyAttentionNotificationPayload,
  legacyAttentionReason,
} from "./agent-attention-notification.js";

describe("buildAgentAttentionNotificationPayload", () => {
  it("carries the workspace needed to open a cold agent destination", () => {
    const payload = buildAgentAttentionNotificationPayload({
      reason: "finished",
      serverId: "srv-1",
      workspaceId: "workspace-1",
      agentId: "agent-1",
    });

    expect(payload.data).toEqual({
      serverId: "srv-1",
      workspaceId: "workspace-1",
      agentId: "agent-1",
      reason: "finished",
    });
  });

  it("keeps finished push notifications content-light", () => {
    const payload = buildAgentAttentionNotificationPayload({
      reason: "finished",
      serverId: "srv-1",
      workspaceId: "workspace-1",
      agentId: "agent-1",
      assistantMessage: "**Done**. Updated `README.md` and [link](https://example.com).",
    });

    expect(payload).toEqual({
      title: "Agent finished",
      body: "Finished working.",
      data: {
        serverId: "srv-1",
        workspaceId: "workspace-1",
        agentId: "agent-1",
        reason: "finished",
      },
    });
  });

  it("keeps permission push notifications content-light", () => {
    const payload = buildAgentAttentionNotificationPayload({
      reason: "permission",
      serverId: "srv-2",
      workspaceId: "workspace-2",
      agentId: "agent-2",
      permissionRequest: {
        id: "perm-1",
        provider: "claude",
        name: "exec",
        kind: "tool",
        title: "**Approve command**",
        description: "Run `git push`",
      },
    });

    expect(payload).toEqual({
      title: "Agent needs permission",
      body: "Permission requested.",
      data: {
        serverId: "srv-2",
        workspaceId: "workspace-2",
        agentId: "agent-2",
        reason: "permission",
      },
    });
  });

  it("uses error-specific defaults when reason is error", () => {
    const payload = buildAgentAttentionNotificationPayload({
      reason: "error",
      serverId: "srv-3",
      workspaceId: "workspace-3",
      agentId: "agent-3",
    });

    expect(payload).toEqual({
      title: "Agent needs attention",
      body: "Encountered an error.",
      data: {
        serverId: "srv-3",
        workspaceId: "workspace-3",
        agentId: "agent-3",
        reason: "error",
      },
    });
  });
});

describe("findLatestAssistantMessageFromTimeline", () => {
  it("joins the latest contiguous assistant chunks", () => {
    expect(
      findLatestAssistantMessageFromTimeline([
        { type: "user_message", text: "start" },
        { type: "assistant_message", text: "Part " },
        { type: "assistant_message", text: "one" },
        { type: "reasoning", text: "thinking..." },
        { type: "assistant_message", text: "Done " },
        { type: "assistant_message", text: "now" },
      ]),
    ).toBe("Done now");
  });
});

describe("findLatestPermissionRequest", () => {
  it("returns the most recently inserted request", () => {
    const pending = new Map([
      ["first", { id: "first", provider: "claude", name: "a", kind: "tool" } as const],
      ["second", { id: "second", provider: "claude", name: "b", kind: "tool" } as const],
    ]);

    expect(findLatestPermissionRequest(pending)?.id).toBe("second");
  });
});

describe("buildFailoverAttentionNotificationPayload", () => {
  const base = { serverId: "srv", workspaceId: "wks_1", agentId: "agent_1" };

  it("a switched failover names the provider that hit the limit and the target", () => {
    expect(
      buildFailoverAttentionNotificationPayload({
        event: { kind: "switched", fromProvider: "Claude", toProvider: "Codex", model: "gpt-5" },
        agentTitle: "Ship release",
        ...base,
      }),
    ).toEqual({
      title: "Claude hit its usage limit",
      body: "Ship release switched to Codex · gpt-5",
      data: { ...base, reason: "failover" },
    });
  });

  it("a waiting stop asks whether to continue with the next provider", () => {
    expect(
      buildFailoverAttentionNotificationPayload({
        event: { kind: "waiting", fromProvider: "Claude", nextProvider: "Codex" },
        agentTitle: null,
        ...base,
      }),
    ).toEqual({
      title: "Claude hit its usage limit",
      body: "Your agent is waiting — continue with Codex?",
      data: { ...base, reason: "failover" },
    });
  });

  it("an exhausted order says no provider can take over", () => {
    expect(
      buildFailoverAttentionNotificationPayload({
        event: { kind: "no_provider_left", fromProvider: "Claude" },
        agentTitle: "Ship release",
        ...base,
      }),
    ).toEqual({
      title: "No provider left for Ship release",
      body: "Claude hit its usage limit and no other provider can take over.",
      data: { ...base, reason: "failover" },
    });
  });

  it("a usage-limit rollover (spec 49 §5 trigger 1) names the agent and the rollover", () => {
    expect(
      buildFailoverAttentionNotificationPayload({
        event: { kind: "rolled_over", fromProvider: "Claude" },
        agentTitle: "Ship release",
        ...base,
      }),
    ).toEqual({
      title: "Ship release hit its usage limit",
      body: "Rolled over to a fresh session",
      data: { ...base, reason: "failover" },
    });
  });
});

describe("legacyAttentionNotificationPayload", () => {
  it("maps a failover payload to the reason error, keeping title and body", () => {
    const payload = buildFailoverAttentionNotificationPayload({
      event: { kind: "switched", fromProvider: "Claude", toProvider: "Codex", model: null },
      agentTitle: "Ship release",
      serverId: "srv",
      workspaceId: "wks_1",
      agentId: "agent_1",
    });
    expect(legacyAttentionNotificationPayload(payload)).toEqual({
      ...payload,
      data: { ...payload.data, reason: "error" },
    });
    expect(legacyAttentionReason("failover")).toBe("error");
    expect(legacyAttentionReason("finished")).toBe("finished");
  });

  it("leaves every other payload untouched", () => {
    const payload = buildAgentAttentionNotificationPayload({
      reason: "finished",
      serverId: "srv",
      workspaceId: "wks_1",
      agentId: "agent_1",
    });
    expect(legacyAttentionNotificationPayload(payload)).toBe(payload);
  });
});
