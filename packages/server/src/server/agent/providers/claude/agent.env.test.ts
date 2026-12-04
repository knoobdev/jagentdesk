import { once } from "node:events";
import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../../../../test-utils/test-logger.js";
import type { AgentLaunchContext } from "../../agent-sdk-types.js";
import { ClaudeAgentClient } from "./agent.js";
import { claudeQuery, type ClaudeQueryInput } from "./query.js";

function createQueryMock(events: unknown[]): Query {
  let index = 0;
  return {
    next: vi.fn(async () =>
      index < events.length
        ? { done: false, value: events[index++] }
        : { done: true, value: undefined },
    ),
    return: vi.fn(async () => ({ done: true, value: undefined })),
    interrupt: vi.fn(async () => undefined),
    close: vi.fn(() => undefined),
    setPermissionMode: vi.fn(async () => undefined),
    setModel: vi.fn(async () => undefined),
    supportedModels: vi.fn(async () => [{ value: "opus", displayName: "Opus" }]),
    supportedCommands: vi.fn(async () => []),
    rewindFiles: vi.fn(async () => ({ canRewind: true })),
    [Symbol.asyncIterator]() {
      return this;
    },
  } as Query;
}

describe("Claude SDK env", () => {
  test.each(
    ["node", "bun", process.execPath].flatMap((command) =>
      [undefined, "jagentdesk", "custom-client"].map((entrypoint) => ({ command, entrypoint })),
    ),
  )(
    "preserves explicit launch identity $entrypoint and the SDK version in $command while clearing inherited session env",
    async ({ command, entrypoint }) => {
      let output = "";
      let exited = Promise.resolve<unknown[]>([]);
      const query = await claudeQuery(
        { prompt: "", options: {} },
        {
          runtimeSettings: { env: { CLAUDE_CODE_ENTRYPOINT: "sdk-ts" } },
          launchEnv: entrypoint === undefined ? {} : { CLAUDE_CODE_ENTRYPOINT: entrypoint },
          queryFactory: ({ options }) => {
            if (!options.spawnClaudeCodeProcess) {
              throw new Error("Missing Claude process launcher");
            }
            const child = options.spawnClaudeCodeProcess({
              command,
              args: [
                "-e",
                "process.stdout.write(JSON.stringify({ entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT, parentSession: process.env.CLAUDECODE ?? null, sdkVersion: process.env.CLAUDE_AGENT_SDK_VERSION ?? null }))",
              ],
              cwd: process.cwd(),
              env: {
                ...process.env,
                CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
                CLAUDECODE: "1",
                CLAUDE_AGENT_SDK_VERSION: "0.3.326",
              },
              signal: new AbortController().signal,
            });
            child.stdout.on("data", (chunk: Buffer) => {
              output += chunk.toString();
            });
            exited = once(child, "close");
            return createQueryMock([]);
          },
        },
      );

      try {
        expect(await exited).toEqual([0, null]);
        expect(JSON.parse(output)).toEqual({
          ...(entrypoint === undefined ? {} : { entrypoint }),
          parentSession: null,
          sdkVersion: "0.3.326",
        });
      } finally {
        query.close();
      }
    },
  );

  test("forwards launch-context env through Claude process env", async () => {
    let capturedEnv: Record<string, string | undefined> | undefined;
    let capturedPerTaskStopAffordance: boolean | undefined;
    const launchContext: AgentLaunchContext = {
      env: {
        JAGENTDESK_AGENT_ID: "00000000-0000-4000-8000-000000000201",
        JAGENTDESK_TEST_FLAG: "launch-value",
      },
    };
    const queryFactory = vi.fn(({ options }: ClaudeQueryInput) => {
      capturedEnv = options.env;
      capturedPerTaskStopAffordance = options.perTaskStopAffordance;
      return createQueryMock([
        {
          type: "system",
          subtype: "init",
          session_id: "managed-agent-env-session",
          permissionMode: "default",
          model: "opus",
        },
        {
          type: "assistant",
          message: { content: "done" },
        },
        {
          type: "result",
          subtype: "success",
          usage: {
            input_tokens: 1,
            cache_read_input_tokens: 0,
            output_tokens: 1,
          },
          total_cost_usd: 0,
        },
      ]);
    });

    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    const session = await client.createSession(
      {
        provider: "claude",
        cwd: process.cwd(),
      },
      launchContext,
    );

    try {
      const result = await session.run("env check");
      expect(result.sessionId).toBe("managed-agent-env-session");
      expect(capturedEnv?.JAGENTDESK_AGENT_ID).toBe(launchContext.env?.JAGENTDESK_AGENT_ID);
      expect(capturedEnv?.JAGENTDESK_TEST_FLAG).toBe(launchContext.env?.JAGENTDESK_TEST_FLAG);
      // JAgentDesk reads session_state_changed to know when an autonomous turn is over.
      expect(capturedEnv?.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe("1");
      // Without it, Stop and replace kill every background subagent along with the turn.
      expect(capturedPerTaskStopAffordance).toBe(true);
    } finally {
      await session.close();
    }
  });

  test("resume uses current plugin instructions and excludes them from persistence", async () => {
    const prompts: unknown[] = [];
    const queryFactory = ({ options }: ClaudeQueryInput) => {
      prompts.push(options.systemPrompt);
      return createQueryMock([
        {
          type: "system",
          subtype: "init",
          session_id: "persisted-session",
          permissionMode: "default",
          model: "opus",
        },
        { type: "assistant", message: { content: "done" } },
        {
          type: "result",
          subtype: "success",
          usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 },
          total_cost_usd: 0,
        },
      ]);
    };
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    const first = await client.createSession({
      provider: "claude",
      cwd: process.cwd(),
      pluginAppendSystemPrompt: ["Plugin instructions"],
    });
    await first.run("first");
    const handle = first.describePersistence()!;
    expect(handle.metadata).not.toHaveProperty("pluginAppendSystemPrompt");
    await first.close();
    const resumed = await client.resumeSession(handle, {
      cwd: process.cwd(),
      pluginAppendSystemPrompt: undefined,
    });
    try {
      await resumed.run("after disable");
      expect(prompts).toEqual([
        { type: "preset", preset: "claude_code", append: "Plugin instructions" },
        { type: "preset", preset: "claude_code", append: "", snapshot: false },
      ]);
    } finally {
      await resumed.close();
    }
  });

  test("forwards launch-context env through Claude resume env", async () => {
    let capturedEnv: Record<string, string | undefined> | undefined;
    const launchContext: AgentLaunchContext = {
      env: {
        JAGENTDESK_AGENT_ID: "00000000-0000-4000-8000-000000000202",
        JAGENTDESK_TEST_FLAG: "resume-launch-value",
      },
    };
    const queryFactory = vi.fn(({ options }: ClaudeQueryInput) => {
      capturedEnv = options.env;
      return createQueryMock([
        {
          type: "system",
          subtype: "init",
          session_id: "persisted-session",
          permissionMode: "default",
          model: "opus",
        },
        {
          type: "assistant",
          message: { content: "done" },
        },
        {
          type: "result",
          subtype: "success",
          usage: {
            input_tokens: 1,
            cache_read_input_tokens: 0,
            output_tokens: 1,
          },
          total_cost_usd: 0,
        },
      ]);
    });

    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    const session = await client.resumeSession(
      {
        provider: "claude",
        sessionId: "persisted-session",
        metadata: {
          cwd: process.cwd(),
        },
      },
      {
        cwd: process.cwd(),
      },
      launchContext,
    );

    try {
      const result = await session.run("resume env check");
      expect(result.sessionId).toBe("persisted-session");
      expect(capturedEnv?.JAGENTDESK_AGENT_ID).toBe(launchContext.env?.JAGENTDESK_AGENT_ID);
      expect(capturedEnv?.JAGENTDESK_TEST_FLAG).toBe(launchContext.env?.JAGENTDESK_TEST_FLAG);
    } finally {
      await session.close();
    }
  });
});
