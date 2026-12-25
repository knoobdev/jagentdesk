import { buildHostWorkspaceRoute } from "@/utils/host-routes";
import { expect, metroTest, test, type Page } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import {
  seedAppHosts,
  startQuietHost,
  type LinkedHostDaemon,
} from "../support/helpers/linked-hosts";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import {
  switchWorkspaceViaSidebar,
  waitForSidebarHydration,
  workspaceDeckEntryLocator,
} from "../support/helpers/workspace-ui";

async function clickVisible(page: Page, testID: string): Promise<void> {
  await page.getByTestId(testID).filter({ visible: true }).first().click();
}

/** Opens a page from the sidebar's main list, leaving the section the sidebar is showing. */
async function openFromSidebar(page: Page, testID: string, url: RegExp): Promise<void> {
  const back = page.getByTestId("gumloop-drill-back").filter({ visible: true });
  if ((await back.count()) > 0) await back.first().click();
  await clickVisible(page, testID);
  await expect(page).toHaveURL(url);
}

// Every kept copy of the workspace screen draws the workspace that is open now, so a leftover copy
// repeats every request, render and subscription of the chat on screen.
test("going round the app keeps one workspace screen", async ({ page }) => {
  const seeded = await seedWorkspace({ repoPrefix: "screen-copies-" });
  const workspace = { serverId: getServerId(), workspaceId: seeded.workspaceId };
  const deckEntries = workspaceDeckEntryLocator(page, workspace.serverId, workspace.workspaceId);
  const openWorkspace = async () => {
    const back = page.getByTestId("gumloop-drill-back").filter({ visible: true });
    if ((await back.count()) > 0) await back.first().click();
    await switchWorkspaceViaSidebar({ page, ...workspace });
    await expect(page).toHaveURL(/\/workspace\//);
    await expect(deckEntries.filter({ visible: true })).toHaveCount(1);
  };
  try {
    await gotoAppShell(page);
    await waitForSidebarHydration(page);
    await openWorkspace();
    await deckEntries.first().evaluate((element) => element.setAttribute("data-first-copy", ""));

    const copies: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      // A page outside the host's own pages, then one of the host's, then the workspace again.
      await openFromSidebar(page, "sidebar-schedules", /\/schedules/);
      await openFromSidebar(page, "sidebar-marketplace", /\/marketplace/);
      await openWorkspace();
      copies.push(await deckEntries.count());
    }
    expect(copies).toEqual([1, 1, 1]);
    // The first copy is still the one on screen: coming back draws nothing again.
    await expect(deckEntries).toHaveAttribute("data-first-copy", "");
  } finally {
    await seeded.cleanup();
  }
});

// Two hosts (connected-hosts.spec.ts's quiet daemons), each with a workspace. Switching host from
// the sidebar's host picker, with Settings in between, keeps one screen per workspace: the deck may
// keep the other host's workspace warm and hidden (workspace-deck-retention.ts), but a second copy
// of the one on screen would repeat its requests, renders and subscriptions.
metroTest("switching between two hosts keeps one workspace screen", async ({ page }) => {
  metroTest.setTimeout(240_000);
  let hosts: LinkedHostDaemon[] = [];
  const seeded: Array<Awaited<ReturnType<typeof seedWorkspace>>> = [];
  try {
    hosts = await Promise.all([
      startQuietHost("srv_e2e_copies_a", "Host A"),
      startQuietHost("srv_e2e_copies_b", "Host B"),
    ]);
    for (const host of hosts) {
      seeded.push(await seedWorkspace({ repoPrefix: "screen-copies-host-", port: host.port }));
    }
    const workspaces = hosts.map((host, index) => ({
      serverId: host.serverId,
      workspaceId: seeded[index]!.workspaceId,
    }));
    const entriesOf = (workspace: (typeof workspaces)[number]) =>
      workspaceDeckEntryLocator(page, workspace.serverId, workspace.workspaceId);
    const shownEntries = page
      .locator('[data-testid^="workspace-deck-entry-"]')
      .filter({ visible: true });
    await seedAppHosts(page, hosts);
    await gotoAppShell(page);
    await page.goto(buildHostWorkspaceRoute(workspaces[0]!.serverId, workspaces[0]!.workspaceId));
    await expect(entriesOf(workspaces[0]!).filter({ visible: true })).toHaveCount(1, {
      timeout: 60_000,
    });

    const rounds: Array<{ copies: number; shown: number }> = [];
    for (let round = 1; round <= 5; round += 1) {
      const target = workspaces[round % 2]!;
      await openFromSidebar(page, "sidebar-settings", /\/settings/);
      const back = page.getByTestId("gumloop-drill-back").filter({ visible: true });
      if ((await back.count()) > 0) await back.first().click();
      await clickVisible(page, "gumloop-host-switcher");
      await clickVisible(page, `gumloop-host-option-${target.serverId}`);
      // A host the user was not last on opens on its start page; its workspace is one press away.
      const targetRoute = new RegExp(`/h/${target.serverId}/workspace/`);
      await expect(page).toHaveURL(/\/(open-project|h\/)/);
      if (!targetRoute.test(page.url())) await switchWorkspaceViaSidebar({ page, ...target });
      await expect(page).toHaveURL(targetRoute);
      await expect(entriesOf(target).filter({ visible: true })).toHaveCount(1, { timeout: 30_000 });
      if (round <= 2) {
        // Each workspace's first copy, to prove coming back to it draws nothing again.
        await entriesOf(target)
          .first()
          .evaluate((element) => element.setAttribute("data-first-copy", ""));
      }
      rounds.push({ copies: await entriesOf(target).count(), shown: await shownEntries.count() });
    }
    expect(rounds).toEqual(Array(5).fill({ copies: 1, shown: 1 }));
    for (const workspace of workspaces) {
      await expect(entriesOf(workspace)).toHaveAttribute("data-first-copy", "");
    }
  } finally {
    for (const workspace of seeded) await workspace.cleanup();
    await Promise.all(hosts.map((host) => host.close()));
  }
});
