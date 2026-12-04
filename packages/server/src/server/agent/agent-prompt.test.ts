import { parseAgentMessages } from "./agent-messages/index.js";
import { beforeEach, expect, it, test, vi } from "vitest";
import pino, { type Logger } from "pino";

import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "./agent-manager.js";
import { AgentStorage } from "./agent-storage.js";
import {
  enqueueAgentMessage,
  formatSystemNotificationPrompt,
  getAgentMessageDelivery,
  isSystemInjectedEnvelope,
  sendPromptToAgent,
  setupFinishNotification,
  setDefaultAgentMessageDeliveryTimingForTests,
} from "./agent-prompt.js";
import type { AgentManagerEvent, ManagedAgent } from "./agent-manager.js";

beforeEach(() => setDefaultAgentMessageDeliveryTimingForTests({ quietMs: 0 }));

function createAgentManagerStub(): AgentManager {
  const manager = Object.create(AgentManager.prototype);
  Reflect.set(manager, "subscribers", new Set());
  Reflect.set(manager, "stopListeners", new Set());
  Reflect.set(manager, "agents", new Map());
  Reflect.set(manager, "collectingRuntimes", new Set());
  Reflect.set(manager, "lifecycleMutationTails", new Map());
  return manager;
}

interface CapturedLogger {
  logger: Logger;
  records: Array<Record<string, unknown>>;
  nextRecord: Promise<void>;
}

function createCapturedLogger(): CapturedLogger {
  const records: Array<Record<string, unknown>> = [];
  let resolveNextRecord!: () => void;
  const nextRecord = new Promise<void>((resolve) => {
    resolveNextRecord = resolve;
  });
  const logger = pino(
    { level: "error" },
    {
      write(line: string) {
        records.push(JSON.parse(line) as Record<string, unknown>);
        resolveNextRecord();
      },
    },
  );
  return { logger, records, nextRecord };
}

interface FinishNotificationScenarioOptions {
  childLastAssistantMessage?: string | null;
  childParentAgentId?: string | null;
  requireParentOwnership?: boolean;
  parentPromptError?: Error;
  logger?: Logger;
}

interface FinishNotificationScenario {
  startWatchingChild(): void;
  finishChild(): void;
  finishChildAndReadParentPrompt(): Promise<string>;
  wasParentPrompted(): boolean;
  /** Every prompt the caller received, in order. */
  parentPrompts: string[];
  /** The child messages its caller (send_agent_prompt), during its running turn. */
  childReportsToCaller(text: string): Promise<void>;
  /** The child's turn starts, optionally followed by a tool call. */
  startChildTurn(toolCall?: { callId: string; name: string }): void;
}

function createFinishNotificationScenario(
  options?: FinishNotificationScenarioOptions,
): FinishNotificationScenario {
  let subscriber: ((event: AgentManagerEvent) => void) | null = null;
  let resolveParentPrompt: ((prompt: string) => void) | null = null;
  let parentPrompted = false;
  const parentPrompts: string[] = [];

  const childAgent: ManagedAgent = Object.create(null);
  Reflect.set(childAgent, "id", "child-agent");
  Reflect.set(childAgent, "lifecycle", "idle");
  Reflect.set(childAgent, "config", { title: "Child Agent" });
  Reflect.set(childAgent, "pendingPermissions", new Map());

  const callerAgent: ManagedAgent = Object.create(null);
  Reflect.set(callerAgent, "id", "caller-agent");
  Reflect.set(callerAgent, "lifecycle", "idle");
  Reflect.set(callerAgent, "config", { title: "Caller Agent" });
  Reflect.set(callerAgent, "pendingPermissions", new Map());

  const agentManager: AgentManager = createAgentManagerStub();
  Reflect.set(
    agentManager,
    "reloadStalePluginSession",
    vi.fn(async () => {}),
  );
  Reflect.set(
    agentManager,
    "steerOrReplaceActiveTurn",
    vi.fn(async () => ({ status: "inactive" })),
  );
  Reflect.set(agentManager, "getAgent", (agentId: string) => {
    if (agentId === "child-agent") {
      return childAgent;
    }
    if (agentId === "caller-agent") {
      return callerAgent;
    }
    return null;
  });
  Reflect.set(agentManager, "subscribe", (callback: (event: AgentManagerEvent) => void) => {
    subscriber = callback;
    return () => {
      subscriber = null;
    };
  });
  Reflect.set(agentManager, "getLastAssistantMessage", async () => {
    return options?.childLastAssistantMessage ?? null;
  });
  Reflect.set(agentManager, "tryRunOutOfBand", () => false);
  Reflect.set(agentManager, "hasInFlightRun", () => false);
  Reflect.set(agentManager, "hasPendingPermissions", () => false);
  Reflect.set(agentManager, "deferPromptUntilPermissionResolved", () => {});
  Reflect.set(agentManager, "streamAgent", (_agentId: string, prompt: string) => {
    parentPrompted = true;
    parentPrompts.push(prompt);
    resolveParentPrompt?.(prompt);
    if (options?.parentPromptError) throw options.parentPromptError;
    return (async function* noop() {})();
  });
  Reflect.set(agentManager, "replaceAgentRun", async (_agentId: string, prompt: string) => {
    resolveParentPrompt?.(prompt);
    throw options?.parentPromptError;
  });

  const agentStorage: AgentStorage = Object.create(AgentStorage.prototype);
  Reflect.set(agentStorage, "get", async (agentId: string) => {
    if (agentId === "child-agent") {
      const parentAgentId =
        options?.childParentAgentId === undefined ? "caller-agent" : options.childParentAgentId;
      return {
        title: "Child Agent",
        labels: parentAgentId ? { "jagentdesk.parent-agent-id": parentAgentId } : {},
      };
    }
    return null;
  });

  return {
    startWatchingChild() {
      // The stub keeps one subscriber: create the queue first so the watch is the one that hears
      // the child.
      void getAgentMessageDelivery({
        agentManager,
        agentStorage,
        logger: options?.logger ?? createTestLogger(),
      });
      setupFinishNotification({
        agentManager,
        agentStorage,
        childAgentId: "child-agent",
        callerAgentId: "caller-agent",
        requireParentOwnership: options?.requireParentOwnership,
        logger: options?.logger ?? createTestLogger(),
      });
    },
    finishChild() {
      childAgent.lifecycle = "running";
      subscriber?.({
        type: "agent_state",
        agent: childAgent,
      });

      childAgent.lifecycle = "idle";
      subscriber?.({
        type: "agent_state",
        agent: childAgent,
      });
      subscriber?.({
        type: "agent_stream",
        agentId: "child-agent",
        event: { type: "turn_completed", provider: "codex" },
      });
    },
    async finishChildAndReadParentPrompt() {
      const parentPrompt = new Promise<string>((resolve) => {
        resolveParentPrompt = resolve;
      });
      this.finishChild();

      return parentPrompt;
    },
    wasParentPrompted() {
      return parentPrompted;
    },
    parentPrompts,
    async childReportsToCaller(text) {
      const receipt = await enqueueAgentMessage(
        { agentManager, agentStorage, logger: createTestLogger() },
        {
          recipientId: "caller-agent",
          text,
          source: { kind: "agent-message", agentId: "child-agent" },
        },
      );
      void receipt.dispatched.catch(() => undefined);
      // The stub never reports the caller's run as started; the prompt reaching it is enough.
      while (!parentPrompts.some((prompt) => prompt.includes(text))) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    startChildTurn(toolCall) {
      childAgent.lifecycle = "running";
      subscriber?.({ type: "agent_state", agent: childAgent });
      subscriber?.({
        type: "agent_stream",
        agentId: "child-agent",
        event: { type: "turn_started", provider: "codex" },
      });
      if (toolCall)
        subscriber?.({
          type: "agent_stream",
          agentId: "child-agent",
          event: {
            type: "timeline",
            provider: "codex",
            item: {
              type: "tool_call",
              callId: toolCall.callId,
              name: toolCall.name,
              status: "running",
              error: null,
              detail: { type: "plain_text", text: "" },
            },
          },
        });
    },
  };
}

test("a child that already reported to its caller gets no redundant finished notice (Paseo #11583)", async () => {
  const scenario = createFinishNotificationScenario();
  scenario.startWatchingChild();

  scenario.startChildTurn();
  await scenario.childReportsToCaller("Done: tests pass.");
  scenario.finishChild();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(scenario.parentPrompts).toHaveLength(1);
  expect(scenario.parentPrompts[0]).toContain("Done: tests pass.");
});

test("tool work after the report brings the finished notice back (Paseo #11583)", async () => {
  const scenario = createFinishNotificationScenario();
  scenario.startWatchingChild();

  scenario.startChildTurn();
  await scenario.childReportsToCaller("Halfway there.");
  scenario.startChildTurn({ callId: "after-report", name: "shell" });
  const finished = scenario.finishChildAndReadParentPrompt();

  await expect(finished).resolves.toContain("finished");
  expect(scenario.parentPrompts).toHaveLength(2);
});

test("isSystemInjectedEnvelope matches the envelope formatSystemNotificationPrompt produces", () => {
  expect(isSystemInjectedEnvelope(formatSystemNotificationPrompt("child finished"))).toBe(true);
  expect(isSystemInjectedEnvelope("hello world")).toBe(false);
});

test("sendPromptToAgent forwards the client message id as run options", async () => {
  const agent: ManagedAgent = Object.create(null);
  Reflect.set(agent, "id", "agent-1");
  Reflect.set(agent, "provider", "codex");

  const streamAgentSpy = vi.fn(() => (async function* noop() {})());
  const agentManager: AgentManager = createAgentManagerStub();
  Reflect.set(
    agentManager,
    "reloadStalePluginSession",
    vi.fn(async () => {}),
  );
  Reflect.set(
    agentManager,
    "steerOrReplaceActiveTurn",
    vi.fn(async () => ({ status: "inactive" })),
  );
  Reflect.set(
    agentManager,
    "getAgent",
    vi.fn(() => agent),
  );
  Reflect.set(agentManager, "tryRunOutOfBand", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "hasInFlightRun", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "hasPendingPermissions", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "deferPromptUntilPermissionResolved", vi.fn());
  Reflect.set(agentManager, "streamAgent", streamAgentSpy);

  const agentStorage: AgentStorage = Object.create(AgentStorage.prototype);
  Reflect.set(
    agentStorage,
    "get",
    vi.fn(async () => null),
  );

  await sendPromptToAgent({
    agentManager,
    agentStorage,
    agentId: "agent-1",
    prompt: "hello",
    messageId: "msg-client-1",
    runOptions: { outputSchema: { type: "object" } },
    logger: createTestLogger(),
  });

  expect(streamAgentSpy).toHaveBeenCalledWith(
    "agent-1",
    "hello",
    {
      outputSchema: { type: "object" },
      clientMessageId: "msg-client-1",
    },
    expect.any(Object),
  );
});

test("sendPromptToAgent uses replacement admission for an agent awaiting a user permission", async () => {
  const agent: ManagedAgent = Object.create(null);
  Reflect.set(agent, "id", "agent-1");
  Reflect.set(agent, "provider", "codex");

  const streamAgentSpy = vi.fn(() => (async function* noop() {})());
  const replaceAgentRunSpy = vi.fn(async () => (async function* noop() {})());
  const deferSpy = vi.fn();
  const agentManager: AgentManager = createAgentManagerStub();
  Reflect.set(
    agentManager,
    "reloadStalePluginSession",
    vi.fn(async () => {}),
  );
  Reflect.set(
    agentManager,
    "steerOrReplaceActiveTurn",
    vi.fn(async () => ({ status: "inactive" })),
  );
  Reflect.set(
    agentManager,
    "getAgent",
    vi.fn(() => agent),
  );
  Reflect.set(agentManager, "tryRunOutOfBand", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "hasInFlightRun", vi.fn().mockReturnValue(true));
  Reflect.set(agentManager, "hasPendingPermissions", vi.fn().mockReturnValue(true));
  Reflect.set(agentManager, "deferPromptUntilPermissionResolved", deferSpy);
  Reflect.set(agentManager, "streamAgent", streamAgentSpy);
  Reflect.set(agentManager, "replaceAgentRun", replaceAgentRunSpy);

  const agentStorage: AgentStorage = Object.create(AgentStorage.prototype);
  Reflect.set(
    agentStorage,
    "get",
    vi.fn(async () => null),
  );

  await sendPromptToAgent({
    agentManager,
    agentStorage,
    agentId: "agent-1",
    prompt: "relay",
    logger: createTestLogger(),
  });

  expect(deferSpy).not.toHaveBeenCalled();
  expect(replaceAgentRunSpy).toHaveBeenCalledWith(
    "agent-1",
    "relay",
    undefined,
    expect.any(Object),
  );
  expect(streamAgentSpy).not.toHaveBeenCalled();
});

function createSteerAgentManager(steerStatus: "accepted" | "unavailable") {
  const agent: ManagedAgent = Object.create(null);
  Reflect.set(agent, "id", "agent-1");
  Reflect.set(agent, "provider", "claude");

  const streamAgentSpy = vi.fn(() => (async function* noop() {})());
  const replaceAgentRunSpy = vi.fn(async () => (async function* noop() {})());
  const steerSpy = vi.fn(async () => ({
    status: steerStatus === "accepted" ? "steered" : "inactive",
  }));
  const agentManager: AgentManager = createAgentManagerStub();
  Reflect.set(
    agentManager,
    "reloadStalePluginSession",
    vi.fn(async () => {}),
  );
  Reflect.set(
    agentManager,
    "steerOrReplaceActiveTurn",
    vi.fn(async () => ({ status: "inactive" })),
  );
  Reflect.set(
    agentManager,
    "getAgent",
    vi.fn(() => agent),
  );
  Reflect.set(agentManager, "tryRunOutOfBand", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "hasInFlightRun", vi.fn().mockReturnValue(true));
  Reflect.set(agentManager, "hasPendingPermissions", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "deferPromptUntilPermissionResolved", vi.fn());
  Reflect.set(agentManager, "streamAgent", streamAgentSpy);
  Reflect.set(agentManager, "replaceAgentRun", replaceAgentRunSpy);
  Reflect.set(agentManager, "steerOrReplaceActiveTurn", steerSpy);

  const agentStorage: AgentStorage = Object.create(AgentStorage.prototype);
  Reflect.set(
    agentStorage,
    "get",
    vi.fn(async () => null),
  );

  return { agentManager, agentStorage, streamAgentSpy, replaceAgentRunSpy, steerSpy };
}

test("sendPromptToAgent steers the live turn without interrupting when steer is accepted", async () => {
  const { agentManager, agentStorage, streamAgentSpy, replaceAgentRunSpy, steerSpy } =
    createSteerAgentManager("accepted");

  const result = await sendPromptToAgent({
    agentManager,
    agentStorage,
    agentId: "agent-1",
    prompt: "steer me",
    activeTurnBehavior: "steer",
    logger: createTestLogger(),
  });

  expect(steerSpy).toHaveBeenCalledWith("agent-1", "steer me", undefined, expect.any(Object));
  expect(result).toEqual({ disposition: "steered" });
  expect(replaceAgentRunSpy).not.toHaveBeenCalled();
  expect(streamAgentSpy).not.toHaveBeenCalled();
});

test("sendPromptToAgent falls back to interrupt when steering is unavailable", async () => {
  const { agentManager, agentStorage, replaceAgentRunSpy, steerSpy } =
    createSteerAgentManager("unavailable");

  const result = await sendPromptToAgent({
    agentManager,
    agentStorage,
    agentId: "agent-1",
    prompt: "steer me",
    activeTurnBehavior: "steer",
    logger: createTestLogger(),
  });

  expect(steerSpy).toHaveBeenCalledTimes(1);
  expect(replaceAgentRunSpy).toHaveBeenCalledWith(
    "agent-1",
    "steer me",
    undefined,
    expect.any(Object),
  );
  expect(result).toMatchObject({ disposition: "turn_started", started: expect.any(Promise) });
});

test("sendPromptToAgent interrupts (never steers) when behavior is left default", async () => {
  const { agentManager, agentStorage, replaceAgentRunSpy, steerSpy } =
    createSteerAgentManager("accepted");

  await sendPromptToAgent({
    agentManager,
    agentStorage,
    agentId: "agent-1",
    prompt: "no steer",
    logger: createTestLogger(),
  });

  expect(steerSpy).not.toHaveBeenCalled();
  expect(replaceAgentRunSpy).toHaveBeenCalledWith(
    "agent-1",
    "no steer",
    undefined,
    expect.any(Object),
  );
});

test("finish notifications tell the parent the child's last assistant message", async () => {
  const scenario = createFinishNotificationScenario({
    childLastAssistantMessage: "Implemented the cleanup and all checks pass.",
  });

  scenario.startWatchingChild();
  const parentPrompt = await scenario.finishChildAndReadParentPrompt();

  expect(parseAgentMessages(parentPrompt)).toMatchObject([
    {
      source: {
        kind: "agent-notification",
        agentId: "child-agent",
        title: "Child Agent",
        event: "finished",
      },
      text: "Agent child-agent (Child Agent) finished.\n\n<agent-response>\nImplemented the cleanup and all checks pass.\n</agent-response>",
    },
  ]);
});

test("detaching a child ends its parent-owned finish notification", async () => {
  const scenario = createFinishNotificationScenario({
    childParentAgentId: null,
    requireParentOwnership: true,
  });
  scenario.startWatchingChild();
  scenario.finishChild();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(scenario.wasParentPrompted()).toBe(false);
});

test("follow-up finish notifications do not require a parent relationship", async () => {
  const scenario = createFinishNotificationScenario({ childParentAgentId: "another-agent" });

  scenario.startWatchingChild();
  const parentPrompt = await scenario.finishChildAndReadParentPrompt();

  expect(parentPrompt).toContain("Agent child-agent (Child Agent) finished.");
});

test("finish notifications log a rejected parent prompt without an unhandled rejection", async () => {
  const captured = createCapturedLogger();
  const scenario = createFinishNotificationScenario({
    parentPromptError: new Error("parent provider rejected replacement"),
    logger: captured.logger,
  });

  scenario.startWatchingChild();
  await scenario.finishChildAndReadParentPrompt();
  await captured.nextRecord;

  // A failed dispatch keeps the notice queued and holds the queue (Paseo #11915); the failure
  // is logged by the delivery instead of dropping the notice.
  await vi.waitFor(() =>
    expect(captured.records).toContainEqual(
      expect.objectContaining({
        msg: "Agent message delivery failed",
        agentId: "caller-agent",
        err: expect.objectContaining({ message: "parent provider rejected replacement" }),
      }),
    ),
  );
});

it("does not notify archived callers", async () => {
  let subscriber: ((event: AgentManagerEvent) => void) | null = null;

  const childAgent: ManagedAgent = Object.create(null);
  Reflect.set(childAgent, "id", "child-agent");
  Reflect.set(childAgent, "lifecycle", "idle");
  Reflect.set(childAgent, "config", { title: "Child Agent" });
  Reflect.set(childAgent, "pendingPermissions", new Map());

  const callerAgent: ManagedAgent = Object.create(null);
  Reflect.set(callerAgent, "id", "caller-agent");
  Reflect.set(callerAgent, "lifecycle", "idle");
  Reflect.set(callerAgent, "config", { title: "Caller Agent" });
  Reflect.set(callerAgent, "pendingPermissions", new Map());

  const streamAgentSpy = vi.fn(() => (async function* noop() {})());
  const replaceAgentRunSpy = vi.fn(() => (async function* noop() {})());

  const agentManager: AgentManager = createAgentManagerStub();
  Reflect.set(
    agentManager,
    "reloadStalePluginSession",
    vi.fn(async () => {}),
  );
  Reflect.set(
    agentManager,
    "steerOrReplaceActiveTurn",
    vi.fn(async () => ({ status: "inactive" })),
  );
  Reflect.set(
    agentManager,
    "getAgent",
    vi.fn((agentId: string) => {
      if (agentId === "child-agent") {
        return childAgent;
      }
      if (agentId === "caller-agent") {
        return callerAgent;
      }
      return null;
    }),
  );
  Reflect.set(
    agentManager,
    "subscribe",
    vi.fn((callback: (event: AgentManagerEvent) => void) => {
      subscriber = callback;
      return () => {
        subscriber = null;
      };
    }),
  );
  Reflect.set(agentManager, "hasInFlightRun", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "hasPendingPermissions", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "deferPromptUntilPermissionResolved", vi.fn());
  Reflect.set(agentManager, "streamAgent", streamAgentSpy);
  Reflect.set(agentManager, "replaceAgentRun", replaceAgentRunSpy);

  const agentStorageGetSpy = vi.fn(async (agentId: string) =>
    agentId === "caller-agent" ? { archivedAt: "2024-01-01" } : null,
  );
  const agentStorage: AgentStorage = Object.create(AgentStorage.prototype);
  Reflect.set(agentStorage, "get", agentStorageGetSpy);

  setupFinishNotification({
    agentManager,
    agentStorage,
    childAgentId: "child-agent",
    callerAgentId: "caller-agent",
    logger: createTestLogger(),
  });

  expect(subscriber).not.toBeNull();

  childAgent.lifecycle = "running";
  subscriber?.({
    type: "agent_state",
    agent: childAgent,
  });

  childAgent.lifecycle = "idle";
  subscriber?.({
    type: "agent_state",
    agent: childAgent,
  });
  subscriber?.({
    type: "agent_stream",
    agentId: "child-agent",
    event: { type: "turn_completed", provider: "codex" },
  });

  await vi.waitFor(() => {
    expect(agentStorageGetSpy).toHaveBeenCalledWith("caller-agent");
  });

  expect(streamAgentSpy).not.toHaveBeenCalled();
  expect(replaceAgentRunSpy).not.toHaveBeenCalled();
});
