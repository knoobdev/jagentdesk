import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PARENT_AGENT_ID_LABEL } from "@jagentdesk/protocol/agent-labels";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { createTestAgentClients } from "../test-utils/fake-agent-client.js";
import { AgentManager, type HostToolPermissionRequest } from "./agent-manager.js";
import { startAgentRun } from "./agent-prompt.js";
import type { AgentPermissionResponse } from "./agent-sdk-types.js";
import { AgentStorage } from "./agent-storage.js";
import { RemoteApprovalAccessDenied, RemoteApprovalStore } from "./remote-approvals.js";

// ADR-0096: the one permission gate with standing approvals for remote machines.

const logger = createTestLogger();
const PC = { key: "device:pc-1", label: "Office PC" };
const BUILD = { key: "ssh:srv_build", label: "Build box" };
const PERSON = { grantor: { canManageHost: true } };
const PAIRED_DEVICE = { grantor: { canManageHost: false } };

function runOn(target: { key: string; label: string }): HostToolPermissionRequest {
  return {
    name: "remote_run",
    kind: "tool",
    title: `Run on ${target.label}`,
    description: "make test",
    input: { command: "make test" },
    remoteTarget: target,
  };
}

let workdir: string;
let manager: AgentManager;
let store: RemoteApprovalStore;

function newManager(): AgentManager {
  return new AgentManager({
    clients: createTestAgentClients(),
    registry: new AgentStorage(join(workdir, "agents"), logger),
    remoteApprovals: store,
    logger,
  });
}

async function createChat(parentId?: string): Promise<string> {
  const agent = await manager.createAgent(
    { provider: "codex", cwd: workdir, modeId: "default" },
    undefined,
    {
      workspaceId: undefined,
      ...(parentId ? { labels: { [PARENT_AGENT_ID_LABEL]: parentId } } : {}),
    },
  );
  return agent.id;
}

function pendingIds(agentId: string): string[] {
  return [...(manager.getAgent(agentId)?.pendingPermissions.keys() ?? [])];
}

/** Asks and reports whether a card appeared; resolves the decision promise separately. */
async function ask(
  agentId: string,
  request: HostToolPermissionRequest,
): Promise<{ card: string | null; decision: Promise<AgentPermissionResponse> }> {
  const before = new Set(pendingIds(agentId));
  const state = { settled: false };
  const decision = manager.requestHostToolPermission(agentId, request).finally(() => {
    state.settled = true;
  });
  // Let the rule lookup (file read, lineage walk) finish.
  for (let i = 0; i < 20; i++) {
    if (state.settled || pendingIds(agentId).some((id) => !before.has(id))) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const card = pendingIds(agentId).find((id) => !before.has(id)) ?? null;
  return { card, decision };
}

/** The decision if it settled within a short wait, else "waiting". */
async function settledWithin(
  decision: Promise<AgentPermissionResponse>,
): Promise<AgentPermissionResponse | "waiting"> {
  return Promise.race([
    decision,
    new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 100)),
  ]);
}

/** Starts a turn whose provider tool call waits on a provider permission card. */
async function startWaitingTurn(agentId: string): Promise<string> {
  await startAgentRun(manager, agentId, "sleep", logger);
  for (let i = 0; i < 200 && pendingIds(agentId).length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const providerCard = pendingIds(agentId)[0];
  if (!providerCard) throw new Error("the provider never asked");
  return providerCard;
}

/** Grants Always allow from another chat's card for the same machine. */
async function alwaysAllowFromAnotherChat(target: { key: string; label: string }): Promise<void> {
  const other = await createChat();
  const card = await ask(other, runOn(target));
  await manager.respondToPermission(
    other,
    card.card!,
    { behavior: "allow", selectedActionId: "allow_always" },
    PERSON,
  );
}

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "remote-approvals-gate-"));
  store = new RemoteApprovalStore({ home: workdir, logger });
  manager = newManager();
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

describe("requestHostToolPermission with a remote target", () => {
  test("without a rule every call shows a card with the four actions", async () => {
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    expect(first.card).not.toBeNull();
    const request = manager.getAgent(chat)!.pendingPermissions.get(first.card!)!;
    expect(request.actions?.map((action) => action.label)).toEqual([
      "Allow once",
      "Allow in this chat",
      "Always allow on Office PC",
      "Deny",
    ]);
    expect(request.metadata).toMatchObject({ remoteApproval: PC });
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_once" },
      PERSON,
    );
    await expect(first.decision).resolves.toMatchObject({ behavior: "allow" });

    const second = await ask(chat, runOn(PC));
    expect(second.card).not.toBeNull();
    expect((await store.snapshot()).rules).toEqual([]);
  });

  test("Allow in this chat covers the chat and its children, not another chat or machine", async () => {
    const chat = await createChat();
    const child = await createChat(chat);
    const grandchild = await createChat(child);
    const other = await createChat();

    const first = await ask(chat, runOn(PC));
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_chat" },
      PERSON,
    );
    await expect(first.decision).resolves.toMatchObject({ behavior: "allow" });

    for (const agentId of [chat, child, grandchild]) {
      const again = await ask(agentId, runOn(PC));
      expect(again.card).toBeNull();
      await expect(again.decision).resolves.toEqual({ behavior: "allow" });
    }
    expect((await ask(other, runOn(PC))).card).not.toBeNull();
    expect((await ask(chat, runOn(BUILD))).card).not.toBeNull();
    expect((await store.snapshot()).rules[0]!.lastUsedAt_ms).not.toBeNull();
  });

  test("Always allow covers every chat for that machine only", async () => {
    const chat = await createChat();
    const other = await createChat();
    const first = await ask(chat, runOn(BUILD));
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_always" },
      PERSON,
    );
    expect((await ask(other, runOn(BUILD))).card).toBeNull();
    expect((await ask(other, runOn(PC))).card).not.toBeNull();
  });

  test("a session without daemon.manage cannot Always allow; the card keeps waiting", async () => {
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    await expect(
      manager.respondToPermission(
        chat,
        first.card!,
        { behavior: "allow", selectedActionId: "allow_always" },
        PAIRED_DEVICE,
      ),
    ).rejects.toBeInstanceOf(RemoteApprovalAccessDenied);
    expect(pendingIds(chat)).toContain(first.card);
    expect((await store.snapshot()).rules).toEqual([]);
    // It may still allow in this chat.
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_chat" },
      PAIRED_DEVICE,
    );
    await expect(first.decision).resolves.toMatchObject({ behavior: "allow" });
  });

  test("an answer without a person (agent tool, automation) cannot create a rule", async () => {
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    for (const selectedActionId of ["allow_chat", "allow_always"]) {
      await expect(
        manager.respondToPermission(chat, first.card!, { behavior: "allow", selectedActionId }),
      ).rejects.toBeInstanceOf(RemoteApprovalAccessDenied);
    }
    expect(pendingIds(chat)).toContain(first.card);
    expect((await store.snapshot()).rules).toEqual([]);
  });

  test("alwaysAsk and calls without a target ignore every rule and the bypass switch", async () => {
    const chat = await createChat();
    await store.grant({ kind: "host" }, PC);
    await store.setBypass(true);
    expect((await ask(chat, { ...runOn(PC), alwaysAsk: true })).card).not.toBeNull();
    const plain: HostToolPermissionRequest = { name: "device_click", kind: "tool", title: "Press" };
    expect((await ask(chat, plain)).card).not.toBeNull();
  });

  test("the bypass switch approves every machine", async () => {
    const chat = await createChat();
    await store.setBypass(true);
    expect((await ask(chat, runOn(BUILD))).card).toBeNull();
    expect((await ask(chat, runOn(PC))).card).toBeNull();
  });

  test("a standing answer also releases the other waiting cards it covers", async () => {
    const chat = await createChat();
    const child = await createChat(chat);
    const other = await createChat();
    const fromChat = await ask(chat, runOn(PC));
    const fromChild = await ask(child, runOn(PC));
    const fromOther = await ask(other, runOn(PC));
    const otherMachine = await ask(child, runOn(BUILD));

    await manager.respondToPermission(
      chat,
      fromChat.card!,
      { behavior: "allow", selectedActionId: "allow_chat" },
      PERSON,
    );
    await expect(fromChild.decision).resolves.toEqual({ behavior: "allow" });
    expect(pendingIds(child)).toEqual([otherMachine.card]);
    expect(pendingIds(other)).toEqual([fromOther.card]);
  });

  test("Remove takes effect on the next call", async () => {
    const chat = await createChat();
    const rule = await store.grant({ kind: "chat", agentId: chat }, PC);
    expect((await ask(chat, runOn(PC))).card).toBeNull();
    await store.remove(rule.id);
    expect((await ask(chat, runOn(PC))).card).not.toBeNull();
  });

  test("archiving the chat ends its rules", async () => {
    const chat = await createChat();
    await store.grant({ kind: "chat", agentId: chat }, PC);
    await store.grant({ kind: "host" }, BUILD);
    await manager.archiveAgent(chat);
    expect((await store.snapshot()).rules.map((rule) => rule.target.key)).toEqual([BUILD.key]);
  });

  test("rules survive a restart", async () => {
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_always" },
      PERSON,
    );
    store = new RemoteApprovalStore({ home: workdir, logger });
    manager = newManager();
    const next = await createChat();
    expect((await ask(next, runOn(PC))).card).toBeNull();
  });

  test("an approved call still runs when saving its use fails", async () => {
    const chat = await createChat();
    await store.grant({ kind: "chat", agentId: chat }, PC);
    chmodSync(workdir, 0o500);
    try {
      const again = await ask(chat, runOn(PC));
      expect(again.card).toBeNull();
      await expect(again.decision).resolves.toEqual({ behavior: "allow" });
      await store.idle();
    } finally {
      chmodSync(workdir, 0o700);
    }
  });

  test("Deny records nothing", async () => {
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "deny", selectedActionId: "deny" },
      PERSON,
    );
    await expect(first.decision).resolves.toMatchObject({ behavior: "deny" });
    expect((await store.snapshot()).rules).toEqual([]);
  });

  test("the daemon logs the rule and target of an auto-approval, never the command", async () => {
    const lines: string[] = [];
    const logged = pino({ level: "info" }, { write: (line: string) => void lines.push(line) });
    manager = new AgentManager({
      clients: createTestAgentClients(),
      registry: new AgentStorage(join(workdir, "agents"), logger),
      remoteApprovals: store,
      logger: logged,
    });
    const chat = await createChat();
    const first = await ask(chat, runOn(PC));
    await manager.respondToPermission(
      chat,
      first.card!,
      { behavior: "allow", selectedActionId: "allow_chat" },
      PERSON,
    );
    await ask(chat, runOn(PC));
    const approvals = lines.filter((line) => line.includes("standing approval"));
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toContain(PC.key);
    expect(approvals[0]).toContain("remote_run");
    expect(lines.join("\n")).not.toContain("make test");
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(join(workdir, "remote-approvals.json"), "utf8")).not.toContain(
      "make test",
    );
  });
});

describe("a remote card that is no longer waiting never runs later", () => {
  test("a cancelled turn denies its card, and a later rule does not release it", async () => {
    const chat = await createChat();
    await startWaitingTurn(chat);
    const card = await ask(chat, runOn(PC));
    expect(card.card).not.toBeNull();

    await manager.cancelAgentRun(chat);
    expect(pendingIds(chat)).toEqual([]);
    expect(await settledWithin(card.decision)).toMatchObject({ behavior: "deny" });

    await alwaysAllowFromAnotherChat(PC);
    expect(await card.decision).toMatchObject({ behavior: "deny" });
  });

  test("closing the chat denies its waiting cards", async () => {
    const chat = await createChat();
    const card = await ask(chat, runOn(PC));
    await manager.closeAgent(chat);
    expect(await settledWithin(card.decision)).toMatchObject({ behavior: "deny" });
    await alwaysAllowFromAnotherChat(PC);
    expect(await card.decision).toMatchObject({ behavior: "deny" });
  });

  test("archiving the chat denies its waiting cards", async () => {
    const chat = await createChat();
    const card = await ask(chat, runOn(PC));
    await manager.archiveAgent(chat);
    expect(await settledWithin(card.decision)).toMatchObject({ behavior: "deny" });
  });

  test("an answer through another chat does not settle the card", async () => {
    const chat = await createChat();
    const other = await createChat();
    const card = await ask(chat, runOn(PC));
    await manager
      .respondToPermission(
        other,
        card.card!,
        { behavior: "allow", selectedActionId: "allow_once" },
        PERSON,
      )
      .catch(() => undefined);
    expect(await settledWithin(card.decision)).toBe("waiting");
    expect(pendingIds(chat)).toContain(card.card);
  });

  test("a card stays listed and answerable when the provider's own cards are refreshed", async () => {
    const chat = await createChat();
    const providerCard = await startWaitingTurn(chat);
    const card = await ask(chat, runOn(PC));
    // Answering the provider's card re-reads the session's pending list.
    await manager.respondToPermission(chat, providerCard, { behavior: "allow" }, PERSON);
    expect(pendingIds(chat)).toContain(card.card);

    await alwaysAllowFromAnotherChat(PC);
    expect(await settledWithin(card.decision)).toEqual({ behavior: "allow" });
    await manager.cancelAgentRun(chat);
  });
});
