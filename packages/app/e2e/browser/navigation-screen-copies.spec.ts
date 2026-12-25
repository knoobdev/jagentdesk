import { expect, test, type Page } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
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
