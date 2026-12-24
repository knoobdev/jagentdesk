import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import {
  buildHostAgentDetailRoute,
  buildSettingsHostSectionRoute,
} from "../../src/utils/host-routes";
import { metroTest as test, expect } from "../support/fixtures";
import {
  connectHostClient,
  seedAppHosts,
  startQuietHost,
  type LinkedHostDaemon,
} from "../support/helpers/linked-hosts";
import { fillComposerDraft } from "../support/helpers/composer";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";

/**
 * Spec 39 / ADR-0095 on two real daemons. "Laptop" is linked to "PC" with one press; an agent on
 * the laptop finds and prompts an agent that already lived on the PC; the user follows it from the
 * laptop's chat, and a phone that only knows the laptop does the same.
 */
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const LAPTOP = "srv_e2e_laptop";
const PC = "srv_e2e_pc";
const OLD_AGENT = "Nightly build";
const PHONE = { width: 390, height: 844 };

let laptop: LinkedHostDaemon;
let pc: LinkedHostDaemon;
let onLaptop: DaemonClient;
let onPc: DaemonClient;
let laptopWorkspace: SeededWorkspace;
let pcWorkspace: SeededWorkspace;
let callerId: string;
let oldAgentId: string;
let desktop: { context: BrowserContext; page: Page };
let phone: { context: BrowserContext; page: Page } | null = null;

async function shot(page: Page, name: string): Promise<void> {
  const directory = process.env.E2E_SHOT_DIR;
  if (directory) await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

async function createMockAgent(workspace: SeededWorkspace, title: string, model: string) {
  return workspace.client.createAgent({
    provider: "mock",
    cwd: workspace.repoPath,
    workspaceId: workspace.workspaceId,
    title,
    modeId: "load-test",
    model,
  });
}

/** Runs the caller's turn: each line is a tool call through the agent's own MCP connection. */
async function callerRuns(...calls: Array<[tool: string, args: object]>): Promise<string> {
  await onLaptop.sendAgentMessage(
    callerId,
    calls.map(([tool, args]) => `mcp-script: call ${tool} ${JSON.stringify(args)}`).join("\n"),
  );
  await onLaptop.waitForFinish(callerId, 60_000);
  const timeline = await onLaptop.fetchAgentTimeline(callerId, { limit: 200 });
  return JSON.stringify(timeline.entries.slice(-(calls.length + 2)));
}

const callStatuses = async () =>
  (await onLaptop.listRemoteAgentCalls(callerId)).map((call) => `${call.agentId}:${call.status}`);

test.beforeAll(async ({ browser }) => {
  [laptop, pc] = await Promise.all([startQuietHost(LAPTOP, "Laptop"), startQuietHost(PC, "PC")]);
  [onLaptop, onPc] = await Promise.all([connectHostClient(laptop), connectHostClient(pc)]);
  laptopWorkspace = await seedWorkspace({ repoPrefix: "linked-laptop-", port: laptop.port });
  pcWorkspace = await seedWorkspace({ repoPrefix: "linked-pc-", port: pc.port });
  // The PC agent exists before the hosts know each other, and has no parent.
  oldAgentId = (await createMockAgent(pcWorkspace, OLD_AGENT, "ten-second-stream")).id;
  callerId = (await createMockAgent(laptopWorkspace, "Planner", "ten-second-stream")).id;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  desktop = { context, page: await context.newPage() };
  await seedAppHosts(desktop.page, [laptop, pc]);
});

test.afterAll(async () => {
  await phone?.context.close();
  await desktop?.context.close();
  await laptopWorkspace?.cleanup();
  await pcWorkspace?.cleanup();
  await onLaptop?.close();
  await onPc?.close();
  await laptop?.close();
  await pc?.close();
});

test("A39.16: one press links the PC to the laptop", async () => {
  const { page } = desktop;
  expect(await callerRuns(["list_hosts", {}])).not.toContain(PC);

  expect(await linkFromDesktop()).toEqual([
    "Link PC to Laptop?\n\nAgents on Laptop and devices paired with Laptop will be able to control PC.",
  ]);
  await shot(page, "02-linked");

  expect((await onLaptop.listHosts()).hosts).toMatchObject([
    { serverId: PC, enabled: true, status: "connected" },
  ]);
  expect((await onPc.pairingDeviceList()).devices).toContainEqual(
    expect.objectContaining({ kind: "daemon" }),
  );
});

test("A39.9, A39.10: the laptop agent calls the old PC agent and the chat shows it", async () => {
  const { page } = desktop;
  expect(await callerRuns(["list_hosts", {}])).toContain(PC);
  expect(await callerRuns(["list_agents", { serverId: PC }])).toContain(oldAgentId);

  await page.goto(buildHostAgentDetailRoute(LAPTOP, callerId, laptopWorkspace.workspaceId));
  await expect(page.getByRole("textbox", { name: "Message agent..." })).toBeVisible({
    timeout: 60_000,
  });
  await callerRuns([
    "send_agent_prompt",
    { serverId: PC, agentId: oldAgentId, prompt: "Summarize the last build." },
  ]);
  await expect.poll(callStatuses).toEqual([`${oldAgentId}:running`]);
  await openRemoteCalls(page);
  const row = page.getByTestId(`subagents-track-remote-call-${PC}-${oldAgentId}`);
  await expect(row).toBeVisible();
  await expect(page.getByText("Running", { exact: true }).last()).toBeVisible();
  await shot(page, "03-remote-call-running");
  await expect.poll(callStatuses, { timeout: 60_000 }).toEqual([`${oldAgentId}:finished`]);
  await openRemoteCalls(page);
  await expect(page.getByText("Finished", { exact: true }).last()).toBeVisible();
  await shot(page, "04-remote-call-finished");

  await row.click();
  await expect(page).toHaveURL(new RegExp(PC), { timeout: 30_000 });
  await expectOldAgentOpen(page);
  await shot(page, "05-opened-pc-agent");
  await openSender(page);
});

test("calling the same agent again keeps one row, and a permission request shows", async () => {
  await callerRuns([
    "send_agent_prompt",
    { serverId: PC, agentId: oldAgentId, prompt: "Emit a synthetic plan approval prompt." },
  ]);
  await expect.poll(callStatuses, { timeout: 30_000 }).toEqual([`${oldAgentId}:needs_permission`]);
  await onPc.cancelAgent(oldAgentId);
  await expect.poll(callStatuses, { timeout: 30_000 }).toEqual([`${oldAgentId}:failed`]);
});

test("A39.12: a phone that only knows the laptop sees the PC and opens its agent", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  phone = { context, page: await context.newPage() };
  const { page } = phone;
  await seedAppHosts(page, [laptop]);
  await page.goto(buildHostAgentDetailRoute(LAPTOP, callerId, laptopWorkspace.workspaceId));
  await openRemoteCalls(page);
  await shot(page, "06-phone-remote-calls");
  await expect
    .poll(() => savedConnections(page, PC), { timeout: 30_000 })
    .toEqual([`via:${LAPTOP}`]);
  await page.getByTestId(`subagents-track-remote-call-${PC}-${oldAgentId}`).click();
  await expect(page).toHaveURL(new RegExp(PC), { timeout: 30_000 });
  await expectOldAgentOpen(page);
  await shot(page, "07-phone-pc-agent");
  await fillComposerDraft(page, "Sent from the phone.");
  await page.getByRole("button", { name: "Send message" }).click();
  const receivedOnPc = async () => {
    const { entries } = await onPc.fetchAgentTimeline(oldAgentId, { limit: 200 });
    return entries.flatMap(({ item }) => (item.type === "user_message" ? [item.text] : []));
  };
  await expect.poll(receivedOnPc, { timeout: 30_000 }).toEqual(["Sent from the phone."]);
  await onPc.cancelAgent(oldAgentId);
  await openSender(page);
});

test("A39.14, A39.15: disabling the PC on the laptop hides it everywhere, enabling restores it", async () => {
  const { page } = phone!;
  const [host] = (await onLaptop.listHosts()).hosts;
  await onLaptop.updateHost(host!.registrationId, { enabled: false });
  await expect.poll(() => savedConnections(page, PC), { timeout: 15_000 }).toBeNull();
  await shot(page, "08-phone-after-disable");
  // The desktop app has its own direct connection, which the laptop does not own.
  expect((await savedConnections(desktop.page, PC))!.some((id) => id.startsWith("direct:"))).toBe(
    true,
  );
  expect(await callerRuns(["list_hosts", {}])).not.toContain(PC);

  await onLaptop.updateHost(host!.registrationId, { enabled: true });
  await expect
    .poll(() => savedConnections(page, PC), { timeout: 30_000 })
    .toEqual([`via:${LAPTOP}`]);
  await expect
    .poll(async () => (await onLaptop.listHosts()).hosts[0]?.status, { timeout: 30_000 })
    .toBe("connected");
  expect(await callerRuns(["list_hosts", {}])).toContain(PC);
});

test("A39.5, A39.12: revoking the laptop on the PC cuts the phone off, and linking again restores it", async () => {
  const { page } = phone!;
  const daemons = (await onPc.pairingDeviceList()).devices.filter((item) => item.kind === "daemon");
  expect(daemons).toHaveLength(1);
  await onPc.pairingDeviceRevoke(daemons[0]!.deviceId);
  const linkStatus = async () => (await onLaptop.listHosts()).hosts[0]?.status;
  await expect.poll(linkStatus, { timeout: 30_000 }).toBe("error");
  await openRemoteCalls(page);
  await page.getByTestId(`subagents-track-remote-call-${PC}-${oldAgentId}`).click();
  await expect(page.getByText("PC is unavailable. Nothing was opened.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(LAPTOP));
  await shot(page, "09-phone-after-revoke");

  await onLaptop.removeHost((await onLaptop.listHosts()).hosts[0]!.registrationId);
  await expect.poll(() => savedConnections(page, PC), { timeout: 15_000 }).toBeNull();
  await linkFromDesktop();
  await expect.poll(linkStatus, { timeout: 30_000 }).toBe("connected");
  await expect
    .poll(() => savedConnections(page, PC), { timeout: 30_000 })
    .toEqual([`via:${LAPTOP}`]);
});

test("A39.10: a PC that dies mid-turn is unavailable, never finished, and survives a restart", async () => {
  await callerRuns([
    "send_agent_prompt",
    { serverId: PC, agentId: oldAgentId, prompt: "Run the long check." },
  ]);
  await expect.poll(callStatuses).toEqual([`${oldAgentId}:running`]);
  await pc.close();
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const [status] = await callStatuses();
        seen.add(status!);
        return status;
      },
      { timeout: 120_000 },
    )
    .toBe(`${oldAgentId}:host_unavailable`);
  expect([...seen]).not.toContain(`${oldAgentId}:finished`);
  const { page } = desktop;
  await page.goto(buildHostAgentDetailRoute(LAPTOP, callerId, laptopWorkspace.workspaceId));
  await openRemoteCalls(page);
  await expect(page.getByText("Host unavailable", { exact: true }).last()).toBeVisible();
  await shot(page, "10-host-unavailable");

  await onLaptop.close();
  await laptop.restart();
  onLaptop = await connectHostClient(laptop);
  await expect.poll(callStatuses).toEqual([`${oldAgentId}:host_unavailable`]);
});

/** Presses Link in the laptop's Connected hosts page and returns the questions the app asked. */
async function linkFromDesktop(): Promise<string[]> {
  const { page } = desktop;
  await page.goto(buildSettingsHostSectionRoute(LAPTOP, "connected-hosts"));
  await expect(page.getByText("No connected hosts yet")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Hosts in this app")).toBeVisible();
  await shot(page, "01-before-link");
  const dialogs: string[] = [];
  page.once("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole("button", { name: /^Link\b/ }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Hosts in this app")).toHaveCount(0);
  return dialogs;
}

/** Text of the chat on screen; the one left behind stays mounted, hidden. */
const visibleText = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).filter({ visible: true }).first();

/** The PC agent's own chat, where the prompt names the laptop agent that sent it. */
async function expectOldAgentOpen(page: Page): Promise<void> {
  await expect(visibleText(page, OLD_AGENT)).toBeVisible({ timeout: 30_000 });
  await expect(visibleText(page, "Message from Planner")).toBeVisible({ timeout: 30_000 });
}

/** The sender opens on its own host, not as an unknown agent of the PC. */
async function openSender(page: Page): Promise<void> {
  const sender = visibleText(page, "Message from Planner");
  // Scrolled with the wheel, as a user does: the chat returns to its end after any other scroll.
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width * 0.6, height * 0.4);
  await expect(async () => {
    await page.mouse.wheel(0, -20_000);
    await page.waitForTimeout(300);
    await expect(sender).toBeInViewport({ timeout: 100 });
  }).toPass({ timeout: 20_000 });
  await sender.click();
  await expect(page).toHaveURL(new RegExp(LAPTOP), { timeout: 30_000 });
  await expect(visibleText(page, "Planner")).toBeVisible({ timeout: 30_000 });
}

async function openRemoteCalls(page: Page): Promise<void> {
  const group = page.getByText("Remote calls", { exact: true });
  if (!(await group.isVisible().catch(() => false))) {
    await page.getByTestId("subagents-track-header").first().click({ timeout: 30_000 });
  }
  await expect(group).toBeVisible({ timeout: 30_000 });
}

async function savedConnections(page: Page, serverId: string): Promise<string[] | null> {
  return page.evaluate((id) => {
    const registry = JSON.parse(
      localStorage.getItem("@jagentdesk:daemon-registry") ?? "[]",
    ) as Array<{ serverId: string; connections: Array<{ id: string }> }>;
    const host = registry.find((entry) => entry.serverId === id);
    return host ? host.connections.map((connection) => connection.id) : null;
  }, serverId);
}
