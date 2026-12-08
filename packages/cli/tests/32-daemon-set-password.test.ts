#!/usr/bin/env npx tsx

import assert from "node:assert";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import { isBearerTokenValid } from "@jagentdesk/server/auth";
import { runLocalJAgentDesk } from "./helpers/local-cli.ts";
import {
  runSetPasswordCommand,
  setDaemonPasswordInConfig,
  type PromptPassword,
} from "../src/commands/daemon/set-password.ts";

console.log("=== Daemon Set Password Command ===\n");

const root = await mkdtemp(join(tmpdir(), "jagentdesk-set-password-"));
const jagentdeskHome = join(root, ".jagentdesk");

function promptSequence(values: string[]): PromptPassword {
  return async () => {
    const value = values.shift();
    if (value === undefined) {
      throw new Error("prompt called too many times");
    }
    return value;
  };
}

try {
  {
    console.log("Test 1: setDaemonPasswordInConfig writes hash and preserves config fields");
    await mkdir(jagentdeskHome, { recursive: true });
    await writeFile(
      join(jagentdeskHome, "config.json"),
      `${JSON.stringify(
        {
          version: 1,
          daemon: {
            listen: "127.0.0.1:9999",
          },
          app: { baseUrl: "jagentdesk://app" },
        },
        null,
        2,
      )}\n`,
    );

    const result = await setDaemonPasswordInConfig("shared-secret", { home: jagentdeskHome });
    const config = JSON.parse(await readFile(join(jagentdeskHome, "config.json"), "utf-8"));

    assert.strictEqual(result.configPath, join(jagentdeskHome, "config.json"));
    assert.strictEqual(result.restartCommand, "jagentdesk daemon restart");
    assert.strictEqual(config.daemon.listen, "127.0.0.1:9999");
    assert.notStrictEqual(config.daemon.auth.password, "shared-secret");
    assert.match(config.daemon.auth.password, /^\$2[aby]\$12\$/);
    assert.strictEqual(
      isBearerTokenValid({ password: config.daemon.auth.password, token: "shared-secret" }),
      true,
    );
    console.log("✓ set-password writes bcrypt hash without clobbering config\n");
  }

  {
    console.log("Test 2: command prompts twice and accepts matching confirmation");
    const result = await runSetPasswordCommand(
      {
        home: jagentdeskHome,
        promptPassword: promptSequence(["new-secret", "new-secret"]),
      },
      {} as Command,
    );
    const config = JSON.parse(await readFile(join(jagentdeskHome, "config.json"), "utf-8"));

    assert.strictEqual(result.data.action, "password_set");
    assert.strictEqual(
      isBearerTokenValid({ password: config.daemon.auth.password, token: "new-secret" }),
      true,
    );
    console.log("✓ command accepts matching confirmation\n");
  }

  {
    console.log("Test 3: command refuses mismatched confirmation");
    await assert.rejects(
      runSetPasswordCommand(
        {
          home: jagentdeskHome,
          promptPassword: promptSequence(["first-secret", "second-secret"]),
        },
        {} as Command,
      ),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "PASSWORD_MISMATCH",
    );
    console.log("✓ command refuses password mismatch\n");
  }

  {
    console.log("Test 4: piped stdin fails with a message instead of exiting silently");
    const pipedHome = join(root, "piped");
    await mkdir(pipedHome, { recursive: true });
    const run = runLocalJAgentDesk(["daemon", "set-password", "--home", pipedHome, "--json"]);
    run.stdin.end("x\nx\n");
    const result = await run;

    assert.strictEqual(result.exitCode, 1, result.stderr);
    const error = JSON.parse(result.stderr).error as {
      code: string;
      message: string;
      details: string;
    };
    assert.strictEqual(error.code, "PASSWORD_TTY_REQUIRED");
    assert.match(error.message, /needs a terminal/);
    assert.match(error.details, /JAGENTDESK_PASSWORD/);
    await assert.rejects(readFile(join(pipedHome, "config.json"), "utf-8"));
    console.log("✓ piped stdin reports that a terminal is required\n");
  }

  {
    console.log("Test 5: --remove on a stopped daemon removes the hash from config.json");
    const result = await runSetPasswordCommand(
      { home: jagentdeskHome, remove: true },
      {} as Command,
    );
    const config = JSON.parse(await readFile(join(jagentdeskHome, "config.json"), "utf-8"));
    assert.strictEqual(result.data.action, "password_removed");
    assert.strictEqual(result.data.appliedLive, false);
    assert.strictEqual(config.daemon.auth, undefined);
    assert.strictEqual(config.daemon.listen, "127.0.0.1:9999");
    console.log("✓ --remove writes config.json without the password\n");
  }

  {
    console.log("Test 6: a running daemon with live password support applies it over RPC");
    const calls: Array<{ password: string | null; currentPassword?: string }> = [];
    let closed = false;
    const result = await runSetPasswordCommand(
      {
        home: jagentdeskHome,
        promptPassword: promptSequence(["live-secret", "live-secret"]),
        connectLiveClient: async () => ({
          getLastServerInfoMessage: () => ({ features: { daemonPasswordManagement: true } }),
          setDaemonPassword: async (input: {
            password: string | null;
            currentPassword?: string;
          }) => {
            calls.push(input);
            return { passwordConfigured: true, disconnectedSessionCount: 2 };
          },
          close: async () => {
            closed = true;
          },
        }),
      },
      {} as Command,
    );
    assert.deepStrictEqual(calls, [{ password: "live-secret" }]);
    assert.strictEqual(closed, true);
    assert.strictEqual(result.data.appliedLive, true);
    assert.strictEqual(result.data.disconnectedSessionCount, 2);
    assert.match(result.data.message, /Disconnected 2 other Direct sessions/);
    const config = JSON.parse(await readFile(join(jagentdeskHome, "config.json"), "utf-8"));
    assert.strictEqual(config.daemon.auth, undefined, "live path leaves config.json to the daemon");
    console.log("✓ live RPC path used and config left to the daemon\n");
  }

  {
    console.log("Test 7: an older running daemon gets config.json plus a restart hint");
    const result = await runSetPasswordCommand(
      {
        home: jagentdeskHome,
        promptPassword: promptSequence(["older-secret", "older-secret"]),
        connectLiveClient: async () => ({
          getLastServerInfoMessage: () => ({ features: {} }),
          setDaemonPassword: async () => {
            throw new Error("must not be called");
          },
          close: async () => undefined,
        }),
      },
      {} as Command,
    );
    const config = JSON.parse(await readFile(join(jagentdeskHome, "config.json"), "utf-8"));
    assert.strictEqual(result.data.appliedLive, false);
    assert.match(result.data.message, /Restart the daemon/);
    assert.strictEqual(
      isBearerTokenValid({ password: config.daemon.auth.password, token: "older-secret" }),
      true,
    );
    console.log("✓ older daemon falls back to config.json\n");
  }
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log("=== Daemon Set Password Command Tests Passed ===");
