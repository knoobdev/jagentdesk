import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import pino from "pino";
import { afterEach, describe, expect, test } from "vitest";

import { createJAgentDeskDaemon, type JAgentDeskDaemonConfig } from "./bootstrap.js";
import { createTestAgentClients } from "./test-utils/fake-agent-client.js";

// The embedded Tailscale bridge binary is not built in the test environment; the desktop
// transport mode switch skips the tsnet listener entirely.
process.env.JAGENTDESK_TAILSCALE_ENABLED = "0";

let tempRoot: string | null = null;
let staticDir: string | null = null;

afterEach(async () => {
  await Promise.all([
    tempRoot ? rm(tempRoot, { recursive: true, force: true }) : Promise.resolve(),
    staticDir ? rm(staticDir, { recursive: true, force: true }) : Promise.resolve(),
  ]);
  tempRoot = null;
  staticDir = null;
});

const CHILD_ID = "11111111-1111-4111-8111-111111111111";
const CALLER_ID = "22222222-2222-4222-8222-222222222222";
const SUBSCRIPTION_ID = "33333333-3333-4333-8333-333333333333";

/**
 * A restored finish subscription whose child is long gone must not prompt the caller before
 * the durable agent message store is configured. Before the reconcile was moved after the
 * WebSocket startup, the notify fired during bootstrap, created the agent message delivery
 * without a store, and the later configure failed daemon startup with
 * "Agent message delivery already started without its store" — the daemon then crash-looped.
 */
describe("daemon startup with a restored finish subscription", () => {
  test("starts and delivers the restored child's outcome after listening", async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "jagentdesk-finishsub-repro-"));
    staticDir = await mkdtemp(path.join(os.tmpdir(), "jagentdesk-finishsub-static-"));
    const jagentdeskHome = path.join(tempRoot, "home");
    const agentsDir = path.join(jagentdeskHome, "agents", "repro-project");
    await mkdir(agentsDir, { recursive: true });
    // The child's persisted record: closed, so the restored subscription observes a terminal
    // state as soon as the subscription is set up.
    await writeFile(
      path.join(agentsDir, `${CHILD_ID}.json`),
      JSON.stringify({
        id: CHILD_ID,
        provider: "claude",
        cwd: "/tmp/jagentdesk-finishsub-repro",
        createdAt: "2026-12-21T20:00:00.000Z",
        updatedAt: "2026-12-21T20:10:00.000Z",
        lastActivityAt: "2026-12-21T20:10:00.000Z",
        title: "Finish subscription restore repro child",
        labels: {},
        metadata: {},
        lastStatus: "closed",
        resumeOnStartup: false,
      }),
    );
    await writeFile(
      path.join(jagentdeskHome, "finish-subscriptions.json"),
      JSON.stringify({
        version: 1,
        subscriptions: [
          {
            childAgentId: CHILD_ID,
            callerAgentId: CALLER_ID,
            requireParentOwnership: false,
            id: SUBSCRIPTION_ID,
            createdAt_ms: 1797896533000,
            followingSince: "2026-12-21T20:03:13.348Z",
          },
        ],
      }),
    );

    const daemon = await createJAgentDeskDaemon(
      {
        listen: "127.0.0.1:0",
        jagentdeskHome,
        corsAllowedOrigins: [],
        hostnames: true,
        mcpEnabled: false,
        staticDir,
        mcpDebug: false,
        agentClients: createTestAgentClients(),
        agentStoragePath: path.join(jagentdeskHome, "agents"),
        appBaseUrl: "jagentdesk://app",
      } as JAgentDeskDaemonConfig,
      pino({ level: "silent" }),
    );

    try {
      await daemon.start();
      expect(daemon.getListenTarget()).toBeTruthy();
      // The restored subscription still does its job: the caller is notified through the
      // durable queue, now that listening (and the store configuration) has completed.
      const database = new DatabaseSync(path.join(jagentdeskHome, "jagentdesk.db"), {
        readOnly: true,
      });
      try {
        let enqueued = 0;
        for (let waited = 0; waited < 10_000; waited += 250) {
          enqueued = database
            .prepare("SELECT COUNT(*) AS n FROM agent_message_queue_items WHERE recipient_id = ?")
            .get(CALLER_ID)?.n as number;
          if (enqueued > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        expect(enqueued).toBeGreaterThan(0);
      } finally {
        database.close();
      }
    } finally {
      await daemon.stop().catch(() => undefined);
    }
  });
});
