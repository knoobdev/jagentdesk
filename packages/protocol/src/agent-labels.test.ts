import { describe, expect, test } from "vitest";
import {
  getLocalParentAgentId,
  getParentAgentIdFromLabels,
  getRemoteParentServerId,
  isDelegatedAgent,
  isSubagentOnHost,
  PARENT_AGENT_ID_LABEL,
  parentAddressLabels,
} from "./agent-labels.js";

describe("agent label policy", () => {
  test("treats a non-empty parent agent label as delegation", () => {
    const labels = { [PARENT_AGENT_ID_LABEL]: " parent-agent \n" };

    expect(getParentAgentIdFromLabels(labels)).toBe("parent-agent");
    expect(isDelegatedAgent({ labels })).toBe(true);
  });

  test("ignores missing, empty, and non-string parent agent labels", () => {
    expect(isDelegatedAgent({ labels: {} })).toBe(false);
    expect(isDelegatedAgent({ labels: { [PARENT_AGENT_ID_LABEL]: "   " } })).toBe(false);
    expect(isDelegatedAgent({ labels: { [PARENT_AGENT_ID_LABEL]: 42 } })).toBe(false);
  });
});

describe("subagent on this host (spec 39.4)", () => {
  const here = "srv_b";
  const sameHostChild = { [PARENT_AGENT_ID_LABEL]: "parent" };
  const remoteChild = parentAddressLabels({ serverId: "srv_a", agentId: "parent" });
  const labelledHere = parentAddressLabels({ serverId: here, agentId: "parent" });

  test("a child whose parent runs here is a subagent here", () => {
    expect(isSubagentOnHost({ labels: sameHostChild }, here)).toBe(true);
    expect(isSubagentOnHost({ labels: labelledHere }, here)).toBe(true);
    expect(getLocalParentAgentId(labelledHere, here)).toBe("parent");
    expect(getRemoteParentServerId(labelledHere, here)).toBeNull();
  });

  test("a child created from another host is a root agent here", () => {
    expect(isDelegatedAgent({ labels: remoteChild })).toBe(true);
    expect(isSubagentOnHost({ labels: remoteChild }, here)).toBe(false);
    expect(getLocalParentAgentId(remoteChild, here)).toBeNull();
    expect(getRemoteParentServerId(remoteChild, here)).toBe("srv_a");
  });

  test("an agent without a parent is a root agent", () => {
    expect(isSubagentOnHost({ labels: {} }, here)).toBe(false);
    expect(getRemoteParentServerId({}, here)).toBeNull();
  });
});
