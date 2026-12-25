import { buildHostWorkspaceRoute } from "@/utils/host-routes";
import { expect, metroTest, type Page } from "../support/fixtures";
import {
  seedAppHosts,
  startQuietHost,
  type LinkedHostDaemon,
} from "../support/helpers/linked-hosts";
import { seedWorkspace } from "../support/helpers/seed-client";
import { workspaceDeckEntryLocator } from "../support/helpers/workspace-ui";

const visible = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first();

/** Opens the drawer on its main list, where the host switcher is. */
async function openDrawerList(page: Page): Promise<void> {
  const switcher = visible(page, "gumloop-host-switcher");
  const back = visible(page, "gumloop-drill-back");
  if (!(await switcher.or(back).isVisible())) await visible(page, "menu-button").click();
  await expect(switcher.or(back).first()).toBeVisible();
  if (await back.isVisible()) await back.click();
  await expect(switcher).toBeVisible();
}

/** The drawer slides shut behind a page; opened again before that, it is still on its way out. */
async function drawerClosed(page: Page): Promise<void> {
  await expect(visible(page, "gumloop-host-switcher")).toBeHidden();
  await expect(visible(page, "gumloop-drill-back")).toBeHidden();
}

async function pickHost(page: Page, host: LinkedHostDaemon): Promise<void> {
  await visible(page, "gumloop-host-switcher").click();
  await visible(page, `gumloop-host-option-${host.serverId}`).click();
}

metroTest.use({ viewport: { width: 390, height: 844 } });

// Choosing a host in the sidebar has to take the whole app there, as pressing one of its agents
// does: the name in the sidebar, the page behind it, and where a new agent starts.
metroTest("choosing a host on a phone switches to it at once", async ({ page }) => {
  metroTest.setTimeout(240_000);
  let hosts: LinkedHostDaemon[] = [];
  const seeded: Array<Awaited<ReturnType<typeof seedWorkspace>>> = [];
  try {
    hosts = await Promise.all([
      startQuietHost("srv_e2e_switch_a", "Host A"),
      startQuietHost("srv_e2e_switch_b", "Host B"),
    ]);
    const [hostA, hostB] = hosts as [LinkedHostDaemon, LinkedHostDaemon];
    for (const host of hosts) {
      seeded.push(await seedWorkspace({ repoPrefix: "switch-host-", port: host.port }));
    }
    const workspaceA = { serverId: hostA.serverId, workspaceId: seeded[0]!.workspaceId };
    const workspaceB = { serverId: hostB.serverId, workspaceId: seeded[1]!.workspaceId };
    const shown = (workspace: typeof workspaceA) =>
      workspaceDeckEntryLocator(page, workspace.serverId, workspace.workspaceId).filter({
        visible: true,
      });
    const switcher = visible(page, "gumloop-host-switcher");

    await seedAppHosts(page, hosts);
    await page.goto(buildHostWorkspaceRoute(workspaceA.serverId, workspaceA.workspaceId));
    await expect(shown(workspaceA)).toHaveCount(1, { timeout: 90_000 });

    // A host never opened before: its name shows at once, and a new agent starts there.
    await openDrawerList(page);
    await expect(switcher).toContainText("Host A");
    await pickHost(page, hostB);
    await expect(switcher).toContainText("Host B");
    await expect(page).toHaveURL(/\/open-project$/);
    await visible(page, "sidebar-global-new-workspace").click();
    await expect(page).toHaveURL(new RegExp(`/new\\?.*serverId=${hostB.serverId}`));
    await drawerClosed(page);

    // Open the workspace of B once, by its row.
    await openDrawerList(page);
    await visible(
      page,
      `sidebar-workspace-row-${workspaceB.serverId}:${workspaceB.workspaceId}`,
    ).click();
    await expect(shown(workspaceB)).toHaveCount(1, { timeout: 60_000 });
    await drawerClosed(page);

    // From then on each host opens where the user left it, with the drawer still on the list.
    for (const [host, workspace] of [
      [hostA, workspaceA],
      [hostB, workspaceB],
      [hostA, workspaceA],
    ] as const) {
      await openDrawerList(page);
      await pickHost(page, host);
      await expect(switcher).toContainText(host.label);
      await expect(page).toHaveURL(
        new RegExp(`/h/${workspace.serverId}/workspace/${workspace.workspaceId}`),
      );
      await expect(shown(workspace)).toHaveCount(1, { timeout: 30_000 });
      await expect(switcher).toBeVisible();
    }

    // Home keeps the host the user is on.
    await visible(page, "sidebar-home").click();
    await drawerClosed(page);
    await openDrawerList(page);
    await expect(switcher).toContainText("Host A");
  } finally {
    for (const workspace of seeded) await workspace.cleanup();
    await Promise.all(hosts.map((host) => host.close()));
  }
});
