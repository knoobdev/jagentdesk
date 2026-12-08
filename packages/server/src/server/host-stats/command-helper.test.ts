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

describe.skipIf(process.platform === "win32")("LineCommandHelper on a loaded host", () => {
  const helpers: LineCommandHelper[] = [];
  function createHelper(commands: Record<string, string>, timeoutMs = 300): LineCommandHelper {
    const helper = new LineCommandHelper({ commands, timeoutMs });
    helpers.push(helper);
    return helper;
  }
  afterEach(() => {
    for (const helper of helpers.splice(0)) helper.close();
  });

  test("a late answer from a helper it gave up on never answers a later request", async () => {
    // `trap '' TERM` makes this helper outlive the kill and print its late answer at ~1.5 s,
    // while the next request (answered at ~1.8 s by a new helper) is waiting.
    const helper = createHelper(
      { slow: "trap '' TERM; sleep 1.5; echo stale", next: "sleep 0.8; echo fresh" },
      1000,
    );
    await expect(helper.run("slow")).rejects.toThrow("did not answer");
    expect(await helper.run("next")).toBe("fresh\n");
  });

  test("a helper that ignores the kill is force-stopped, so only one stays up", async () => {
    const helper = createHelper({ slow: "trap '' TERM; sleep 5; echo late", fast: "echo ok" });
    const running = helper.run("slow");
    await waitUntil(() => helper.pid !== null);
    const pid = helper.pid;
    if (pid === null) throw new Error("helper did not start");
    await expect(running).rejects.toThrow("did not answer");
    await waitUntil(() => !isAlive(pid), 4000);
  });

  test("a helper that dies mid-request fails that request and the next one starts fresh", async () => {
    const helper = createHelper({ die: "kill -9 $$", fast: "echo ok" }, 2000);
    const startedAt = Date.now();
    await expect(helper.run("die")).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(1500);
    expect(await helper.run("fast")).toBe("ok\n");
  });

  test("a request queued behind one that times out is rejected, not left pending", async () => {
    const helper = createHelper({ slow: "sleep 2", fast: "echo ok" });
    const results = await Promise.allSettled([helper.run("slow"), helper.run("fast")]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(await helper.run("fast")).toBe("ok\n");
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
