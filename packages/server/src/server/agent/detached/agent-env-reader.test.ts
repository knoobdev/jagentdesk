import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_ID_ENV_KEY,
  createAgentEnvReader,
  extractEnvValue,
  runDarwinEnvHelper,
} from "./agent-env-reader.js";

const SECRET = "tok-very-secret-value-42";

function environ(entries: string[]): Buffer {
  return Buffer.from(`${entries.join("\0")}\0`);
}

describe("extractEnvValue", () => {
  it("returns only the agent id, never another variable", () => {
    const block = environ([
      `GITHUB_TOKEN=${SECRET}`,
      `${AGENT_ID_ENV_KEY}_PARENT=other`,
      `X${AGENT_ID_ENV_KEY}=nope`,
      `${AGENT_ID_ENV_KEY}=agent-123`,
      `AWS_SECRET_ACCESS_KEY=${SECRET}`,
    ]);
    expect(extractEnvValue(block)).toBe("agent-123");
  });

  it("is null without the key and for values that are not agent ids", () => {
    expect(extractEnvValue(environ([`API_KEY=${SECRET}`]))).toBeNull();
    expect(extractEnvValue(environ([`${AGENT_ID_ENV_KEY}=a b; rm -rf /`]))).toBeNull();
    expect(extractEnvValue(environ([`${AGENT_ID_ENV_KEY}=`]))).toBeNull();
  });

  it("is not available on Windows", () => {
    expect(createAgentEnvReader("win32")).toEqual({
      available: false,
      reason: "Not available on Windows",
    });
  });
});

describe.runIf(process.platform === "darwin" || process.platform === "linux")(
  "reading a live process",
  () => {
    let child: ChildProcess | null = null;

    afterEach(() => {
      child?.kill("SIGTERM");
      child = null;
    });

    function startChild(): ChildProcess {
      // Node, not /bin/sh: macOS withholds the environment of its own platform binaries. The
      // argument looks like the variable; only the environment may count.
      const script = "setTimeout(() => {}, 30000)";
      const started = spawn(process.execPath, ["-e", script, `${AGENT_ID_ENV_KEY}=from-argv`], {
        env: {
          PATH: "/usr/bin:/bin",
          [AGENT_ID_ENV_KEY]: "agent-live-1",
          API_TOKEN: SECRET,
          OPENAI_API_KEY: SECRET,
        },
        stdio: "ignore",
      });
      child = started;
      return started;
    }

    it("finds the agent id of a process and nothing for the others", async () => {
      const started = startChild();
      const reader = createAgentEnvReader();
      if (!reader.available) throw new Error(reader.reason);
      // The kernel fills the process args once exec is done.
      await new Promise((resolve) => setTimeout(resolve, 200));
      const found = await reader.read([started.pid as number, process.pid]);
      expect(found.values.get(started.pid as number)).toBe("agent-live-1");
      expect([...found.values.values()].join("\n")).not.toContain(SECRET);
    });

    it.runIf(process.platform === "darwin")(
      "the macOS helper prints only the one variable, and marks withheld environments",
      async () => {
        const started = startChild();
        await new Promise((resolve) => setTimeout(resolve, 200));
        const output = await runDarwinEnvHelper([started.pid as number]);
        expect(output).toBe(`${started.pid}\tagent-live-1\n`);
        expect(output).not.toContain(SECRET);
        expect(output).not.toContain("from-argv");
        // /bin/sleep is a platform binary: its environment is withheld, not empty.
        const platform = spawn("/bin/sleep", ["30"], {
          env: { [AGENT_ID_ENV_KEY]: "agent-live-1", API_TOKEN: SECRET },
          stdio: "ignore",
        });
        try {
          await new Promise((resolve) => setTimeout(resolve, 200));
          expect(await runDarwinEnvHelper([platform.pid as number])).toBe(`${platform.pid}\t\n`);
        } finally {
          platform.kill("SIGTERM");
        }
      },
    );
  },
);
