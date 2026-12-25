import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { buildHostAgentDetailRoute } from "@/utils/host-routes";
import { expect, metroTest as test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import type { IsolatedHostDaemon } from "../support/helpers/isolated-host-daemon";
import {
  createIsolatedMockHome,
  startIsolatedMockDaemon,
  useOnlyIsolatedHost,
  type IsolatedMockHome,
} from "../support/helpers/isolated-mock-home";
import { seedWorkspace } from "../support/helpers/seed-client";

// Spec 04.20.1: on a phone a tool call or thought opens in a sheet, and the sheet follows the call
// while it is still running. The mock provider's `think N tokens over N ms` streams the thought
// "w0 w1 w2 …"; the daemon is isolated and runs only that provider. A screenshot goes to
// E2E_SHOT_DIR when set.

const SHOTS = process.env.E2E_SHOT_DIR ?? null;
const PHONE = { width: 390, height: 844 };

test.describe("tool call sheet of a running call", () => {
  test.setTimeout(180_000);
  let home: IsolatedMockHome | null = null;
  let daemon: IsolatedHostDaemon | null = null;
  let workspace: Awaited<ReturnType<typeof seedWorkspace>> | null = null;
  let serverId = "";
  let agentId = "";

  test.beforeEach(async ({ page }) => {
    serverId = `srv_sheet_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    home = await createIsolatedMockHome("tool-call-sheet");
    daemon = await startIsolatedMockDaemon(serverId, home);
    workspace = await seedWorkspace({ repoPrefix: "tool-call-sheet-", port: daemon.port });
    const agent = await workspace.client.createAgent({
      provider: "mock",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Running call",
      modeId: "load-test",
      model: "ten-second-stream",
    });
    agentId = agent.id;
    await useOnlyIsolatedHost(page, { serverId, port: daemon.port });
    await page.setViewportSize(PHONE);
    await gotoAppShell(page);
    await page.goto(buildHostAgentDetailRoute(serverId, agentId, workspace.workspaceId));
    await expect(page.getByRole("textbox", { name: "Message agent..." }).first()).toBeVisible({
      timeout: 60_000,
    });
  });

  test.afterEach(async () => {
    await workspace?.cleanup();
    workspace = null;
    await daemon?.close();
    daemon = null;
    await home?.cleanup();
    home = null;
  });

  async function openRunningCall(page: Page, prompt: string, name: string): Promise<Locator> {
    if (!workspace) throw new Error("workspace not seeded");
    await workspace.client.sendAgentMessage(agentId, prompt);
    await page.getByTestId("tool-call-badge").filter({ hasText: name }).first().click();
    const sheet = page.getByTestId("tool-call-sheet");
    await expect(sheet).toBeVisible();
    return sheet;
  }

  test("an open Thinking sheet keeps receiving the thought", async ({ page }) => {
    const tokens = 3_000;
    const sheet = await openRunningCall(page, `think ${tokens} tokens over 30000 ms`, "Thinking");
    const opened = await newestWord(sheet);

    // It fills the sheet and goes on, always on its newest line, without being touched.
    await expect.poll(() => newestWord(sheet), { timeout: 20_000 }).toBeGreaterThan(opened + 1_200);
    await expect.poll(() => distanceToEnd(sheet)).toBeLessThan(40);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "tool-call-sheet-live.png") });

    // Scrolling up to read stops that; the thought still arrives below.
    const box = await sheet.boundingBox();
    if (!box) throw new Error("the sheet has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => distanceToEnd(sheet)).toBeGreaterThan(200);
    const reading = await scrollState(sheet);
    await expect
      .poll(async () => (await scrollState(sheet)).content, { timeout: 15_000 })
      .toBeGreaterThan(reading.content + 100);
    expect((await scrollState(sheet)).offset).toBe(reading.offset);

    // The finished thought folds into the turn's summary; the sheet still has all of it.
    await expect(page.getByText("Done thinking.")).toBeAttached({ timeout: 30_000 });
    await page.mouse.wheel(0, 20_000);
    await expect.poll(() => newestWord(sheet)).toBe(tokens - 1);
  });

  test("an open Shell sheet shows the output once the command ends", async ({ page }) => {
    const sheet = await openRunningCall(
      page,
      "run shell: sleep 6; printf 'built in %s ms' 5120",
      "sleep 6",
    );
    await expect(sheet).toContainText("sleep 6");
    await expect(sheet).not.toContainText("built in 5120 ms");
    await expect(sheet).toContainText("built in 5120 ms", { timeout: 20_000 });
  });
});

/** The number of the last word of "w0 w1 w2 …" the sheet has. */
async function newestWord(sheet: Locator): Promise<number> {
  return Number(/w(\d+)\D*$/.exec((await sheet.textContent()) ?? "")?.[1] ?? -1);
}

async function scrollState(
  sheet: Locator,
): Promise<{ offset: number; viewport: number; content: number }> {
  return sheet.evaluate((element) => {
    const scroller = [...element.querySelectorAll<HTMLElement>("*")].find((node) =>
      ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
    );
    if (!scroller) throw new Error("the sheet has no scroller");
    return {
      offset: Math.round(scroller.scrollTop),
      viewport: scroller.clientHeight,
      content: scroller.scrollHeight,
    };
  });
}

async function distanceToEnd(sheet: Locator): Promise<number> {
  const { offset, viewport, content } = await scrollState(sheet);
  return content - offset - viewport;
}
