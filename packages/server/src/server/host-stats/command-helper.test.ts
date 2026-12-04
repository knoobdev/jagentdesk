import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { LineCommandHelper } from "./command-helper.js";
import { createPlatformHostStatsSource } from "./readers.js";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe.skipIf(process.platform === "win32")("LineCommandHelper (spec 47.1)", () => {
  const helpers: LineCommandHelper[] = [];
  function createHelper(options: { idleExitMs?: number } = {}): LineCommandHelper {
    const helper = new LineCommandHelper({
      commands: { alpha: "echo alpha", lines: "printf 'one\\ntwo\\n'", none: "true" },
      ...options,
    });
    helpers.push(helper);
    return helper;
  }
  afterEach(() => {
    for (const helper of helpers.splice(0)) helper.close();
  });

  test("answers every reading from one process instead of a spawn per reading", async () => {
    const helper = createHelper();
    expect(await helper.run("alpha")).toBe("alpha\n");
    const pid = helper.pid;
    expect(pid).not.toBeNull();
    expect(await helper.run("lines")).toBe("one\ntwo\n");
    expect(await helper.run("none")).toBe("");
    expect(helper.pid).toBe(pid);
  });

  test("keeps concurrent requests in order", async () => {
    const helper = createHelper();
    expect(
      await Promise.all([helper.run("lines"), helper.run("alpha"), helper.run("lines")]),
    ).toEqual(["one\ntwo\n", "alpha\n", "one\ntwo\n"]);
  });

  test("close stops the process and the next reading starts a new one", async () => {
    const helper = createHelper();
    await helper.run("alpha");
    const first = helper.pid;
    if (first === null) throw new Error("helper did not start");
    helper.close();
    expect(helper.pid).toBeNull();
    await waitUntil(() => !isAlive(first));
    expect(await helper.run("alpha")).toBe("alpha\n");
    expect(helper.pid).not.toBe(first);
  });

  test("exits on its own when nobody asks for a while", async () => {
    const helper = createHelper({ idleExitMs: 100 });
    await helper.run("alpha");
    const pid = helper.pid;
    if (pid === null) throw new Error("helper did not start");
    await waitUntil(() => helper.pid === null && !isAlive(pid));
  });

  test("runs only the commands it was built with", async () => {
    const helper = createHelper();
    await expect(helper.run("rm -rf /")).rejects.toThrow("Unknown helper command");
    expect(helper.pid).toBeNull();
  });
});

describe.skipIf(process.platform !== "darwin")("macOS host stats source", () => {
  test("reads network and memory through the helper and releases it on close", async () => {
    const source = createPlatformHostStatsSource({ diskPath: tmpdir() });
    const network = await source.network();
    const memory = await source.memory();
    expect(network?.rxBytes).toBeGreaterThan(0);
    expect(memory?.totalBytes).toBeGreaterThan(0);
    source.close?.();
  });
});
