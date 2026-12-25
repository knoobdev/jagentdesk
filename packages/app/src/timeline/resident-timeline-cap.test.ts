import { afterEach, expect, test } from "vitest";
import { selectAgentTimelineState, useSessionStore } from "@/stores/session-store";
import {
  createTimelineReplica,
  createViewedTimelineOwner,
  RESIDENT_HIDDEN_TIMELINE_CAP,
  RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET,
} from "./viewed-timeline-sync";

const SERVER_ID = "resident-timeline-cap-host";
const STARTED_AT = new Date("2026-12-02T10:00:00.000Z");

afterEach(() => useSessionStore.getState().clearSession(SERVER_ID));

function seedTimeline(agentId: string, text = `reply of ${agentId}`) {
  useSessionStore.getState().applyAgentTimelineResponseState(SERVER_ID, agentId, {
    items: [
      {
        kind: "assistant_message",
        id: `${agentId}-reply`,
        text,
        timestamp: STARTED_AT,
        timelineCursor: { epoch: "epoch-1", seq: 3 },
      },
    ],
    head: [],
    range: { epoch: "epoch-1", startSeq: 1, endSeq: 3 },
    older: "available",
    newer: false,
    synchronized: true,
    acknowledgedClientMessageIds: [],
  });
}

function timelineStatus(agentId: string) {
  return selectAgentTimelineState(useSessionStore.getState().sessions[SERVER_ID], agentId).status;
}

function createOwner() {
  const replica = createTimelineReplica({
    serverId: SERVER_ID,
    storage: { readTimeline: async () => undefined, commitTimeline: () => undefined },
    prepareAgent: async () => undefined,
  });
  return createViewedTimelineOwner({
    serverId: SERVER_ID,
    replica,
    replaceDemandedAgentIds: () => undefined,
    ports: {
      canCheckFreshness: () => false,
      initialDeliveryMode: "selective",
      setSubscription: async () => undefined,
      readCursor: () => undefined,
      fetchPage: async () => ({ hasNewer: false, endCursor: null }),
      fetchLatestTail: async () => ({ hasNewer: false, endCursor: null }),
      reportError: () => undefined,
      schedule: () => () => undefined,
    },
  });
}

test("keeps only the most recently shown hidden chats in memory", () => {
  useSessionStore.getState().initializeSession(SERVER_ID, null);
  const owner = createOwner();
  try {
    const agentIds = Array.from(
      { length: RESIDENT_HIDDEN_TIMELINE_CAP + 2 },
      (_unused, index) => `agent-${index}`,
    );
    for (const agentId of agentIds) {
      seedTimeline(agentId);
      owner.replaceVisibleAgentIds("pane", [agentId]);
    }
    owner.replaceVisibleAgentIds("pane", []);

    expect(timelineStatus("agent-0")).toBe("cold");
    expect(timelineStatus("agent-1")).toBe("cold");
    for (const agentId of agentIds.slice(2)) {
      expect(timelineStatus(agentId)).not.toBe("cold");
    }

    // Shown again, the chat is recent once more and stays after it is hidden.
    owner.replaceVisibleAgentIds("pane", ["agent-0"]);
    seedTimeline("agent-0");
    owner.replaceVisibleAgentIds("pane", []);
    expect(timelineStatus("agent-0")).not.toBe("cold");
    expect(timelineStatus("agent-2")).toBe("cold");
  } finally {
    owner.dispose();
  }
});

test("a chat that was never shown keeps its restored timeline", () => {
  useSessionStore.getState().initializeSession(SERVER_ID, null);
  seedTimeline("restored");
  const owner = createOwner();
  try {
    for (let index = 0; index <= RESIDENT_HIDDEN_TIMELINE_CAP; index += 1) {
      seedTimeline(`agent-${index}`);
      owner.replaceVisibleAgentIds("pane", [`agent-${index}`]);
    }
    owner.replaceVisibleAgentIds("pane", []);
    expect(timelineStatus("restored")).not.toBe("cold");
  } finally {
    owner.dispose();
  }
});

test("keeps hidden chats only while their text fits the budget, and always the latest one", () => {
  useSessionStore.getState().initializeSession(SERVER_ID, null);
  const owner = createOwner();
  // Each long chat holds 40 % of the budget: the two most recent fit, the third does not.
  const longText = "x".repeat(Math.floor(RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET * 0.4));
  try {
    for (const agentId of ["long-0", "long-1", "long-2", "long-3"]) {
      seedTimeline(agentId, longText);
      owner.replaceVisibleAgentIds("pane", [agentId]);
    }
    seedTimeline("short");
    owner.replaceVisibleAgentIds("pane", ["short"]);
    owner.replaceVisibleAgentIds("pane", []);

    expect(timelineStatus("short")).not.toBe("cold");
    expect(timelineStatus("long-3")).not.toBe("cold");
    expect(timelineStatus("long-2")).not.toBe("cold");
    expect(timelineStatus("long-1")).toBe("cold");
    expect(timelineStatus("long-0")).toBe("cold");
  } finally {
    owner.dispose();
  }
});

test("the most recently hidden chat stays even when it alone exceeds the budget", () => {
  useSessionStore.getState().initializeSession(SERVER_ID, null);
  const owner = createOwner();
  const hugeText = "x".repeat(RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET + 1);
  try {
    seedTimeline("huge-old", hugeText);
    owner.replaceVisibleAgentIds("pane", ["huge-old"]);
    seedTimeline("huge-new", hugeText);
    owner.replaceVisibleAgentIds("pane", ["huge-new"]);
    seedTimeline("open");
    owner.replaceVisibleAgentIds("pane", ["open"]);

    expect(timelineStatus("open")).not.toBe("cold");
    expect(timelineStatus("huge-new")).not.toBe("cold");
    expect(timelineStatus("huge-old")).toBe("cold");
  } finally {
    owner.dispose();
  }
});
