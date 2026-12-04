#!/usr/bin/env npx tsx

// Paseo #11710: terminal capture and send-keys honor --format/-o and -q like other commands.

import assert from "node:assert/strict";
import { runLocalJAgentDesk } from "./helpers/local-cli.ts";
import { startTestDaemon } from "./helpers/test-daemon.ts";

console.log("=== Terminal output formats ===\n");

const daemon = await startTestDaemon();
const env = { JAGENTDESK_HOME: daemon.jagentdeskHome, JAGENTDESK_HOST: "" };
const host = ["--host", `127.0.0.1:${daemon.port}`];

async function cli(args: string[]) {
  const result = await runLocalJAgentDesk([...args, ...host, "--json"], env);
  assert.equal(result.exitCode, 0, result.stderr);
  return JSON.parse(result.stdout);
}

async function waitForCapture(terminalId: string, needle: string) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const capture = await cli(["terminal", "capture", terminalId, "--scrollback"]);
    if (capture.lines.join("\n").includes(needle)) return capture;
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${needle}: ${JSON.stringify(capture.lines)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

try {
  const terminal = await cli(["terminal", "create", "--cwd", daemon.workDir, "--name", "Formats"]);
  await runLocalJAgentDesk(
    ["terminal", "send-keys", terminal.id, ...host, "-l", "echo READY-11710", "Enter"],
    env,
  );
  await waitForCapture(terminal.id, "READY-11710");

  const captureArgs = ["terminal", "capture", terminal.id, ...host];
  const capture = await cli(captureArgs);
  assert.equal(capture.terminalId, terminal.id);

  {
    console.log("Test 1: -q keeps the plain line output");
    const quiet = await runLocalJAgentDesk(["-q", ...captureArgs], env);
    assert.equal(quiet.exitCode, 0, quiet.stderr);
    assert.match(quiet.stdout, /READY-11710/);
    assert.throws(() => JSON.parse(quiet.stdout));
    console.log("✓ quiet capture prints lines\n");
  }

  {
    console.log("Test 2: --format json and -o yaml are structured");
    const json = await runLocalJAgentDesk(["--format", "json", ...captureArgs], env);
    assert.equal(json.exitCode, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.terminalId, terminal.id);
    assert.ok(Array.isArray(parsed.lines));
    assert.equal(typeof parsed.totalLines, "number");

    const yaml = await runLocalJAgentDesk([...captureArgs, "-o", "yaml"], env);
    assert.equal(yaml.exitCode, 0, yaml.stderr);
    assert.match(yaml.stdout, new RegExp(`^terminalId: ${terminal.id}$`, "m"));
    assert.match(yaml.stdout, /^totalLines: \d+$/m);
    console.log("✓ capture honors the output format\n");
  }

  {
    console.log("Test 3: send-keys honors -o json and stays quiet with -q");
    const sent = await runLocalJAgentDesk(
      ["terminal", "send-keys", terminal.id, ...host, "Enter", "-o", "json"],
      env,
    );
    assert.equal(sent.exitCode, 0, sent.stderr);
    assert.deepEqual(JSON.parse(sent.stdout), { terminalId: terminal.id, keysSent: 1 });

    const quietSend = await runLocalJAgentDesk(
      ["-q", "terminal", "send-keys", terminal.id, ...host, "-l", "A"],
      env,
    );
    assert.equal(quietSend.exitCode, 0, quietSend.stderr);
    assert.equal(quietSend.stdout, "");
    console.log("✓ send-keys honors the output format\n");
  }

  {
    console.log("Test 4: errors render in the requested format");
    await cli(["terminal", "kill", terminal.id]);
    const missing = await runLocalJAgentDesk(
      ["terminal", "capture", "term_missing_11710", ...host, "-o", "json"],
      env,
    );
    assert.equal(missing.exitCode, 1);
    assert.equal(JSON.parse(missing.stderr).error.code, "TERMINAL_NOT_FOUND");
    console.log("✓ capture error is JSON\n");
  }
} finally {
  await daemon.stop();
}

console.log("=== Terminal output formats tests passed ===");
