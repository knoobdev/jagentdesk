#!/usr/bin/env npx tsx

import assert from "node:assert";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { writeTerminalCleanupRecord } from "../../server/src/terminal/terminal-worker-record.js";
import { runLocalJAgentDesk } from "./helpers/local-cli.ts";
import { startTestDaemon } from "./helpers/test-daemon.ts";

console.log("=== Daemon Status Auth ===\n");

const daemon = await startTestDaemon({
  env: { JAGENTDESK_PASSWORD: "shared-secret" },
});

try {
  {
    console.log("Test 1: status reports password requirement without marking daemon unreachable");
    const result = await runLocalJAgentDesk(["daemon", "status", "--json"], {
      JAGENTDESK_HOME: daemon.jagentdeskHome,
      JAGENTDESK_HOST: "",
      JAGENTDESK_PASSWORD: "",
    });

    assert.strictEqual(result.exitCode, 0, "status should still succeed");
    const status = JSON.parse(result.stdout);

    assert.strictEqual(status.localDaemon, "running");
    assert.strictEqual(status.connectedDaemon, "auth_required");
    assert(!("runningAgents" in status), "status should not fetch agent counts");
    assert(!("idleAgents" in status), "status should not fetch agent counts");
    assert.match(status.note, /requires a password/i);
    assert.doesNotMatch(status.note, /not reachable/i);
    console.log("✓ missing password reports auth_required\n");
  }

  {
    console.log("Test 2: status reports rejected supplied password separately");
    const result = await runLocalJAgentDesk(["daemon", "status", "--json"], {
      JAGENTDESK_HOME: daemon.jagentdeskHome,
      JAGENTDESK_HOST: "",
      JAGENTDESK_PASSWORD: "wrong-secret",
    });

    assert.strictEqual(result.exitCode, 0, "status should still succeed");
    const status = JSON.parse(result.stdout);

    assert.strictEqual(status.localDaemon, "running");
    assert.strictEqual(status.connectedDaemon, "auth_failed");
    assert.match(status.note, /password was rejected/i);
    assert.doesNotMatch(status.note, /not reachable/i);
    console.log("✓ wrong password reports auth_failed\n");
  }

  {
    console.log("Test 3: status reaches the same daemon when password is supplied");
    const result = await runLocalJAgentDesk(["daemon", "status", "--json"], {
      JAGENTDESK_HOME: daemon.jagentdeskHome,
      JAGENTDESK_HOST: "",
      JAGENTDESK_PASSWORD: "shared-secret",
    });

    assert.strictEqual(result.exitCode, 0, "status should succeed with password");
    const status = JSON.parse(result.stdout);

    assert.strictEqual(status.localDaemon, "running");
    assert.strictEqual(status.connectedDaemon, "reachable");
    assert(!("runningAgents" in status), "status should not fetch agent counts");
    assert(!("idleAgents" in status), "status should not fetch agent counts");
    console.log("✓ password-authenticated status remains reachable\n");
  }

  {
    console.log("Regression: status exposes unconfirmed terminal cleanup");
    const unresolved = [
      {
        pid: 2_147_483_647,
        role: "terminal program",
        reason: "still alive",
        detail: "fixture cleanup could not confirm termination",
      },
    ];
    const cleanupPath = await writeTerminalCleanupRecord(daemon.jagentdeskHome, {
      recordId: "cli-status-cleanup",
      pid: 2_147_483_646,
      bootId: null,
      createdAt: "1970-01-01T00:00:00.000Z",
      protocolVersion: 1,
      jagentdeskVersion: "0.0.0-test",
      socketPath: join(daemon.jagentdeskHome, "cli-status-cleanup.sock"),
      secret: "cli-status-cleanup-secret",
      terminals: [],
      closing: { unresolved },
    });
    try {
      const env = {
        JAGENTDESK_HOME: daemon.jagentdeskHome,
        JAGENTDESK_HOST: "",
        JAGENTDESK_PASSWORD: "shared-secret",
      };
      const json = await runLocalJAgentDesk(["daemon", "status", "--json"], env);
      const human = await runLocalJAgentDesk(["daemon", "status", "--no-color"], env);
      assert.strictEqual(json.exitCode, 0, json.stderr);
      assert.strictEqual(human.exitCode, 0, human.stderr);
      assert.doesNotMatch(json.stdout + human.stdout, /shared-secret|cli-status-cleanup-secret/);
      const status = JSON.parse(json.stdout);
      assert.strictEqual(status.connectedDaemon, "reachable", json.stdout);
      assert.deepStrictEqual(status.terminalCleanupUnconfirmed, unresolved);
      const cleanupLine = human.stdout
        .split(/\r?\n/)
        .find((line) => line.startsWith("Terminal Cleanup Unconfirmed"));
      assert.ok(cleanupLine, human.stdout);
      assert.ok(cleanupLine.endsWith(JSON.stringify(unresolved)), cleanupLine);
      console.log("✓ JSON and human status show the cleanup record\n");
    } finally {
      await rm(cleanupPath, { force: true });
    }
  }
} finally {
  await daemon.stop();
}

console.log("=== Daemon Status Auth Tests Passed ===");
