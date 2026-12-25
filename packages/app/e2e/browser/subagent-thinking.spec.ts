import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import { buildHostAgentDetailRoute } from "@/utils/host-routes";
import { expect, metroTest as test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { wsRoutePatternForPort } from "../support/helpers/daemon-port";
import type { IsolatedHostDaemon } from "../support/helpers/isolated-host-daemon";
import {
  createIsolatedMockHome,
  startIsolatedMockDaemon,
  useOnlyIsolatedHost,
  type IsolatedMockHome,
} from "../support/helpers/isolated-mock-home";
import { seedWorkspace } from "../support/helpers/seed-client";
import { openSubagentsTrack } from "../support/helpers/subagents";

// Spec 04.20.5 / ADR-0097: a subagent's chat opened while it thinks shows one Thinking row per
// thought, and the page receives the rows of only the subagents a pane shows. The mock provider's
// `emit synthetic subagents ... thinking N tokens over N ms` makes each child stream reasoning
// tokens "w0 w1 w2 …". The daemon is isolated (mock provider only). Screenshots go to
// JAD_SUBAGENT_SHOTS when set.

const SHOTS = process.env.JAD_SUBAGENT_SHOTS ?? null;
/** How long the app's first history read of an opened subagent is held in the socket. */
const HISTORY_HOLD_MS = 3_000;
const LONG_TASK_BOUND_MS = 500;

/** The mock's reasoning text for `tokens` tokens (mock-load-test-agent.ts syntheticReasoningText). */
function reasoningText(tokens: number): string {
  return Array.from({ length: tokens }, (_, index) => (index === 0 ? "w0" : ` w${index}`)).join("");
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `subagent-thinking-${name}.png`) });
}

function frameText(message: string | Buffer): string {
  return typeof message === "string" ? message : message.toString("utf8");
}

interface SocketWatch {
  /** Frames the page received that carry a subagent's timeline row. */
  subagentRowFrames(): number;
  /** Frames the page received that carry a subagent's name or status. */
  subagentUpsertFrames(): number;
  /** History reads of a subagent the page asked for. */
  historyReads(): number;
  resetCounts(): void;
  /** Holds every history read for `HISTORY_HOLD_MS` while on. */
  holdHistory(on: boolean): void;
}

/** Proxies the app's socket to the daemon, counting subagent frames and holding history reads. */
async function watchSocket(page: Page, port: number): Promise<SocketWatch> {
  let rows = 0;
  let upserts = 0;
  let reads = 0;
  let hold = false;
  await page.routeWebSocket(wsRoutePatternForPort(String(port)), (ws: WebSocketRoute) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      // The app sends binary frames of UTF-8 JSON.
      if (frameText(message).includes('"agent.provider_subagents.timeline.get.request"')) {
        reads += 1;
        if (hold) {
          setTimeout(() => server.send(message), HISTORY_HOLD_MS);
          return;
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const text = frameText(message);
      if (text.includes('"agent.provider_subagents.update"')) {
        if (/"kind":\s*"timeline"/.test(text)) rows += 1;
        if (/"kind":\s*"upsert"/.test(text)) upserts += 1;
      }
      ws.send(message);
    });
  });
  return {
    subagentRowFrames: () => rows,
    subagentUpsertFrames: () => upserts,
    historyReads: () => reads,
    resetCounts() {
      rows = 0;
      upserts = 0;
      reads = 0;
    },
    holdHistory(on) {
      hold = on;
    },
  };
}

const PANEL = '[data-testid="provider-subagent-panel"]';

/**
 * Records, on every DOM change, how many Thinking rows the open subagent panel shows; the largest
 * count is what a user could have seen at any moment.
 */
async function watchThinkingRows(page: Page): Promise<void> {
  await page.evaluate((panelSelector) => {
    const marks = { max: 0, samples: 0 };
    (window as unknown as { __thinkingRows: typeof marks }).__thinkingRows = marks;
    const count = () => {
      const panel = document.querySelector(panelSelector);
      if (!panel) return;
      const rows = [...panel.querySelectorAll('[data-testid="tool-call-badge"]')].filter((badge) =>
        badge.textContent?.includes("Thinking"),
      ).length;
      marks.samples += 1;
      if (rows > marks.max) marks.max = rows;
    };
    new MutationObserver(count).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, PANEL);
}

async function thinkingRowsSeen(page: Page): Promise<{ max: number; samples: number }> {
  return page.evaluate(
    () =>
      (window as unknown as { __thinkingRows: { max: number; samples: number } }).__thinkingRows,
  );
}

interface MainThreadMarks {
  /** Longest `longtask` entry (tasks over 50 ms). */
  longest: number;
  count: number;
  /** Longest gap between two animation frames: what a user sees as a freeze. */
  longestFrameGap: number;
  running: boolean;
}

/** Records the longest main-thread task and the longest frame gap from now on. */
async function watchMainThread(page: Page): Promise<void> {
  await page.evaluate(() => {
    const marks: MainThreadMarks = { longest: 0, count: 0, longestFrameGap: 0, running: true };
    (window as unknown as { __mainThread: MainThreadMarks }).__mainThread = marks;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!marks.running) return;
        marks.count += 1;
        if (entry.duration > marks.longest) marks.longest = entry.duration;
      }
    }).observe({ type: "longtask" });
    let last = performance.now();
    const frame = (now: number) => {
      if (!marks.running) return;
      if (now - last > marks.longestFrameGap) marks.longestFrameGap = now - last;
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function stopMainThreadWatch(page: Page): Promise<MainThreadMarks> {
  return page.evaluate(() => {
    const marks = (window as unknown as { __mainThread: MainThreadMarks }).__mainThread;
    marks.running = false;
    return { ...marks };
  });
}

/** Proves the long-task observer reports in this browser: a 150 ms busy task must show up. */
async function longTaskControl(page: Page): Promise<number> {
  return page.evaluate(async () => {
    let seen = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen = Math.max(seen, entry.duration);
    });
    observer.observe({ type: "longtask" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const start = performance.now();
    while (performance.now() - start < 150) {
      // Busy on purpose.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    observer.disconnect();
    return seen;
  });
}

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
]) {
  test.describe(`subagent thinking (${viewport.name})`, () => {
    test.setTimeout(240_000);
    let home: IsolatedMockHome | null = null;
    let daemon: IsolatedHostDaemon | null = null;
    let workspace: Awaited<ReturnType<typeof seedWorkspace>> | null = null;
    let serverId = "";
    let parentId = "";

    test.beforeEach(async ({ page }) => {
      serverId = `srv_subagent_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      home = await createIsolatedMockHome("subagent-thinking");
      daemon = await startIsolatedMockDaemon(serverId, home);
      workspace = await seedWorkspace({ repoPrefix: "subagent-thinking-", port: daemon.port });
      const parent = await workspace.client.createAgent({
        provider: "mock",
        cwd: workspace.repoPath,
        workspaceId: workspace.workspaceId,
        title: "Subagent parent",
        modeId: "load-test",
        model: "ten-second-stream",
      });
      parentId = parent.id;
      // Thoughts shown open, so their text is in the page.
      await useOnlyIsolatedHost(page, {
        serverId,
        port: daemon.port,
        appSettings: { autoExpandReasoning: true, chatDisplay: "full" },
      });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test.afterEach(async () => {
      await workspace?.cleanup();
      workspace = null;
      await daemon?.close();
      daemon = null;
      await home?.cleanup();
      home = null;
    });

    async function openParent(page: Page): Promise<void> {
      if (!workspace) throw new Error("workspace not seeded");
      await gotoAppShell(page);
      await page.goto(buildHostAgentDetailRoute(serverId, parentId, workspace.workspaceId));
      await expect(page.getByRole("textbox", { name: "Message agent..." }).first()).toBeVisible({
        timeout: 60_000,
      });
    }

    async function launch(prompt: string): Promise<void> {
      if (!workspace) throw new Error("workspace not seeded");
      await workspace.client.sendAgentMessage(parentId, prompt);
    }

    /** Opens the first child (the one that answers) from the subagents track. */
    async function openFirstChild(page: Page): Promise<Locator> {
      const row = page
        .locator('[data-testid^="subagents-track-row-"]')
        .filter({ hasText: "Recon the reference app" });
      if (!(await row.isVisible())) await openSubagentsTrack(page);
      await expect(row).toBeVisible({ timeout: 30_000 });
      await row.click();
      const panel = page.locator(PANEL);
      await expect(panel).toBeVisible({ timeout: 30_000 });
      return panel;
    }

    async function closeChild(page: Page): Promise<void> {
      if (viewport.name === "phone") {
        // Back returns from the subagent's page to the track's list in the same sheet.
        await page.getByTestId("sheet-tab-header").getByTestId("sheet-header-back").click();
        await expect(
          page
            .locator('[data-testid^="subagents-track-row-"]')
            .filter({ hasText: "Recon the reference app" }),
        ).toBeVisible();
      } else {
        await page.locator('[data-testid^="workspace-provider-subagent-close-"]').first().click();
      }
      await expect(page.locator(PANEL)).toHaveCount(0);
    }

    function thinkingRows(panel: Locator): Locator {
      return panel.getByTestId("tool-call-badge").filter({ hasText: "Thinking" });
    }

    test("an opened subagent shows one Thinking row for its thought, complete at the end", async ({
      page,
    }) => {
      if (!daemon) throw new Error("daemon not started");
      const tokens = 600;
      const socket = await watchSocket(page, daemon.port);
      await openParent(page);
      await watchThinkingRows(page);

      socket.holdHistory(true);
      await launch(
        `emit synthetic subagents count 2 thinking ${tokens} tokens over 15000 ms finish after 0 ms`,
      );
      // Opened while thinking, before its history arrives.
      const panel = await openFirstChild(page);
      await expect(thinkingRows(panel)).toHaveCount(1, { timeout: 10_000 });
      await shot(page, `${viewport.name}-1-opened-while-thinking`);
      await page.waitForTimeout(HISTORY_HOLD_MS + 1_000);
      await expect(thinkingRows(panel)).toHaveCount(1);

      // Closed and opened again while it still thinks; the history read is held again.
      await closeChild(page);
      const reopened = await openFirstChild(page);
      await expect(thinkingRows(reopened)).toHaveCount(1, { timeout: 10_000 });
      await shot(page, `${viewport.name}-2-reopened-while-thinking`);

      // The child answers, which ends the thought.
      await expect(reopened.getByText("Done: Recon the reference app.")).toBeVisible({
        timeout: 60_000,
      });
      await expect(thinkingRows(reopened)).toHaveCount(1);
      await expect
        .poll(
          async () => (await thinkingRows(reopened).textContent())?.includes(reasoningText(tokens)),
          {
            timeout: 15_000,
          },
        )
        .toBe(true);
      const thought = (await thinkingRows(reopened).textContent()) ?? "";
      expect(thought.replace(/^.*?(?=w0\b)/s, "").trimEnd()).toBe(reasoningText(tokens));
      await shot(page, `${viewport.name}-3-thought-complete`);

      const seen = await thinkingRowsSeen(page);
      console.log(
        `[subagent-thinking] ${viewport.name}: most Thinking rows at once ${seen.max} over ${seen.samples} DOM changes; history reads ${socket.historyReads()}`,
      );
      expect(seen.max).toBe(1);
      expect(socket.historyReads()).toBeGreaterThanOrEqual(2);
    });

    test("with 20 subagents thinking and none open, the page receives none of their rows", async ({
      page,
    }) => {
      if (!daemon) throw new Error("daemon not started");
      const socket = await watchSocket(page, daemon.port);
      await openParent(page);
      socket.resetCounts();

      await launch(
        "emit synthetic subagents count 20 thinking 200 tokens over 5000 ms finish after 0 ms",
      );
      // Every child is named, thinks for 5 s and reports.
      await expect
        .poll(() => socket.subagentUpsertFrames(), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(40);
      await page.waitForTimeout(2_000);
      await shot(page, `${viewport.name}-4-twenty-thinking`);
      console.log(
        `[subagent-thinking] ${viewport.name}: 20 subagents x 200 tokens: ${socket.subagentRowFrames()} row frames, ${socket.subagentUpsertFrames()} upsert frames, ${socket.historyReads()} history reads`,
      );
      expect(socket.subagentRowFrames()).toBe(0);
      expect(socket.historyReads()).toBe(0);
    });

    test("an opened subagent streaming 2,000 tokens keeps main-thread tasks short", async ({
      page,
    }) => {
      if (!daemon) throw new Error("daemon not started");
      const tokens = 2_000;
      await watchSocket(page, daemon.port);
      await openParent(page);

      await launch(
        `emit synthetic subagents count 2 thinking ${tokens} tokens over 20000 ms finish after 0 ms`,
      );
      const panel = await openFirstChild(page);
      await watchMainThread(page);
      await expect(panel.getByText("Done: Recon the reference app.")).toBeVisible({
        timeout: 90_000,
      });
      await expect
        .poll(
          async () => (await thinkingRows(panel).textContent())?.includes(reasoningText(tokens)),
          {
            timeout: 15_000,
          },
        )
        .toBe(true);
      const marks = await stopMainThreadWatch(page);
      const control = await longTaskControl(page);
      console.log(
        `[subagent-thinking] ${viewport.name}: 2,000 tokens: longest main-thread task ${marks.longest.toFixed(0)} ms (${marks.count} over 50 ms), longest frame gap ${marks.longestFrameGap.toFixed(0)} ms; control busy task seen as ${control.toFixed(0)} ms`,
      );
      expect(control).toBeGreaterThanOrEqual(140);
      expect(marks.longest).toBeLessThan(LONG_TASK_BOUND_MS);
      expect(marks.longestFrameGap).toBeLessThan(LONG_TASK_BOUND_MS);
    });
  });
}
