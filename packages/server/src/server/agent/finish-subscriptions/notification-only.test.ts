import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import { AgentManager } from "../agent-manager.js";
import { parseAgentMessages } from "../agent-messages/index.js";
import {
  closeAgentMessageDelivery,
  configureAgentMessageDelivery,
  getAgentMessageDelivery,
  setupFinishNotification,
} from "../agent-prompt.js";
import type {
  AgentCapabilityFlags,
  AgentClient,
  AgentPersistenceHandle,
  AgentPromptInput,
  AgentRunResult,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
} from "../agent-sdk-types.js";
import { AgentStorage } from "../agent-storage.js";
import {
  configureFinishSubscriptions,
  FinishSubscriptionStore,
  suspendFinishNotifications,
} from "./index.js";

/**
 * Paseo #11969 ported onto JAgentDesk's local finish subscriptions (agent-prompt.ts): queued
 * finish notices (`agent-notification`) and turns that finish notices alone started are not the
 * child's pending work, so two agents that wait on each other settle instead of waking each other
 * forever. Real prompts, batched or steered into such a turn, and background wakeups still count.
 */

const CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: false,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: true,
};

interface TurnRecord {
  turnId: string;
  prompt: string;
  steers: string[];
}

function promptText(prompt: AgentPromptInput): string {
  if (typeof prompt === "string") return prompt;
  return prompt.map((block) => (block.type === "text" ? block.text : "")).join("\n");
}

function isNotificationOnlyText(text: string): boolean {
  const parsed = parseAgentMessages(text);
  return Boolean(
    parsed?.length && parsed.every((message) => message.source?.kind === "agent-notification"),
  );
}

class ControllableSession implements AgentSession {
  readonly capabilities = CAPABILITIES;
  readonly id = randomUUID();
  readonly provider = "codex";
  readonly turns: TurnRecord[] = [];
  readonly steers: string[] = [];
  pendingWakeup = false;
  onTurnStart?: (turn: TurnRecord) => string | null;
  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  private turnSeq = 0;
  private activeTurnId: string | null = null;

  constructor(canSteer: boolean) {
    if (!canSteer) this.steerActiveTurn = undefined;
  }

  hasPendingWakeup(): boolean {
    return this.pendingWakeup;
  }

  async run(): Promise<AgentRunResult> {
    return { sessionId: this.id, finalText: "", timeline: [] };
  }

  subscribe(callback: (event: AgentStreamEvent) => void): () => void {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  push(event: AgentStreamEvent): void {
    for (const listener of this.subscribers) listener(event);
  }

  async startTurn(prompt: AgentPromptInput): Promise<{ turnId: string }> {
    const turnId = `turn-${++this.turnSeq}`;
    this.activeTurnId = turnId;
    const record: TurnRecord = { turnId, prompt: promptText(prompt), steers: [] };
    this.turns.push(record);
    queueMicrotask(() => {
      this.push({ type: "turn_started", provider: this.provider, turnId });
      const reply = this.onTurnStart?.(record);
      if (reply !== undefined && reply !== null) this.completeTurn(reply, turnId);
    });
    return { turnId };
  }

  steerActiveTurn?: AgentSession["steerActiveTurn"] = async (prompt, options) => {
    if (options.expectedTurnId !== this.activeTurnId) return { status: "unavailable" };
    const text = promptText(prompt);
    this.steers.push(text);
    this.turns.find((turn) => turn.turnId === this.activeTurnId)?.steers.push(text);
    return { status: "accepted" };
  };

  completeTurn(reply: string, turnId = this.activeTurnId): void {
    if (!turnId || this.activeTurnId !== turnId) return;
    this.activeTurnId = null;
    this.push({
      type: "timeline",
      provider: this.provider,
      item: { type: "assistant_message", text: reply },
    });
    this.push({ type: "turn_completed", provider: this.provider, turnId });
  }

  startAutonomousTurn(reply: string): void {
    const turnId = `auto-${++this.turnSeq}`;
    this.activeTurnId = turnId;
    this.push({ type: "turn_started", provider: this.provider, turnId });
    queueMicrotask(() => this.completeTurn(reply, turnId));
  }

  toolCall(callId: string): void {
    for (const status of ["running", "completed"] as const) {
      this.push({
        type: "timeline",
        provider: this.provider,
        item: {
          type: "tool_call",
          callId,
          name: "Bash",
          status,
          error: null,
          detail: {
            type: "shell",
            command: "true",
            output: "",
            exitCode: status === "completed" ? 0 : null,
          },
        },
      });
    }
  }

  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {}
  async getRuntimeInfo() {
    return { provider: this.provider, sessionId: this.id, model: null, modeId: null };
  }
  async getAvailableModes() {
    return [];
  }
  async getCurrentMode() {
    return null;
  }
  async setMode(): Promise<void> {}
  getPendingPermissions() {
    return [];
  }
  async respondToPermission(): Promise<void> {}
  describePersistence(): AgentPersistenceHandle {
    return { provider: this.provider, sessionId: this.id };
  }
  async interrupt(): Promise<void> {
    const turnId = this.activeTurnId;
    this.activeTurnId = null;
    if (turnId) this.push({ type: "turn_canceled", provider: this.provider, turnId, reason: "" });
  }
  async close(): Promise<void> {}
}

async function until(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function openDaemon(options: {
  canSteer: boolean;
  manualTimers?: boolean;
  onTurnStart?: (turn: TurnRecord) => string | null;
}) {
  const home = await mkdtemp(join(tmpdir(), "jagentdesk-finish-notice-only-"));
  homes.push(home);
  const logger = createTestLogger();
  const storage = new AgentStorage(join(home, "agents"), logger);
  await storage.initialize();
  let created: ControllableSession | null = null;
  const client: AgentClient = {
    provider: "codex",
    capabilities: CAPABILITIES,
    async isAvailable() {
      return true;
    },
    async createSession() {
      created = new ControllableSession(options.canSteer);
      created.onTurnStart = options.onTurnStart;
      return created;
    },
    async resumeSession() {
      throw new Error("not resumable");
    },
  } as unknown as AgentClient;
  const manager = new AgentManager({ clients: { codex: client }, registry: storage, logger });
  const pendingTimers = new Set<() => void>();
  configureAgentMessageDelivery(manager, {
    schedule: options.manualTimers
      ? (_delayMs, callback) => {
          pendingTimers.add(callback);
          return () => pendingTimers.delete(callback);
        }
      : (_delayMs, callback) => {
          const timer = setTimeout(callback, 10);
          return () => clearTimeout(timer);
        },
  });
  const store = FinishSubscriptionStore.forHome(home, logger);
  configureFinishSubscriptions(manager, store);
  const context = { agentManager: manager, agentStorage: storage, logger };
  const delivery = getAgentMessageDelivery(context);

  async function createAgent(title: string) {
    created = null;
    const agent = await manager.createAgent(
      { provider: "codex", cwd: home, title } as AgentSessionConfig,
      undefined,
      { workspaceId: undefined },
    );
    return { id: agent.id, session: created! as ControllableSession };
  }

  function sendHumanPrompt(recipientId: string, text: string) {
    return delivery.enqueue({ recipientId, text, activeTurnBehavior: "queue" });
  }

  /** send_agent_prompt with notifyOnFinish: the caller watches the child, then the message queues. */
  async function sendAgentPrompt(
    callerId: string,
    childId: string,
    text: string,
    behavior: "steer" | "queue" = "steer",
  ) {
    const registration = setupFinishNotification({
      agentManager: manager,
      agentStorage: storage,
      childAgentId: childId,
      callerAgentId: callerId,
      logger,
    });
    await registration.ready;
    return delivery.enqueue({
      recipientId: childId,
      text,
      source: { kind: "agent-message", agentId: callerId },
      activeTurnBehavior: behavior,
    });
  }

  async function tickTimers() {
    const due = Array.from(pendingTimers);
    pendingTimers.clear();
    for (const callback of due) callback();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  /**
   * Runs the quiet windows and answers every turn that finish notices alone started, until no
   * watch is left or the round limit is hit (a wake loop never runs out of rounds).
   */
  async function drive(agents: Array<{ id: string; session: ControllableSession }>, rounds = 8) {
    for (let round = 0; round < rounds; round++) {
      await tickTimers();
      for (const agent of agents) {
        const turn = agent.session.turns.at(-1);
        if (
          turn &&
          manager.getAgent(agent.id)?.lifecycle === "running" &&
          isNotificationOnlyText(turn.prompt)
        )
          agent.session.completeTurn("ack", turn.turnId);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (
        (await store.list()).length === 0 &&
        !agents.some((agent) => delivery.hasPending(agent.id))
      )
        return;
    }
  }

  function notificationsReceived(session: ControllableSession): number {
    let count = 0;
    for (const text of [...session.turns.map((turn) => turn.prompt), ...session.steers]) {
      count +=
        parseAgentMessages(text)?.filter((message) => message.source?.kind === "agent-notification")
          .length ?? 0;
    }
    return count;
  }

  /** The inputs of the child's own pending work (`ownPendingWork` in agent-prompt.ts). */
  function ownPendingWork(agentId: string) {
    const work: string[] = [];
    if (manager.hasPendingTurnWork(agentId)) work.push("turn");
    if (manager.hasPendingWakeup(agentId)) work.push("background work");
    if (delivery.hasPending(agentId, { includeNotifications: false })) work.push("queued messages");
    return work;
  }

  async function close() {
    suspendFinishNotifications(manager);
    await closeAgentMessageDelivery(manager);
    for (const agent of manager.listAgents()) await manager.closeAgent(agent.id);
    await storage.flush();
  }

  return {
    manager,
    store,
    delivery,
    createAgent,
    sendHumanPrompt,
    sendAgentPrompt,
    tickTimers,
    drive,
    notificationsReceived,
    ownPendingWork,
    close,
  };
}

describe("finish-notice-only turns and queues are not pending work (Paseo #11969)", () => {
  test("reciprocal watches settle when finish notices queue on providers that cannot steer", async () => {
    const daemon = await openDaemon({
      canSteer: false,
      onTurnStart: (turn) => (isNotificationOnlyText(turn.prompt) ? "Acknowledged" : null),
    });
    try {
      const a = await daemon.createAgent("Agent A");
      const b = await daemon.createAgent("Agent B");
      await daemon.sendHumanPrompt(a.id, "Start A work");
      await daemon.sendHumanPrompt(b.id, "Start B work");
      await until(() => a.session.turns.length === 1 && b.session.turns.length === 1);

      await daemon.sendAgentPrompt(a.id, b.id, "Check B status", "queue");
      await daemon.sendAgentPrompt(b.id, a.id, "Check A status", "queue");
      b.session.completeTurn("B turn 1 done");
      a.session.completeTurn("A turn 1 done");
      await until(() => a.session.turns.length === 2 && b.session.turns.length === 2);

      // B finishes while A still runs, so B's notice waits in A's queue as A finishes.
      b.session.completeTurn("B turn 2 done");
      await until(() => daemon.delivery.hasPending(a.id));
      expect(daemon.ownPendingWork(a.id)).toEqual(["turn"]);
      a.session.completeTurn("A turn 2 done");

      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
      await until(
        () =>
          daemon.manager.getAgent(a.id)?.lifecycle === "idle" &&
          daemon.manager.getAgent(b.id)?.lifecycle === "idle",
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(daemon.notificationsReceived(a.session)).toBeLessThanOrEqual(2);
      expect(daemon.notificationsReceived(b.session)).toBeLessThanOrEqual(2);
    } finally {
      await daemon.close();
    }
  });

  test("reciprocal watches settle when finish notices steer by default (Paseo #11915)", async () => {
    const daemon = await openDaemon({ canSteer: true, manualTimers: true });
    try {
      const a = await daemon.createAgent("Agent A");
      const b = await daemon.createAgent("Agent B");
      await daemon.sendHumanPrompt(a.id, "Task A");
      await daemon.sendHumanPrompt(b.id, "Task B");
      await daemon.tickTimers();
      await until(() => a.session.turns.length === 1 && b.session.turns.length === 1);

      await daemon.sendAgentPrompt(a.id, b.id, "Ask B");
      await daemon.sendAgentPrompt(b.id, a.id, "Ask A");
      await daemon.tickTimers();
      await until(() => a.session.steers.length === 1 && b.session.steers.length === 1);
      // Tool work after the agent messages, so neither turn end is suppressed as already reported.
      a.session.toolCall("a-tool");
      b.session.toolCall("b-tool");

      // B ends its turn while A still runs: A hears "B finished, still waiting on you". A's turn
      // end then waits for that notice, which starts A's notice-only turn.
      b.session.completeTurn("B done");
      await until(() => daemon.delivery.hasPending(a.id));
      a.session.completeTurn("A done");
      await daemon.drive([a, b]);
      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
      // A: B's interim notice, then B's final one. B: A's final notice. Nothing answers after that.
      expect(a.session.turns).toHaveLength(3);
      expect(b.session.turns).toHaveLength(2);
      expect(daemon.notificationsReceived(a.session)).toBe(2);
      expect(daemon.notificationsReceived(b.session)).toBe(1);
    } finally {
      await daemon.close();
    }
  });

  test("reciprocal watches with background work (Paseo #11853) do not wake each other in a loop", async () => {
    const daemon = await openDaemon({
      canSteer: true,
      onTurnStart: (turn) => (isNotificationOnlyText(turn.prompt) ? "." : null),
    });
    try {
      const a = await daemon.createAgent("Agent A");
      const b = await daemon.createAgent("Agent B");
      a.session.pendingWakeup = true;
      b.session.pendingWakeup = true;
      await daemon.sendHumanPrompt(a.id, "Start A bg");
      await daemon.sendHumanPrompt(b.id, "Start B bg");
      await until(() => a.session.turns.length === 1 && b.session.turns.length === 1);

      await daemon.sendAgentPrompt(a.id, b.id, "Watch B");
      await daemon.sendAgentPrompt(b.id, a.id, "Watch A");
      await until(() => a.session.steers.length === 1 && b.session.steers.length === 1);
      a.session.toolCall("a-tool");
      b.session.toolCall("b-tool");

      b.session.completeTurn("B waiting on bg");
      await until(() => daemon.notificationsReceived(a.session) >= 1);
      a.session.completeTurn("A waiting on bg");
      await until(() => daemon.notificationsReceived(b.session) >= 1);

      // Time for any feedback turn to fire.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(daemon.notificationsReceived(a.session)).toBe(1);
      expect(daemon.notificationsReceived(b.session)).toBe(1);
      expect(await daemon.store.list()).toHaveLength(2);

      // Once the background work settles on both sides, both get final notices and clear.
      a.session.pendingWakeup = false;
      a.session.startAutonomousTurn("A bg done");
      await until(() => daemon.notificationsReceived(b.session) === 2);
      b.session.pendingWakeup = false;
      b.session.startAutonomousTurn("B bg done");
      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
    } finally {
      await daemon.close();
    }
  });

  test("a parent and child watching each other while the parent waits on another child do not loop (Paseo #11589)", async () => {
    const daemon = await openDaemon({
      canSteer: true,
      onTurnStart: (turn) => (isNotificationOnlyText(turn.prompt) ? "Noted" : null),
    });
    try {
      const parent = await daemon.createAgent("Parent");
      const c1 = await daemon.createAgent("Child 1");
      const c2 = await daemon.createAgent("Child 2");
      await daemon.sendHumanPrompt(parent.id, "Parent work");
      await until(() => parent.session.turns.length === 1);

      await daemon.sendAgentPrompt(parent.id, c1.id, "C1 task");
      await daemon.sendAgentPrompt(parent.id, c2.id, "C2 long task");
      await until(() => c1.session.turns.length === 1 && c2.session.turns.length === 1);

      // C1 reports to Parent and watches it back while C2 runs.
      await daemon.sendAgentPrompt(c1.id, parent.id, "C1 interim report");
      await until(() => parent.session.steers.length === 1);
      c1.session.toolCall("c1-tool");

      c1.session.completeTurn("C1 finished turn 1");
      await until(() => daemon.notificationsReceived(parent.session) >= 1);
      parent.session.completeTurn("Parent finished turn 1");
      await until(() => daemon.notificationsReceived(c1.session) >= 1);

      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(daemon.notificationsReceived(parent.session)).toBe(1);
      expect(daemon.notificationsReceived(c1.session)).toBe(1);

      c2.session.completeTurn("C2 done");
      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
    } finally {
      await daemon.close();
    }
  });

  test("real queued prompts and background wakeups (Paseo #6346) still count as pending work", async () => {
    const daemon = await openDaemon({ canSteer: false, manualTimers: true });
    try {
      const parent = await daemon.createAgent("Parent");
      const child = await daemon.createAgent("Child");

      // The child ends its turn while a real prompt waits in its queue.
      await daemon.sendAgentPrompt(parent.id, child.id, "First task", "queue");
      await daemon.tickTimers();
      await until(() => child.session.turns.length === 1);
      await daemon.sendHumanPrompt(child.id, "Real human follow-up");
      expect(daemon.ownPendingWork(child.id)).toEqual(["turn", "queued messages"]);
      // JAgentDesk judges a turn end once the child's queued messages dispatch: the real prompt
      // starts the next turn, so this turn end is silent and the next one reports.
      child.session.completeTurn("Interim reply");
      await daemon.tickTimers();
      await until(() => child.session.turns.length === 2);
      expect(daemon.ownPendingWork(child.id)).toEqual(["turn"]);
      expect(daemon.notificationsReceived(parent.session)).toBe(0);
      child.session.completeTurn("Final after human prompt");
      await until(() => daemon.delivery.hasPending(parent.id));
      await daemon.tickTimers();
      await until(() => daemon.notificationsReceived(parent.session) === 1);
      expect(parent.session.turns[0]!.prompt).toContain("Final after human prompt");
      parent.session.completeTurn("Parent done");
      await expect.poll(async () => (await daemon.store.list()).length).toBe(0);

      // The child ends its turn with background work that wakes it by itself.
      child.session.pendingWakeup = true;
      await daemon.sendAgentPrompt(parent.id, child.id, "Start bg work", "queue");
      await daemon.tickTimers();
      await until(() => child.session.turns.length === 3);
      child.session.completeTurn("Spawned bg");
      await until(() => daemon.delivery.hasPending(parent.id));
      await daemon.tickTimers();
      await until(() => daemon.notificationsReceived(parent.session) === 2);
      expect(parent.session.turns[1]!.prompt).toContain("background work that will wake it");
      parent.session.completeTurn("Parent ack bg");

      child.session.pendingWakeup = false;
      child.session.startAutonomousTurn("BG complete");
      await until(() => daemon.delivery.hasPending(parent.id));
      await daemon.tickTimers();
      await until(() => daemon.notificationsReceived(parent.session) === 3);
      expect(parent.session.turns[2]!.prompt).toContain("BG complete");
      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
    } finally {
      await daemon.close();
    }
  });

  test("a turn that batches a finish notice with a real prompt is real work", async () => {
    const daemon = await openDaemon({ canSteer: false, manualTimers: true });
    try {
      const parent = await daemon.createAgent("Parent");
      const middle = await daemon.createAgent("Middle");
      const sub = await daemon.createAgent("Sub");

      // Parent watches Middle; Middle watches Sub.
      await daemon.sendAgentPrompt(parent.id, middle.id, "Coordinate", "queue");
      await daemon.sendAgentPrompt(middle.id, sub.id, "Subtask", "queue");
      await daemon.tickTimers();
      await until(() => middle.session.turns.length === 1 && sub.session.turns.length === 1);

      // Sub's notice queues on Middle, and so does a real prompt.
      sub.session.completeTurn("Sub done");
      await until(() => daemon.delivery.hasPending(middle.id));
      expect(daemon.delivery.hasPending(middle.id, { includeNotifications: false })).toBe(false);
      await daemon.sendHumanPrompt(middle.id, "Real prompt batched with notice");
      expect(daemon.delivery.hasPending(middle.id, { includeNotifications: false })).toBe(true);

      // The batch starts Middle's second turn (so this turn end is silent), and that turn is real
      // work while it runs.
      middle.session.completeTurn("Middle waiting on batch");
      await daemon.tickTimers();
      await until(() => middle.session.turns.length === 2);
      expect(isNotificationOnlyText(middle.session.turns[1]!.prompt)).toBe(false);
      expect(daemon.ownPendingWork(middle.id)).toContain("turn");

      // Paseo #12225: Middle's watch on Sub must end first, or Sub still counts as a delegate and
      // Parent hears "still waiting" instead of Middle's final result.
      await until(() => daemon.store.delegatesOf(middle.id).length === 0);
      middle.session.completeTurn("Middle final after mixed batch");
      await until(() => daemon.delivery.hasPending(parent.id));
      await daemon.tickTimers();
      await until(() => daemon.notificationsReceived(parent.session) === 1);
      expect(parent.session.turns[0]!.prompt).toContain("Middle final after mixed batch");
      expect(parent.session.turns[0]!.prompt).not.toContain("It still has");
      await expect.poll(async () => (await daemon.store.list()).length, { timeout: 3000 }).toBe(0);
    } finally {
      await daemon.close();
    }
  });

  test("a real prompt steered into a running notification-only turn makes it real work", async () => {
    const daemon = await openDaemon({ canSteer: true, manualTimers: true });
    try {
      const parent = await daemon.createAgent("Parent");
      const child = await daemon.createAgent("Child");

      await daemon.delivery.enqueue({
        recipientId: child.id,
        source: { kind: "agent-notification", agentId: "other", event: "finished" },
        text: "Other finished",
        activeTurnBehavior: "steer",
      });
      await daemon.tickTimers();
      await until(() => child.session.turns.length === 1);
      expect(daemon.manager.getAgent(child.id)?.lifecycle).toBe("running");
      expect(daemon.ownPendingWork(child.id)).toEqual([]);

      await daemon.delivery.enqueue({
        recipientId: child.id,
        source: { kind: "agent-message", agentId: parent.id },
        text: "Now also do real work",
        activeTurnBehavior: "steer",
      });
      await daemon.tickTimers();
      await until(() => child.session.steers.length === 1);
      expect(daemon.ownPendingWork(child.id)).toContain("turn");

      child.session.completeTurn("Real work done");
      await until(() => daemon.manager.getAgent(child.id)?.lifecycle === "idle");
      expect(daemon.manager.wasTurnNotificationOnly(child.id, "turn-1")).toBe(false);
    } finally {
      await daemon.close();
    }
  });

  test("a notification-only turn is remembered once it ends", async () => {
    const daemon = await openDaemon({ canSteer: false, manualTimers: true });
    try {
      const child = await daemon.createAgent("Child");
      await daemon.delivery.enqueue({
        recipientId: child.id,
        source: { kind: "agent-notification", agentId: "other", event: "finished" },
        text: "Other finished",
        activeTurnBehavior: "steer",
      });
      await daemon.tickTimers();
      await until(() => child.session.turns.length === 1);
      child.session.completeTurn("Noted");
      await until(() => daemon.manager.getAgent(child.id)?.lifecycle === "idle");
      expect(daemon.manager.wasTurnNotificationOnly(child.id, "turn-1")).toBe(true);
    } finally {
      await daemon.close();
    }
  });
});
