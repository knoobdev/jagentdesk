import { expect, test } from "../../app/e2e/support/fixtures";
import { getE2EDaemonPort } from "../../app/e2e/support/helpers/daemon-port";
import { openAgentRoute, seedMockAgentWorkspace } from "../../app/e2e/support/helpers/mock-agent";
import { getServerId } from "../../app/e2e/support/helpers/server-id";
import { installDesktopRuntime } from "./support/runtime";

/**
 * The composer skills picker reads the daemon catalog through the skills sync
 * binder; when the binder never binds (or a bind raced the daemon handshake and
 * the store latched), the picker shows "Loading skills…" forever. This drives the
 * real daemon + real store: the picker must reach the ready state — either skill
 * options or the ready-empty copy — never a stuck loading state.
 */
test.describe("Composer skills picker", () => {
  test("reaches the ready catalog in a live agent composer", async ({ page }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "skills-picker",
      title: "Skills picker probe",
    });
    try {
      await installDesktopRuntime(page, {
        serverId: getServerId(),
        daemonListen: `127.0.0.1:${getE2EDaemonPort()}`,
      });
      await openAgentRoute(page, agent);

      const composer = page.getByRole("textbox", { name: "Message agent..." });
      await expect(composer).toBeVisible({ timeout: 30_000 });

      const skillsControl = page.getByTestId("composer-skills-control");
      await expect(skillsControl).toBeVisible({ timeout: 30_000 });
      await skillsControl.click();

      // Ready state: real options from the daemon catalog, or the ready-empty
      // copy — never the loading state a stuck sync latches forever.
      await expect(
        page
          .getByTestId(/^composer-skill-option-/)
          .first()
          .or(page.getByText("No skills yet. Install or create one on the Skills screen."))
          .first(),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Loading skills…")).toHaveCount(0);

      await page.screenshot({ path: "test-results/skills-picker-ready.png" });
    } finally {
      await agent.cleanup();
    }
  });
});
