import { describe, expect, it } from "vitest";
import type { RemoteApprovalRule } from "@jagentdesk/protocol/remote-approvals";
import { visiblePermissionActions } from "@/agent-stream/remote-approval-actions";
import { canManageRemoteApprovals, remoteRuleRow } from "./remote-machines-model";

const NOW = new Date("2026-12-25T12:00:00Z");

function rule(extra: Partial<RemoteApprovalRule> = {}): RemoteApprovalRule {
  return {
    id: "rap_1",
    scope: { kind: "host" },
    target: { key: "device:pc", label: "Office PC" },
    createdAt_ms: NOW.getTime() - 2 * 60 * 60 * 1000,
    lastUsedAt_ms: null,
    ...extra,
  };
}

describe("Allowed machines rows (spec 15.13)", () => {
  it("shows the machine, Every chat and when it was added", () => {
    const row = remoteRuleRow(rule(), NOW);
    expect(row.title).toBe("Office PC");
    expect(row.detail).toMatch(/^Every chat · Added .+$/);
    expect(row.detail).not.toContain("Last used");
  });

  it("names the chat of an in-this-chat rule, and when it was last used", () => {
    const row = remoteRuleRow(
      rule({
        scope: { kind: "chat", agentId: "a1", title: "Fix the build" },
        lastUsedAt_ms: NOW.getTime() - 60_000,
      }),
      NOW,
    );
    expect(row.detail).toMatch(/^Fix the build · Added .+ · Last used .+$/);
  });

  it("falls back to Untitled chat", () => {
    const row = remoteRuleRow(rule({ scope: { kind: "chat", agentId: "a1", title: null } }), NOW);
    expect(row.detail.startsWith("Untitled chat · ")).toBe(true);
  });

  it("needs daemon.manage to manage the group", () => {
    expect(canManageRemoteApprovals(["daemon.read", "workspace.write"])).toBe(false);
    expect(canManageRemoteApprovals(["daemon.manage"])).toBe(true);
    expect(canManageRemoteApprovals(undefined)).toBe(true);
  });
});

describe("remote-machine card actions (ADR-0096 §4)", () => {
  const actions = [
    { id: "allow_once", label: "Allow once", behavior: "allow" as const },
    { id: "allow_chat", label: "Allow in this chat", behavior: "allow" as const },
    { id: "allow_always", label: "Always allow on Office PC", behavior: "allow" as const },
    { id: "deny", label: "Deny", behavior: "deny" as const },
  ];
  const remoteCard = { actions, metadata: { remoteApproval: { key: "device:pc", label: "PC" } } };
  const session = (permissions?: string[]) => ({
    getLastServerInfoMessage: () => ({ permissions }) as never,
  });

  it("hides Always allow from a session without daemon.manage", () => {
    expect(
      visiblePermissionActions(remoteCard, session(["workspace.write"])).map((a) => a.id),
    ).toEqual(["allow_once", "allow_chat", "deny"]);
  });

  it("keeps all four for a session with daemon.manage", () => {
    expect(visiblePermissionActions(remoteCard, session(["daemon.manage"]))).toHaveLength(4);
  });

  it("leaves a provider card with the same action id alone", () => {
    expect(visiblePermissionActions({ actions }, session(["workspace.write"]))).toHaveLength(4);
  });
});
