import { expect, test } from "vitest";
import { startViewedTimelineOwner } from "./start-viewed-timeline-owner";
import { createViewedTimelineSync, type ViewedTimelineSync } from "./viewed-timeline-sync";

// The daemon side of one viewed-timeline owner: what it asked to subscribe to and fetch.
class DaemonSide {
  readonly subscriptions: string[][] = [];
  readonly fetches: string[] = [];

  createOwner(): ViewedTimelineSync {
    return createViewedTimelineSync({
      initialDeliveryMode: "selective",
      prepare: async () => undefined,
      readCursor: () => undefined,
      isArchived: () => false,
      replaceDemandedAgentIds: () => undefined,
      onCatchUpOwed: () => undefined,
      onCatchUpSettled: () => undefined,
      canCheckFreshness: () => false,
      applyCurrentTimeline: () => undefined,
      setSubscription: async (agentIds) => {
        this.subscriptions.push(agentIds);
      },
      fetchPage: async (agentId) => {
        this.fetches.push(agentId);
        return { hasNewer: false, endCursor: { epoch: `epoch-${agentId}`, seq: 1 } };
      },
      fetchLatestTail: async (agentId) => {
        this.fetches.push(agentId);
        return { hasNewer: false, endCursor: { epoch: `epoch-${agentId}`, seq: 1 } };
      },
      reportError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
    });
  }
}

function client(status: "connected" | "connecting" | "disconnected") {
  return { getConnectionState: () => ({ status }) };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

test("an owner started for a client that replaced another while online loads the next chat", async () => {
  const daemon = new DaemonSide();

  // The session opens a chat over the first route (relay on the desktop).
  const relayOwner = daemon.createOwner();
  startViewedTimelineOwner(relayOwner, { client: client("connected"), isAppVisible: true });
  relayOwner.replaceVisibleAgentIds("route", ["agent-restored"]);
  await settle();
  expect(relayOwner.getAgentTimelineStatus("agent-restored")).toBe("ready");

  // The probe adopts an already-connected local client. isConnected never changes, so nothing
  // but the start seeds the replacement owner's connection.
  relayOwner.dispose();
  const localOwner = daemon.createOwner();
  startViewedTimelineOwner(localOwner, { client: client("connected"), isAppVisible: true });

  localOwner.replaceVisibleAgentIds("route", ["agent-opened-next"]);
  await settle();

  expect(daemon.subscriptions.at(-1)).toEqual(["agent-opened-next"]);
  expect(daemon.fetches).toContain("agent-opened-next");
  expect(localOwner.getAgentTimelineStatus("agent-opened-next")).toBe("ready");
});

test("an owner started for a client that is still connecting waits for the connection", async () => {
  const daemon = new DaemonSide();
  const owner = daemon.createOwner();
  startViewedTimelineOwner(owner, { client: client("connecting"), isAppVisible: true });

  owner.replaceVisibleAgentIds("route", ["agent-a"]);
  await settle();

  expect(daemon.subscriptions).toEqual([]);
  expect(owner.getAgentTimelineStatus("agent-a")).toBe("pending");

  owner.setConnected(true);
  await settle();

  expect(daemon.subscriptions.at(-1)).toEqual(["agent-a"]);
  expect(owner.getAgentTimelineStatus("agent-a")).toBe("ready");
});
