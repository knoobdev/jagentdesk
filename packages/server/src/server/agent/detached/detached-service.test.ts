import { execFileSync, spawn } from "node:child_process";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentDetachedService, parseProcessList } from "./detached-service.js";
import { AGENT_ID_ENV_KEY } from "./agent-env-reader.js";

const logger = pino({ level: "silent" });

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor<T>(read: () => Promise<T | null>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

describe("parseProcessList", () => {
  it("keeps only the given user's processes", () => {
    const stdout = "  1     0     1     0\n 500   1   500   501\n 600 500   500   502\n";
    expect(parseProcessList(stdout, 501)).toEqual([{ pid: 500, ppid: 1, pgid: 500 }]);
  });
});

describe.runIf(process.platform === "darwin" || process.platform === "linux")(
  "AgentDetachedService with a real detached launcher",
  () => {
    let dir: string;
    const agentId = `agent-detached-test-${process.pid}-${Date.now()}`;
    let service: AgentDetachedService | null = null;

    beforeEach(async () => {
      dir = await realpath(await mkdtemp(join(tmpdir(), "jad-detached-")));
      // A coder CLI named like Claude Code; node, so macOS shows its environment.
      await writeFile(
        join(dir, "claude"),
        `#!${process.execPath}\n` +
          "let n = 0;\n" +
          "const timer = setInterval(() => console.log(`coder step ${++n}`), 100);\n" +
          "setTimeout(() => clearInterval(timer), 60000);\n",
      );
      await chmod(join(dir, "claude"), 0o755);
      await writeFile(
        join(dir, "launch.sh"),
        `cd "${dir}"\n./claude -p "apply the plan" > ./coder.log 2>&1\n`,
      );
    });

    afterEach(async () => {
      service?.stop();
      service = null;
      // Anything the test left behind.
      const ours = execFileSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8" })
        .split("\n")
        .filter((line) => line.includes(dir));
      for (const line of ours) {
        const pid = Number(line.trim().split(/\s+/)[0]);
        if (pid > 1) process.kill(pid, "SIGTERM");
      }
      await rm(dir, { recursive: true, force: true });
    });

    it("finds the launcher, the coder inside, its log line, and stops the group", async () => {
      // As an agent would: the shell call returns at once and the launcher is reparented.
      spawn("/bin/sh", ["-c", "nohup zsh launch.sh > /dev/null 2>&1 &"], {
        cwd: dir,
        env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME, [AGENT_ID_ENV_KEY]: agentId },
        stdio: "ignore",
      });
      const changes: string[] = [];
      service = new AgentDetachedService({
        logger,
        agentIds: () => [agentId],
        attachedRoots: () => [],
        agentCwd: () => dir,
        shellCalls: () => [{ command: "nohup zsh launch.sh > /dev/null 2>&1 & disown", cwd: dir }],
        onSummaryChange: (id) => changes.push(id),
      });

      const detached = await waitFor(async () => {
        const read = await service?.get(agentId);
        const group = read?.groups[0];
        return group?.coders.length && group.lastLogLine ? read : null;
      });
      expect(detached?.status).toBe("available");
      expect(detached?.groups).toHaveLength(1);
      const group = detached?.groups[0];
      expect(group?.label).toBe("launch.sh");
      expect(group?.coders.map((coder) => coder.cli)).toEqual(["claude"]);
      expect(group?.logFile).toBe("coder.log");
      expect(group?.lastLogLine).toMatch(/^coder step \d+$/);
      expect(group?.processes[0]?.pid).toBe(group?.pid);
      expect(service.summary(agentId)).toMatchObject({ count: 1, coders: 1 });
      expect(changes).toContain(agentId);

      const coders = await service.coders(agentId, false);
      expect(coders).toMatchObject([
        { cli: "claude", label: "launch.sh", state: "running", detachedGroupId: group?.id },
      ]);

      const pids = group?.processes.map((process) => process.pid) ?? [];
      const signalled = await service.stopGroup(agentId, group?.id ?? "");
      expect(signalled).toBeGreaterThanOrEqual(2);
      const allGone = async () => (pids.some(alive) ? null : true);
      await waitFor(allGone);
      const after = await waitFor(async () => {
        const read = await service?.get(agentId);
        return read && read.groups.length === 0 ? read : null;
      });
      expect(after.groups).toEqual([]);
      expect(service.summary(agentId)).toBeUndefined();
    });

    it("leaves out processes under an attached root", async () => {
      const child = spawn(join(dir, "claude"), ["-p", "x"], {
        env: { PATH: "/usr/bin:/bin", [AGENT_ID_ENV_KEY]: agentId },
        stdio: "ignore",
      });
      try {
        service = new AgentDetachedService({
          logger,
          agentIds: () => [agentId],
          attachedRoots: () => [],
          agentCwd: () => dir,
          shellCalls: () => [],
          onSummaryChange: () => undefined,
        });
        // The child hangs from this test process, which is the "daemon" here.
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect((await service.get(agentId)).groups).toEqual([]);
      } finally {
        child.kill("SIGTERM");
      }
    });
  },
);
