#!/usr/bin/env npx tsx

import assert from "node:assert";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { writeTerminalCleanupRecord } from "../../server/src/terminal/terminal-worker-record.js";
import { runLocalJAgentDesk } from "./helpers/local-cli.ts";
import { getAvailablePort } from "./helpers/network.ts";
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
    console.log("Regression: workspace ls preserves connection errors");
    const env = {
      JAGENTDESK_HOME: daemon.jagentdeskHome,
      JAGENTDESK_HOST: "",
      JAGENTDESK_PASSWORD: "wrong-secret",
    };
    const unusedPort = await getAvailablePort();
    const cases = [
      {
        // Over TCP: the local socket is trusted and never asks for the password.
        args: ["--host", `127.0.0.1:${daemon.port}`],
        code: "AUTH_FAILED",
        message: /: Incorrect password$/,
        remedy: "The daemon rejected the password. Check JAGENTDESK_PASSWORD and retry.",
      },
      {
        args: ["--host", `127.0.0.1:${unusedPort}`],
        code: "DAEMON_NOT_RUNNING",
        message: new RegExp(`^Cannot connect to daemon at 127\\.0\\.0\\.1:${unusedPort}: `),
        remedy: "Start the daemon with: jagentdesk daemon start",
      },
    ];
    for (const { args, code, message, remedy } of cases) {
      const json = await runLocalJAgentDesk(["workspace", "ls", ...args, "--json"], env);
      const human = await runLocalJAgentDesk(["workspace", "ls", ...args, "--no-color"], env);
      assert.strictEqual(json.exitCode, 1, json.stderr);
      assert.strictEqual(human.exitCode, 1, human.stderr);
      assert.strictEqual(json.stdout, "");
      assert.strictEqual(human.stdout, "");
      assert.doesNotMatch(json.stderr + human.stderr, /shared-secret|wrong-secret/);
      const { error } = JSON.parse(json.stderr);
      assert.strictEqual(error.code, code, json.stderr);
      assert.match(error.message, message, json.stderr);
      assert.strictEqual(error.details, remedy, json.stderr);
      assert.strictEqual(human.stderr.trim(), `Error: ${error.message}\n${error.details}`);
    }

    const success = await runLocalJAgentDesk(
      ["workspace", "ls", "--host", `127.0.0.1:${daemon.port}`, "--json"],
      {
        ...env,
        JAGENTDESK_PASSWORD: "shared-secret",
      },
    );
    assert.strictEqual(success.exitCode, 0, success.stderr);
    assert.deepStrictEqual(JSON.parse(success.stdout), []);
    console.log("✓ workspace ls keeps the auth code and remedy\n");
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
