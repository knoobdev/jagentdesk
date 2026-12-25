import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  observeProviderSubagentTimeline,
  providerSubagentKey,
  type ProviderSubagentTimelineUpdate,
  useProviderSubagentStore,
} from "./provider-store";
import { createProviderSubagentUpdateQueue } from "./provider-update-queue";

const SERVER_ID = "server-1";
const PARENT_ID = "parent-1";
const SUBAGENT_ID = "child-1";
const KEY = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
const AT = "2026-12-25T00:00:00.000Z";

let closePane: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  closePane = observeProviderSubagentTimeline({
    client: {
      fetchProviderSubagentTimeline: () => new Promise(() => undefined),
      setProviderSubagentTimelineSubscription: async () => true,
    },
    serverId: SERVER_ID,
    parentAgentId: PARENT_ID,
    subagentId: SUBAGENT_ID,
    limit: 100,
    reportError: () => undefined,
  });
});
afterEach(() => {
  closePane();
  vi.useRealTimers();
  useProviderSubagentStore.setState({ descriptors: new Map(), timelines: new Map() });
});

function chunk(seq: number): ProviderSubagentTimelineUpdate {
  return {
    kind: "timeline",
    parentAgentId: PARENT_ID,
    subagentId: SUBAGENT_ID,
    provider: "opencode",
    epoch: "e",
    seq,
    timestamp: AT,
    item: { type: "reasoning", text: `${seq} ` },
  };
}
const rows = () => {
  const timeline = useProviderSubagentStore.getState().timelines.get(KEY);
  return [...(timeline?.tail ?? []), ...(timeline?.head ?? [])];
};

test("a burst of tokens redraws an open subagent once", () => {
  const queue = createProviderSubagentUpdateQueue(SERVER_ID);
  let changes = 0;
  const unsubscribe = useProviderSubagentStore.subscribe(() => {
    changes += 1;
  });
  for (let seq = 1; seq <= 50; seq += 1) queue.enqueue(chunk(seq));
  expect(changes).toBe(0);
  vi.runAllTimers();
  unsubscribe();
  expect(changes).toBe(1);
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toMatchObject({ kind: "thought", status: "loading" });
});

test("a finished child has its last rows, and none is left thinking", () => {
  const queue = createProviderSubagentUpdateQueue(SERVER_ID);
  queue.enqueue(chunk(1));
  queue.enqueue(chunk(2));
  queue.enqueue({
    kind: "upsert",
    subagent: {
      id: SUBAGENT_ID,
      parentAgentId: PARENT_ID,
      provider: "opencode",
      title: "Lane",
      description: null,
      status: "completed",
      createdAt: AT,
      updatedAt: AT,
      toolCallId: null,
    },
  });
  expect(rows()).toMatchObject([{ kind: "thought", status: "ready", text: "1 2 " }]);
  expect(vi.getTimerCount()).toBe(0);
});
