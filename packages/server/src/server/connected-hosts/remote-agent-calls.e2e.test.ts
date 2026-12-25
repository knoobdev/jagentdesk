import { afterAll, beforeAll, expect, test } from "vitest";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClient, createTestAgentClients } from "../test-utils/fake-agent-client.js";

// Spec 39.4 / ADR-0095 on two real daemons with the repo's fake provider: an agent on A calls
// agents on B, and A keeps and publishes the "Remote calls" list.

let a: TestJAgentDeskDaemon;
let b: TestJAgentDeskDaemon;
let rootB: string;
let ca: DaemonClient;
let cb: DaemonClient;
let rootA: string;
let work: string;
let serverIdB: string;
let registrationId: string;
let callerId: string;
let oldAgentId: string;

function client(port: number): DaemonClient {
  return new DaemonClient({
    url: `ws://127.0.0.1:${port}/ws`,
    appVersion: "0.14.1",
    reconnect: { enabled: false },
  });
}
/** Isolation before the first start: no usage source reads an account, no real provider runs. */
async function isolatedRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const home = join(root, ".jagentdesk");
  await mkdir(home, { recursive: true });
  await writeFile(
    join(home, "config.json"),
    JSON.stringify({
      version: 1,
      usage: { enabled: false },
      builtinPlugins: Object.fromEntries(
        [
          "claude-usage-source",
          "codex-usage-source",
          "copilot-usage-source",
          "cursor-usage-source",
          "grok-usage-source",
          "kimi-usage-source",
          "minimax-usage-source",
          "omp-usage-source",
          "opencode-go-usage-source",
          "openrouter-host-usage-source",
          "zai-usage-source",
        ].map((id) => [id, { enabled: false }]),
      ),
      agents: {
        providers: Object.fromEntries(
          ["claude", "copilot", "opencode", "pi", "omp", "cursor", "kimi", "kiro", "gemini"].map(
            (id) => [id, { enabled: false }],
          ),
        ),
      },
    }),
  );
  return root;
}
/** A's agents call their JAgentDesk tools through the MCP server the daemon gives their launch. */
function startA(): Promise<TestJAgentDeskDaemon> {
  return createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: rootA,
    cleanup: false,
    agentClients: {
      ...createTestAgentClients(),
      codex: createTestAgentClient("codex", { supportsMcpServers: true }),
    },
  });
}
interface ToolOutcome {
  failed: boolean;
  output: string;
}
/** The caller on A runs one tool call in a turn of its own and the result is read back. */
async function agentCall(tool: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const manager = a.daemon.agentManager;
  const done = () =>
    manager
      .getTimeline(callerId)
      .flatMap((item) =>
        item.type === "tool_call" && item.name === tool && item.status !== "running" ? [item] : [],
      );
  const before = done().length;
  await ca.sendMessage(callerId, `mcp-script: call ${tool} ${JSON.stringify(args)}`);
  const deadline = Date.now() + 60000;
  while (done().length === before) {
    if (Date.now() > deadline) throw new Error(`No result for ${tool}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const item = done().at(-1)!;
  const detail = item.detail as { output?: unknown };
  return { failed: item.status === "failed", output: String(detail.output ?? "") };
}
async function calls(): Promise<RemoteAgentCall[]> {
  return ca.listRemoteAgentCalls(callerId);
}
async function entry(agentId: string): Promise<RemoteAgentCall | undefined> {
  return (await calls()).find((item) => item.agentId === agentId);
}

/** `expect.poll` is only allowed inside a test. */
async function until(check: () => Promise<boolean> | boolean, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting during setup");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  rootA = await isolatedRoot("jad-calls-a-");
  rootB = await isolatedRoot("jad-calls-b-");
  work = await realpath(await mkdtemp(join(tmpdir(), "jad-calls-work-")));
  a = await startA();
  b = await createTestJAgentDeskDaemon({ jagentdeskHomeRoot: rootB });
  ca = client(a.port);
  cb = client(b.port);
  await ca.connect();
  await cb.connect();
  // A39.9: this agent exists on B before A is linked to B and carries no parent label.
  const old = await cb.createAgent({ provider: "codex", cwd: work, title: "Old agent on B" });
  oldAgentId = old.id;
  expect(old.labels ?? {}).toEqual({});
  const caller = await ca.createAgent({
    provider: "codex",
    cwd: work,
    title: "Caller on A",
    modeId: "full-access",
  });
  callerId = caller.id;

  // One-tap linking opens the attempt on B for daemons only (ADR-0095 §7).
  const offer = await cb.beginSasPairing({ purpose: "host-link" });
  let bCode: string | undefined;
  const stop = cb.subscribeRawMessages((message) => {
    if (message.type === "pairing.sas.changed" && message.payload.state === "comparing")
      bCode = message.payload.code;
  });
  const pairing = await ca.beginHostPairing({ connection: offer.link, label: "B" });
  await until(() => bCode !== undefined);
  expect(bCode).toBe(pairing.code);
  await cb.confirmSasPairing(offer.pk, true);
  const host = await ca.confirmHostPairing(pairing.transactionId, true);
  stop();
  serverIdB = host.serverId!;
  registrationId = host.registrationId;
  await until(async () => (await ca.listHosts()).hosts[0]?.status === "connected");
  expect(ca.getLastServerInfoMessage()?.features?.remoteAgentCalls).toBe(true);
}, 90000);

afterAll(async () => {
  await ca?.close();
  await cb?.close().catch(() => undefined);
  await a?.close();
  await b?.close();
  await rm(rootA, { recursive: true, force: true });
  await rm(rootB, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
}, 30000);

/** A command that runs until the file exists. It also ends with the test's folder, so it never outlives the test. */
function waitForFile(path: string): string {
  return `while [ -d ${work} ] && [ ! -f ${path} ]; do sleep 0.1; done`;
}

test("A39.9: an agent on A lists and prompts an old agent on B and gets a finish notice naming B", async () => {
  const hosts = await agentCall("list_hosts", {});
  expect(hosts.failed).toBe(false);
  expect(hosts.output).toContain(serverIdB);
  expect(hosts.output).toContain('"connected"');
  const listed = await agentCall("list_agents", { serverId: serverIdB });
  expect(listed.failed).toBe(false);
  expect(listed.output).toContain(oldAgentId);

  const sent = await agentCall("send_agent_prompt", {
    serverId: serverIdB,
    agentId: oldAgentId,
    prompt: "Say hello to the agent on A",
  });
  expect(sent.failed).toBe(false);

  // B can't look up an agent of A, so the message brings the caller's title and host with it.
  await expect
    .poll(
      () =>
        b.daemon.agentManager
          .getTimeline(oldAgentId)
          .flatMap((item) =>
            item.type === "tool_call" && item.agentMessage ? [item.agentMessage.sender] : [],
          ),
      { timeout: 30000 },
    )
    .toEqual([
      {
        id: callerId,
        serverId: ca.getLastServerInfoMessage()!.serverId,
        title: "Caller on A",
      },
    ]);

  // The old agent received the prompt and answered.
  let seenOnB = "";
  await expect
    .poll(
      () => {
        seenOnB = JSON.stringify(b.daemon.agentManager.getTimeline(oldAgentId));
        return seenOnB.includes("Say hello") && seenOnB.includes("assistant_message");
      },
      { timeout: 30000 },
    )
    .toBe(true)
    .catch((error: unknown) => {
      throw new Error(`${String(error)}\nsent: ${sent.output}\nB: ${seenOnB}`);
    });
  await expect
    .poll(async () => (await cb.fetchAgent(oldAgentId))?.agent.status, { timeout: 30000 })
    .toBe("idle");
  // A's agent was told, naming host B and the target agent.
  await expect
    .poll(
      () => {
        const timeline = JSON.stringify(a.daemon.agentManager.getTimeline(callerId));
        return timeline.includes(`Server: B (${serverIdB})`) && timeline.includes(oldAgentId);
      },
      { timeout: 30000 },
    )
    .toBe(true);
  await expect
    .poll(() => entry(oldAgentId), { timeout: 30000 })
    .toMatchObject({
      serverId: serverIdB,
      hostLabel: "B",
      title: "Old agent on B",
      kind: "prompt",
      status: "finished",
    });
}, 120000);

test("two calls to the same target keep one entry that goes running to finished", async () => {
  const flag = join(work, "release-first-turn");
  const sent = await agentCall("send_agent_prompt", {
    serverId: serverIdB,
    agentId: oldAgentId,
    prompt: `Run shell: ${waitForFile(flag)}`,
    notifyOnFinish: false,
  });
  expect(sent.failed).toBe(false);
  await expect
    .poll(async () => (await cb.fetchAgent(oldAgentId))?.agent.status, { timeout: 30000 })
    .toBe("running");
  expect((await entry(oldAgentId))?.status).toBe("running");
  expect((await calls()).filter((item) => item.agentId === oldAgentId)).toHaveLength(1);
  await writeFile(flag, "");
  await expect
    .poll(async () => (await entry(oldAgentId))?.status, { timeout: 30000 })
    .toBe("finished");
  expect((await calls()).filter((item) => item.agentId === oldAgentId)).toHaveLength(1);
  const file = join(a.jagentdeskHome, "remote-agent-calls.json");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
}, 120000);

test("stopping B mid-turn makes the entry host unavailable, never finished, and it survives A's restart", async () => {
  const sleeper = await cb.createAgent({ provider: "codex", cwd: work, title: "Sleeper on B" });
  const sent = await agentCall("send_agent_prompt", {
    serverId: serverIdB,
    agentId: sleeper.id,
    prompt: `Run shell: ${waitForFile(join(work, "never"))}`,
  });
  expect(sent.failed).toBe(false);
  await expect
    .poll(async () => (await cb.fetchAgent(sleeper.id))?.agent.status, { timeout: 30000 })
    .toBe("running");
  await expect.poll(async () => (await entry(sleeper.id))?.status).toBe("running");
  const seen = new Set<string>();
  const watching = setInterval(() => {
    void entry(sleeper.id)
      .then((item) => item && seen.add(item.status))
      .catch(() => undefined);
  }, 100);
  try {
    await cb.close();
    await b.close();
    await expect
      .poll(async () => (await entry(sleeper.id))?.status, { timeout: 90000, interval: 250 })
      .toBe("host_unavailable");
  } finally {
    clearInterval(watching);
  }
  expect(seen.has("finished")).toBe(false);
  // The earlier result is a known result and stays.
  expect((await entry(oldAgentId))?.status).toBe("finished");

  const before = await calls();
  await ca.close();
  await a.close();
  a = await startA();
  ca = client(a.port);
  await ca.connect();
  const after = await calls();
  expect(after.map((item) => [item.agentId, item.status])).toEqual(
    before.map((item) => [item.agentId, item.status]),
  );
  expect(after.find((item) => item.agentId === sleeper.id)?.status).toBe("host_unavailable");
  // The caller is loaded again when it is next prompted.
  await ca.sendMessage(callerId, "Back after the restart");
  await expect
    .poll(() => a.daemon.agentManager.getAgent(callerId)?.lifecycle, { timeout: 30000 })
    .toBe("idle");
  // A client reads the caller's restored chat, notices about B included.
  const chat = await ca.fetchAgentTimeline(callerId, { limit: 200 });
  expect(JSON.stringify(chat.entries)).toContain("Back after the restart");
}, 200000);

test("a disabled host answers host_disabled and leaves list_hosts; a removed one answers host_unknown", async () => {
  await ca.updateHost(registrationId, { enabled: false });
  // A39.15: only this daemon is left.
  const hosts = await agentCall("list_hosts", {});
  expect(hosts.output).toContain(ca.getLastServerInfoMessage()!.serverId);
  expect(hosts.output).not.toContain(serverIdB);
  const disabled = await agentCall("send_agent_prompt", {
    serverId: serverIdB,
    agentId: oldAgentId,
    prompt: "Are you there?",
  });
  expect(disabled.failed).toBe(true);
  expect(JSON.parse(disabled.output)).toMatchObject({ serverId: serverIdB, code: "host_disabled" });
  await ca.removeHost(registrationId);
  const removed = await agentCall("send_agent_prompt", {
    serverId: serverIdB,
    agentId: oldAgentId,
    prompt: "Are you there?",
  });
  expect(removed.failed).toBe(true);
  expect(JSON.parse(removed.output)).toMatchObject({ serverId: serverIdB, code: "host_unknown" });
  // A rejected call leaves no new entry and changes none.
  expect((await calls()).map((item) => item.status)).toEqual(["finished", "host_unavailable"]);
}, 120000);

test("hosts.calls.list answers not_found for an agent this daemon does not have", async () => {
  await expect(ca.listRemoteAgentCalls("no-such-agent")).rejects.toMatchObject({
    code: "not_found",
  });
});

test("archiving the caller keeps its entries and deleting it removes them", async () => {
  const kept = (await calls()).length;
  expect(kept).toBeGreaterThan(0);
  await ca.archiveAgent(callerId);
  expect(await calls()).toHaveLength(kept);
  await ca.deleteAgent(callerId);
  await expect
    .poll(async () =>
      JSON.parse(await readFile(join(a.jagentdeskHome, "remote-agent-calls.json"), "utf8")),
    )
    .toEqual([]);
  await expect(ca.listRemoteAgentCalls(callerId)).rejects.toMatchObject({ code: "not_found" });
}, 60000);
