import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import {
  buildHostAgentDetailRoute,
  buildHostSessionsRoute,
  buildHostWorkspaceRoute,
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
/** An app that only knows the PC and never opens anything from the laptop (A39.19). */
let pcOnly: { context: BrowserContext; page: Page } | null = null;
let coordinatorId: string;
let remoteDir: string | null = null;
/** Directories of the agents created on the PC without a workspaceId (A39.19). */
let noWorkspaceDir: string | null = null;
let remoteWorkspaceId: string;
/** The four agents the coordinator created on the PC: one in a new workspace, three in the old one. */
let pcChildIds: string[] = [];
const PARENT_LABEL = "jagentdesk.parent-agent-id";
const LOCAL_CHILDREN = 28;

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
  return runsAs(callerId, ...calls);
}

async function runsAs(
  agentId: string,
  ...calls: Array<[tool: string, args: object]>
): Promise<string> {
  await onLaptop.sendAgentMessage(
    agentId,
    calls.map(([tool, args]) => `mcp-script: call ${tool} ${JSON.stringify(args)}`).join("\n"),
  );
  await onLaptop.waitForFinish(agentId, 60_000);
  const timeline = await onLaptop.fetchAgentTimeline(agentId, { limit: 200 });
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
  await pcOnly?.context.close();
  if (remoteDir) await rm(remoteDir, { recursive: true, force: true });
  if (noWorkspaceDir) await rm(noWorkspaceDir, { recursive: true, force: true });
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

test("A39.19: what the laptop creates on the PC is a root agent there at once", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  pcOnly = { context, page: await context.newPage() };
  const { page } = pcOnly;
  await seedAppHosts(page, [pc]);
  await page.goto(buildHostWorkspaceRoute(PC, pcWorkspace.workspaceId));
  await showProjects(page);
  await expect(
    page.getByTestId(`sidebar-workspace-row-${PC}:${pcWorkspace.workspaceId}`),
  ).toBeVisible({ timeout: 60_000 });

  coordinatorId = (await createMockAgent(laptopWorkspace, "Coordinator", "ten-second-stream")).id;
  remoteDir = await mkdtemp(path.join(tmpdir(), "linked-remote-fix-"));
  // Models send `background: true` meaning "don't wait for it". On another host it must not hide.
  await runsAs(coordinatorId, [
    "create_workspace",
    { serverId: PC, isolation: "local", path: remoteDir, title: "Remote fix", background: true },
  ]);
  const workspaces = (await onPc.fetchWorkspaces({ includeBackground: true })).entries;
  const created = workspaces.find((entry) => entry.id !== pcWorkspace.workspaceId);
  expect(created, JSON.stringify(workspaces)).toBeDefined();
  remoteWorkspaceId = created!.id;
  // The workspace is on screen within 2 s of the tool returning, with nothing opened.
  await expect
    .soft(page.getByTestId(`sidebar-workspace-row-${PC}:${remoteWorkspaceId}`))
    .toBeVisible({ timeout: 2_000 });

  const create = (workspaceId: string, title: string): [string, object] => [
    "create_agent",
    {
      serverId: PC,
      workspaceId,
      provider: "mock/ten-second-stream",
      title,
      initialPrompt: "Work on it.",
      background: true,
    },
  ];
  await runsAs(
    coordinatorId,
    create(remoteWorkspaceId, "Remote fix agent"),
    create(pcWorkspace.workspaceId, "PC helper 1"),
    create(pcWorkspace.workspaceId, "PC helper 2"),
    create(pcWorkspace.workspaceId, "PC helper 3"),
  );
  const onPcAgents = (await onPc.fetchAgents({ includeBackground: true })).entries.map(
    ({ agent }) => agent,
  );
  const byTitle = (title: string) => onPcAgents.find((agent) => agent.title === title)!.id;
  const remoteFixId = byTitle("Remote fix agent");
  pcChildIds = [
    remoteFixId,
    byTitle("PC helper 1"),
    byTitle("PC helper 2"),
    byTitle("PC helper 3"),
  ];

  // What a laptop on v0.15.0 still sends: `background: true` and no workspaceId, so the PC makes the
  // workspace too. Next to it, an agent and a workspace the PC's own user hid on purpose.
  noWorkspaceDir = await mkdtemp(path.join(tmpdir(), "linked-no-workspace-"));
  const pcAgent = async (title: string, labels?: Record<string, string>) => {
    const cwd = path.join(noWorkspaceDir!, title.replaceAll(" ", "-"));
    await mkdir(cwd);
    return onPc.createAgent({
      provider: "mock",
      cwd,
      title,
      modeId: "load-test",
      model: "ten-second-stream",
      background: true,
      labels,
    });
  };
  // Its parent is a laptop agent no test opens, so the coordinator keeps exactly four on the PC.
  const olderLaptopChild = await pcAgent("Older laptop child", {
    [PARENT_LABEL]: "agent_gone_from_laptop",
    "jagentdesk.parent-server-id": LAPTOP,
  });
  const hiddenHere = await pcAgent("Hidden on the PC");
  await showProjects(page);
  await expect
    .soft(page.getByTestId(`sidebar-workspace-row-${PC}:${olderLaptopChild.workspaceId}`))
    .toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByTestId(`sidebar-workspace-row-${PC}:${hiddenHere.workspaceId}`),
  ).toHaveCount(0);
  await page.goto(buildHostWorkspaceRoute(PC, olderLaptopChild.workspaceId!));
  await expect
    .soft(page.getByTestId(`workspace-tab-agent_${olderLaptopChild.id}`).first())
    .toBeVisible({ timeout: 15_000 });
  await shot(page, "11b-pc-only-older-laptop-child");

  // A tab in its workspace, no one having opened it from the laptop's track.
  await page.goto(buildHostWorkspaceRoute(PC, remoteWorkspaceId));
  await expect
    .soft(page.getByTestId(`workspace-tab-agent_${remoteFixId}`).first())
    .toBeVisible({ timeout: 15_000 });
  // This app does not know the laptop, so the agent says only that another host made it.
  await expect.soft(visibleText(page, "From another host")).toBeVisible({ timeout: 15_000 });
  await shot(page, "11-pc-only-remote-created-agent");
  // The old workspace gets the three new agents as tabs too.
  await page.goto(buildHostWorkspaceRoute(PC, pcWorkspace.workspaceId));
  for (const id of pcChildIds.slice(1)) {
    await expect
      .soft(page.getByTestId(`workspace-tab-agent_${id}`).first())
      .toBeVisible({ timeout: 15_000 });
  }
  await page.goto(buildHostSessionsRoute(PC));
  await expect.soft(visibleText(page, "Remote fix agent")).toBeVisible({ timeout: 15_000 });
  await shot(page, "12-pc-only-sessions");

  // History and notifications on the PC treat it as a root agent as well.
  const history = await onPc.fetchAgentHistory({ filter: { excludeSubagents: true } });
  expect
    .soft(history.entries.map(({ agent }) => agent.id))
    .toEqual(expect.arrayContaining(pcChildIds));
  await expect
    .poll(async () => JSON.stringify(await onPc.listNotificationFeed()), { timeout: 60_000 })
    .toContain(remoteFixId);

  // The app that knows both hosts lists it under the PC and names the laptop.
  await desktop.page.goto(buildHostAgentDetailRoute(PC, remoteFixId, remoteWorkspaceId));
  await expect(visibleText(desktop.page, "From Laptop")).toBeVisible({ timeout: 30_000 });
  await shot(desktop.page, "13-desktop-from-laptop");
  await showProjects(desktop.page);
  await expect(
    desktop.page.getByTestId(`sidebar-workspace-row-${PC}:${remoteWorkspaceId}`),
  ).toBeVisible({ timeout: 30_000 });
});

test("04 §15: 28 children here and 4 on the PC open as host tabs, the PC one press away", async () => {
  for (let index = 1; index <= LOCAL_CHILDREN; index += 1) {
    await onLaptop.createAgent({
      provider: "mock",
      cwd: laptopWorkspace.repoPath,
      workspaceId: laptopWorkspace.workspaceId,
      title: `Helper ${String(index).padStart(2, "0")}`,
      modeId: "load-test",
      model: "ten-second-stream",
      labels: { [PARENT_LABEL]: coordinatorId },
    });
  }
  const { page } = desktop;
  await page.goto(buildHostAgentDetailRoute(LAPTOP, coordinatorId, laptopWorkspace.workspaceId));
  await expectHostTabs(page, "desktop");
  await shot(page, "14-desktop-track-tabs");
});

test("04 §15: the same tabs at 390 px on a phone that only knows the laptop", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await seedAppHosts(page, [laptop]);
    await page.goto(buildHostAgentDetailRoute(LAPTOP, coordinatorId, laptopWorkspace.workspaceId));
    await expectHostTabs(page, "phone");
    await shot(page, "15-phone-track-tabs");
  } finally {
    await context.close();
  }
});

test("A39.20: navigation never drops the PC's projects; a filter says so and Show all undoes it", async ({
  browser,
}) => {
  const { page } = desktop;
  const laptopRow = page.getByTestId(
    `sidebar-workspace-row-${LAPTOP}:${laptopWorkspace.workspaceId}`,
  );
  const pcRow = page.getByTestId(`sidebar-workspace-row-${PC}:${pcWorkspace.workspaceId}`);
  await page.goto(buildHostAgentDetailRoute(LAPTOP, callerId, laptopWorkspace.workspaceId));
  await showProjects(page);
  await expect(laptopRow).toBeVisible({ timeout: 60_000 });
  await expect(pcRow).toBeVisible({ timeout: 30_000 });

  // A notification of the laptop.
  await page.getByTestId("sidebar-notifications").first().click();
  const notification = page.getByTestId(/^notification-feed-row-/).first();
  await expect(notification).toBeVisible({ timeout: 30_000 });
  await notification.click();
  await expect(page).toHaveURL(new RegExp(LAPTOP), { timeout: 30_000 });
  await showProjects(page);
  await expect(pcRow).toBeVisible();

  // The host in the sidebar footer.
  await page.getByTestId("gumloop-host-switcher").click();
  await page.getByTestId(`gumloop-host-option-${LAPTOP}`).click();
  await expect(page).toHaveURL(new RegExp(`/h/${LAPTOP}`), { timeout: 30_000 });
  await showProjects(page);
  await expect(pcRow).toBeVisible();
  await expect(laptopRow).toBeVisible();

  // An agent opened from the track panel.
  await page.goto(buildHostAgentDetailRoute(LAPTOP, coordinatorId, laptopWorkspace.workspaceId));
  await openTrackPanel(page);
  await page.getByTestId(`subagents-track-tab-${PC}`).click();
  await page
    .getByTestId(`subagents-track-tab-list-${PC}`)
    .getByTestId(`subagents-track-row-${pcChildIds[1]}`)
    .click();
  await expect(page).toHaveURL(new RegExp(PC), { timeout: 30_000 });
  await showProjects(page);
  await expect(laptopRow).toBeVisible({ timeout: 30_000 });
  await expect(pcRow).toBeVisible();
  await expect(page.getByTestId("sidebar-host-filter-notice")).toHaveCount(0);
  await shot(page, "16-projects-after-navigation");

  // The user's own filter: only the laptop.
  await page.getByTestId("sidebar-display-preferences-menu").click();
  await page.getByTestId(`sidebar-host-filter-${LAPTOP}`).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Showing 1 of 2 hosts", { exact: true })).toBeVisible();
  await expect(pcRow).toHaveCount(0);
  await shot(page, "17-projects-filtered");
  await page.getByTestId("sidebar-host-filter-show-all").click();
  await expect(pcRow).toBeVisible();
  await expect(page.getByTestId("sidebar-host-filter-notice")).toHaveCount(0);

  // An app updated from a version that stored a filter of its own shows every host once.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const updated = await context.newPage();
    await updated.addInitScript((laptopId) => {
      if (localStorage.getItem("@jagentdesk:e2e-sidebar-view")) return;
      localStorage.setItem("@jagentdesk:e2e-sidebar-view", "1");
      localStorage.setItem(
        "sidebar-view",
        JSON.stringify({
          state: {
            workspaceSort: "created",
            groupMode: "project",
            showBackground: false,
            hostFilters: [laptopId],
          },
          version: 4,
        }),
      );
    }, LAPTOP);
    await seedAppHosts(updated, [laptop, pc]);
    await updated.goto(buildHostAgentDetailRoute(LAPTOP, callerId, laptopWorkspace.workspaceId));
    await showProjects(updated);
    await expect(
      updated.getByTestId(`sidebar-workspace-row-${PC}:${pcWorkspace.workspaceId}`),
    ).toBeVisible({ timeout: 60_000 });
    await expect(updated.getByTestId("sidebar-host-filter-notice")).toHaveCount(0);
    await shot(updated, "18-updated-app-all-hosts");
  } finally {
    await context.close();
  }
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

/** The sidebar's project list: a workspace or agent route drills the sidebar into its workspace. */
async function showProjects(page: Page): Promise<void> {
  const back = page.getByTestId("gumloop-drill-back");
  await expect(back.or(page.getByTestId("gumloop-group-projects")).first()).toBeVisible({
    timeout: 60_000,
  });
  if (await back.isVisible()) await back.click();
  await expect(page.getByTestId("gumloop-group-projects")).toBeVisible();
}

/** The track panel: a popover on desktop, a sheet on a phone. */
const trackPanel = (page: Page) =>
  page.getByTestId(/^subagents-track-header-panel(-content)?$/).first();

async function openTrackPanel(page: Page): Promise<void> {
  const pill = page.getByTestId("subagents-track-header").filter({ visible: true }).first();
  await expect(pill).toBeVisible({ timeout: 30_000 });
  // Right after a navigation the pill can render before its press is wired up; press again then.
  await expect(async () => {
    if (!(await trackPanel(page).isVisible())) await pill.click();
    await expect(trackPanel(page)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

/** The Planner's only agents are on the PC, so its panel is named after that host (04 §15). */
async function openRemoteCalls(page: Page): Promise<void> {
  await openTrackPanel(page);
  await expect(trackPanel(page).getByText("PC", { exact: true }).first()).toBeVisible();
}

/**
 * 04 §15's acceptance: the PC tab and its count are on screen without scrolling, one press shows
 * all four, the tab row stays put while the list scrolls, arrows switch tabs, and the panel opens
 * again on the tab chosen last.
 */
async function expectHostTabs(page: Page, form: "desktop" | "phone"): Promise<void> {
  await openTrackPanel(page);
  const localTab = page.getByTestId(`subagents-track-tab-${LAPTOP}`);
  const pcTab = page.getByTestId(`subagents-track-tab-${PC}`);
  await expect(localTab).toBeInViewport({ timeout: 30_000 });
  await expect(localTab).toContainText("This host");
  await expect(localTab).toContainText(String(LOCAL_CHILDREN));
  await expect(pcTab).toBeInViewport();
  await expect(pcTab).toContainText("PC");
  await expect(pcTab).toContainText("4");
  await expect(page.getByText("Remote calls", { exact: true })).toHaveCount(0);

  await localTab.click();
  const localList = page.getByTestId(`subagents-track-tab-list-${LAPTOP}`);
  await expect(localList).toHaveAttribute("data-active", "true");
  const tabRow = page.getByTestId("subagents-track-tab-row");
  const before = await tabRow.boundingBox();
  const panelBefore = await trackPanel(page).boundingBox();
  const lastHelper = localList.getByText(`Helper ${String(1).padStart(2, "0")}`, { exact: true });
  await lastHelper.scrollIntoViewIfNeeded();
  await expect(lastHelper).toBeInViewport();
  expect(await tabRow.boundingBox()).toEqual(before);
  await shot(page, `${form === "desktop" ? "14a" : "15a"}-local-list-scrolled`);

  await pcTab.click();
  const pcList = page.getByTestId(`subagents-track-tab-list-${PC}`);
  await expect(pcList).toHaveAttribute("data-active", "true");
  for (const id of pcChildIds) {
    const row = pcList.getByTestId(
      new RegExp(`^subagents-track-(row|remote-call)-(${PC}-)?${id}$`),
    );
    await expect(row).toBeInViewport();
  }
  // Switching tabs does not resize the panel.
  expect(await trackPanel(page).boundingBox()).toEqual(panelBefore);
  await shot(page, `${form === "desktop" ? "14b" : "15b"}-pc-tab`);

  if (form === "desktop") {
    await page.keyboard.press("ArrowLeft");
    await expect(localList).toHaveAttribute("data-active", "true");
    await page.keyboard.press("ArrowRight");
    await expect(pcList).toHaveAttribute("data-active", "true");
  }
  await closeTrackPanel(page, form);
  await openTrackPanel(page);
  await expect(page.getByTestId(`subagents-track-tab-list-${PC}`)).toHaveAttribute(
    "data-active",
    "true",
  );
  await closeTrackPanel(page, form);
}

/** Escape closes the popover; a phone closes the sheet from its backdrop, as a finger would. */
async function closeTrackPanel(page: Page, form: "desktop" | "phone"): Promise<void> {
  if (form === "desktop") {
    await page.keyboard.press("Escape");
  } else {
    // The dimmed strip above the sheet is its backdrop.
    await expect(async () => {
      await page.mouse.click(PHONE.width / 2, 60);
      await expect(trackPanel(page)).toBeHidden({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }
  await expect(trackPanel(page)).toBeHidden({ timeout: 10_000 });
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
