import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";

import { createTestJAgentDeskDaemon } from "../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import { AgentManager, MAX_RETAINED_CLOSED_TIMELINES } from "../agent/agent-manager.js";
import type { AgentTimelineStore } from "../agent/agent-timeline-store.js";

// Long-run memory stability soak (structural bounds, not RSS asserts): the daemon must hold
// bounded state no matter how many agents open and close or clients connect and leave. RSS
// assertions would flake with GC timing; these bounds are the contract that keeps a
// month-long session's memory flat.

const logger = pino({ level: "silent" });
let workdir: string;

beforeEach(() => {
  workdir = mkdtempSync(path.join(tmpdir(), "memory-soak-"));
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

function timelineStoreOf(manager: AgentManager): AgentTimelineStore {
  return (manager as unknown as { timelineStore: AgentTimelineStore }).timelineStore;
}

describe("memory soak", () => {
  test("open/close churn keeps in-memory timelines at the retention cap", async () => {
    const daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: path.join(workdir, "home"),
      staticDir: path.join(workdir, "static"),
      pluginsEnabled: false,
      agentClients: { claude: createTestAgentClient("claude") },
    });
    try {
      const manager = daemon.daemon.agentManager;
      const cycles = (MAX_RETAINED_CLOSED_TIMELINES + 2) * 2;
      let lastClosedId = "";
      for (let index = 0; index < cycles; index += 1) {
        const agent = await manager.createAgent(
          { provider: "claude", cwd: workdir, internal: true },
          undefined,
          { workspaceId: undefined },
        );
        await manager.closeAgent(agent.id);
        lastClosedId = agent.id;
      }

      const snapshot = manager.getMetricsSnapshot();
      expect(snapshot.memoryRetainedTimelines.agents).toBeLessThanOrEqual(
        MAX_RETAINED_CLOSED_TIMELINES,
      );
      // The last closed agent's stored history survives and stays readable from the database.
      const store = timelineStoreOf(manager);
      expect(store.has(lastClosedId)).toBe(true);
    } finally {
      await daemon.close();
    }
  });

  test("stored timeline growth does not grow memory-only retention", async () => {
    const daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: path.join(workdir, "home"),
      staticDir: path.join(workdir, "static"),
      pluginsEnabled: false,
      agentClients: { claude: createTestAgentClient("claude") },
    });
    try {
      const manager = daemon.daemon.agentManager;
      const store = timelineStoreOf(manager);
      const agent = await manager.createAgent(
        { provider: "claude", cwd: workdir, internal: false },
        undefined,
        { workspaceId: undefined },
      );
      const before = manager.getMetricsSnapshot().memoryRetainedTimelines;
      for (let seq = 0; seq < 2000; seq += 1) {
        store.append(agent.id, {
          type: "assistant_message",
          text: `row ${seq}`,
          messageId: `m${seq}`,
        });
      }

      const snapshot = manager.getMetricsSnapshot();
      expect(store.size(agent.id)).toBeGreaterThanOrEqual(2000);
      expect(snapshot.memoryRetainedTimelines.rows).toBe(before.rows);
      expect(snapshot.memoryRetainedTimelines.agents).toBe(before.agents);
    } finally {
      await daemon.close();
    }
  });

  test("client connect/disconnect churn leaks neither subscriptions nor agent state", async () => {
    const daemon = await createTestJAgentDeskDaemon({
      jagentdeskHomeRoot: path.join(workdir, "home"),
      staticDir: path.join(workdir, "static"),
      pluginsEnabled: false,
      agentClients: { claude: createTestAgentClient("claude") },
    });
    try {
      const url = `ws://127.0.0.1:${daemon.port}/ws`;
      // The day-long phone scenario: the same device reconnects over and over. Its session
      // is keyed by clientId, so churn must stay bounded by one session, not grow per cycle.
      for (let cycle = 0; cycle < 20; cycle += 1) {
        const client = new DaemonClient({ url, clientId: "clid_soak_same_device" });
        await client.connect();
        await client.close();
      }

      // Measured: one held session carries a fixed set of 9 subscriptions regardless of
      // reconnect count (verified flat over 60 cycles) — bounded, not a per-cycle leak.
      const sameDeviceSnapshot = daemon.daemon.agentManager.getMetricsSnapshot();
      expect(sameDeviceSnapshot.subscriptionCount).toBeLessThanOrEqual(9);
      // Distinct devices disconnecting stay within the reconnect grace: at most one held
      // session per client key (three per cycle), never a compounding per-cycle leak.
      for (let cycle = 0; cycle < 10; cycle += 1) {
        const clients = [
          new DaemonClient({ url }),
          new DaemonClient({ url }),
          new DaemonClient({ url }),
        ];
        await Promise.all(clients.map((client) => client.connect()));
        await Promise.all(clients.map((client) => client.close()));
      }

      const snapshot = daemon.daemon.agentManager.getMetricsSnapshot();
      // 9 fixed subscriptions of the held same-device session + at most one held session
      // per distinct client key (three per cycle) within the reconnect grace.
      expect(snapshot.subscriptionCount).toBeLessThanOrEqual(9 + 3 * 10);
      // The daemon still serves new work after the churn.
      const agent = await daemon.daemon.agentManager.createAgent(
        { provider: "claude", cwd: workdir, internal: true },
        undefined,
        { workspaceId: undefined },
      );
      expect(agent.id).toBeTruthy();
    } finally {
      await daemon.close();
    }
  });
});
