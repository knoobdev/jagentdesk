import { mkdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import { expect, metroTest as test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { buildCreateAgentPreferences, buildSeededHost } from "../support/helpers/daemon-registry";
import { wsRoutePatternForPort } from "../support/helpers/daemon-port";
import {
  startIsolatedHostDaemon,
  type IsolatedHostDaemon,
} from "../support/helpers/isolated-host-daemon";
import { seedWorkspace } from "../support/helpers/seed-client";

// A45.19 / B15: the first message in a dock chat shows at once, while agent.create takes 10 s.
// Two of the feature pages that share DockDraftChat: a device's chat and the Workbench agent dock.
// The daemon is isolated (only the mock provider, usage sources off) and has one paired device on
// file. The app's create request is held in the socket for 10 s, or answered with a failure.
// Screenshots go to JAD_DOCK_CHAT_SHOTS when set.

const SHOTS = process.env.JAD_DOCK_CHAT_SHOTS ?? null;
const CREATE_DELAY_MS = 10_000;
const DEVICE_ID = "dev_e2e_pixel";
const DEVICE_NAME = "Pixel lab";

const REAL_PROVIDERS = [
  "claude",
  "codex",
  "copilot",
  "opencode",
  "pi",
  "omp",
  "cursor",
  "kimi",
  "kiro",
  "gemini",
];
const USAGE_SOURCES = [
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
];

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `dock-chat-${name}.png`) });
}

/** A home that keeps the daemon away from the user's accounts, with one paired device. */
async function seedDeviceHome(): Promise<{ home: string; state: string }> {
  const home = await mkdtemp(path.join(tmpdir(), "jagentdesk-e2e-dock-chat-"));
  const state = await mkdtemp(path.join(tmpdir(), "jagentdesk-e2e-dock-chat-state-"));
  const config = {
    version: 1,
    daemon: { relay: { enabled: false } },
    builtinPlugins: Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
    agents: {
      providers: Object.fromEntries(REAL_PROVIDERS.map((id) => [id, { enabled: false }])),
    },
    features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
  };
  await writeFile(path.join(home, "config.json"), `${JSON.stringify(config, null, 2)}\n`);
  await mkdir(path.join(home, "remote-devices"), { recursive: true });
  const now = Date.now();
  const devices = {
    v: 1,
    devices: [
      {
        deviceId: DEVICE_ID,
        publicKey: "e2e-dock-chat-public-key",
        info: {
          name: DEVICE_NAME,
          platform: "android",
          formFactor: "phone",
          osVersion: "15",
          model: "Pixel 9",
          agentVersion: "0.15.0",
        },
        pairedAtMs: now,
        lastSeenMs: now,
        policy: { mode: "ask", allowShell: true, allowFiles: true, paused: false },
        capabilities: ["screen", "touch", "shell"],
        fileRoots: [],
      },
    ],
  };
  await writeFile(
    path.join(home, "remote-devices", "devices.json"),
    `${JSON.stringify(devices, null, 2)}\n`,
    { mode: 0o600 },
  );
  return { home, state };
}

interface CreateGate {
  /** Resolves when the app sent its agent create request. */
  requested: Promise<void>;
  /** The number of create requests the app sent. */
  count(): number;
}

/** Holds the app's create request for `delayMs`, or answers it with `fail`. */
async function gateCreate(
  page: Page,
  port: number,
  behaviour: { delayMs: number } | { fail: string; delayMs?: number },
): Promise<CreateGate> {
  let count = 0;
  let markRequested: () => void = () => {};
  const requested = new Promise<void>((resolve) => {
    markRequested = resolve;
  });
  await page.routeWebSocket(wsRoutePatternForPort(String(port)), (ws: WebSocketRoute) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      const request = readCreateRequest(message);
      if (!request) {
        server.send(message);
        return;
      }
      count += 1;
      markRequested();
      if ("fail" in behaviour) {
        const reply = JSON.stringify({
          type: "session",
          message: failureReply(request, behaviour.fail),
        });
        setTimeout(() => ws.send(reply), behaviour.delayMs ?? 0);
        return;
      }
      setTimeout(() => server.send(message), behaviour.delayMs);
    });
    server.onMessage((message) => ws.send(message));
  });
  return { requested, count: () => count };
}

interface CreateRequest {
  /** `agent.create.request` (hosts with creationLifecycle) or the legacy `create_agent_request`. */
  type: "agent.create.request" | "create_agent_request";
  requestId: string;
}

function readCreateRequest(message: string | Buffer): CreateRequest | null {
  // The app sends its frames as binary; they are UTF-8 JSON like the text ones.
  const raw = typeof message === "string" ? message : message.toString("utf8");
  try {
    const envelope = JSON.parse(raw) as { type?: unknown; message?: Record<string, unknown> };
    const inner = envelope.type === "session" ? envelope.message : null;
    if (typeof inner?.requestId !== "string") return null;
    if (inner.type !== "agent.create.request" && inner.type !== "create_agent_request") return null;
    return { type: inner.type, requestId: inner.requestId };
  } catch {
    return null;
  }
}

function failureReply(request: CreateRequest, error: string): Record<string, unknown> {
  if (request.type === "agent.create.request") {
    return {
      type: "agent.create.response",
      payload: { requestId: request.requestId, agent: null, error },
    };
  }
  return {
    type: "status",
    payload: { status: "agent_create_failed", requestId: request.requestId, error },
  };
}

/** Records, in the page, when the message was sent (Enter or Send) and when `text` showed in the chat. */
async function watchFirstMessage(page: Page, text: string): Promise<void> {
  await page.evaluate((expected) => {
    const marks = { sentAt: 0, shownAt: 0 };
    (window as unknown as { __firstMessage: typeof marks }).__firstMessage = marks;
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" && !event.shiftKey && marks.sentAt === 0) {
          marks.sentAt = performance.now();
        }
      },
      true,
    );
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (marks.sentAt === 0 && target?.closest('[aria-label="Send message"]')) {
          marks.sentAt = performance.now();
        }
      },
      true,
    );
    const observer = new MutationObserver(() => {
      if (marks.shownAt !== 0) return;
      const pending = document.querySelector('[data-testid="draft-pending-conversation"]');
      if (pending?.textContent?.includes(expected)) {
        marks.shownAt = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }, text);
}

async function firstMessageDelayMs(page: Page): Promise<number> {
  return page.evaluate(() => {
    const marks = (window as unknown as { __firstMessage: { sentAt: number; shownAt: number } })
      .__firstMessage;
    return marks.shownAt - marks.sentAt;
  });
}

interface DockSurface {
  name: string;
  url(serverId: string): string;
  /** Brings the chat on screen and returns what holds it. */
  open(page: Page): Promise<Locator>;
  /** Takes the chat off screen (it unmounts), then brings it back. */
  leave(page: Page): Promise<void>;
  comeBack(page: Page): Promise<Locator>;
}

// The device page's chat column (desktop). On phones an offline device has no toolbar, so its chat
// sheet cannot be opened without a live device; the phone run uses the Workbench dock instead.
const DEVICE_SURFACE: DockSurface = {
  name: "device",
  url: (serverId) =>
    `/h/${encodeURIComponent(serverId)}/remote-devices?device=${DEVICE_ID}&tab=screen`,
  async open(page) {
    await expect(page.getByTestId("remote-device-page")).toBeVisible({ timeout: 60_000 });
    const panel = page.getByTestId("remote-device-chat-panel");
    await expect(panel).toBeVisible();
    return panel;
  },
  // The chat column belongs to the Screen tab.
  async leave(page) {
    await page.getByText("Shell", { exact: true }).click();
    await expect(page.getByTestId("remote-device-chat-panel")).toHaveCount(0);
  },
  async comeBack(page) {
    await page.getByText("Screen", { exact: true }).click();
    const panel = page.getByTestId("remote-device-chat-panel");
    await expect(panel).toBeVisible();
    return panel;
  },
};

// The Workbench screen's agent dock: a right column on desktop, a full-width panel behind the
// "Ask AI" button on phones.
const WORKBENCH_SURFACE: DockSurface = {
  name: "workbench",
  url: (serverId) => `/h/${encodeURIComponent(serverId)}/proxy`,
  async open(page) {
    const fab = page.getByTestId("proxy-chat-fab");
    const draft = page.getByTestId("workbench-draft-chat");
    await expect(fab.or(draft)).toBeVisible({ timeout: 60_000 });
    if (await fab.isVisible()) await fab.click();
    await expect(draft).toBeVisible();
    return page.getByTestId("proxy-chat-dock");
  },
  async leave(page) {
    await page.getByLabel("Collapse chat").click();
    await expect(page.getByTestId("proxy-chat-dock")).toHaveCount(0);
  },
  async comeBack(page) {
    const fab = page.getByTestId("proxy-chat-fab");
    if (await fab.isVisible()) await fab.click();
    else await page.getByTestId("proxy-chat-toggle").click();
    const panel = page.getByTestId("proxy-chat-dock");
    await expect(panel).toBeVisible();
    return panel;
  },
};

for (const run of [
  { viewport: { name: "desktop", width: 1440, height: 900 }, surface: DEVICE_SURFACE },
  { viewport: { name: "desktop", width: 1440, height: 900 }, surface: WORKBENCH_SURFACE },
  { viewport: { name: "phone", width: 390, height: 844 }, surface: WORKBENCH_SURFACE },
]) {
  const { viewport, surface } = run;
  const label = `${viewport.name}-${surface.name}`;
  test.describe(`dock chat first message (${surface.name}, ${viewport.name})`, () => {
    test.setTimeout(180_000);
    let daemon: IsolatedHostDaemon | null = null;
    let state: string | null = null;
    let workspace: Awaited<ReturnType<typeof seedWorkspace>> | null = null;
    let serverId = "";

    test.beforeEach(async ({ page }) => {
      serverId = `srv_dock_chat_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const seeded = await seedDeviceHome();
      state = seeded.state;
      daemon = await startIsolatedHostDaemon(serverId, {
        jagentdeskHome: seeded.home,
        environment: {
          NODE_ENV: "development",
          XDG_STATE_HOME: path.join(seeded.state, "xdg-state"),
          OPENCODE_CONFIG_DIR: path.join(seeded.state, "opencode"),
          JAGENTDESK_TAILSCALE_ENABLED: "0",
          JAGENTDESK_RELAY_ENABLED: "0",
        },
      });
      // A project, so the agent gets its own workspace like on the user's host.
      workspace = await seedWorkspace({ repoPrefix: "dock-chat-", port: daemon.port });
      const host = buildSeededHost({
        serverId,
        endpoint: `127.0.0.1:${daemon.port}`,
        nowIso: new Date().toISOString(),
      });
      await page.route(/:6767\b/, (route) => route.abort());
      await page.routeWebSocket(/:6767\b/, async (socket) => {
        await socket.close({ code: 1008, reason: "Blocked developer daemon during e2e." });
      });
      await page.addInitScript(
        ({ seededHost, preferences }) => {
          localStorage.setItem("@jagentdesk:e2e", "1");
          localStorage.setItem("@jagentdesk:daemon-registry", JSON.stringify([seededHost]));
          localStorage.setItem("@jagentdesk:create-agent-preferences", JSON.stringify(preferences));
        },
        { seededHost: host, preferences: buildCreateAgentPreferences(serverId) },
      );
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test.afterEach(async () => {
      await workspace?.cleanup();
      workspace = null;
      await daemon?.close();
      daemon = null;
      if (state) await rm(state, { recursive: true, force: true });
      state = null;
    });

    /** Desktop sends on Enter; phones insert a newline on Enter and send with the button. */
    async function send(panel: Locator, input: Locator) {
      if (viewport.name === "phone") {
        await panel.getByRole("button", { name: "Send message" }).click();
      } else {
        await input.press("Enter");
      }
    }

    async function openChat(page: Page) {
      await gotoAppShell(page);
      await page.goto(surface.url(serverId));
      const panel = await surface.open(page);
      const input = panel.getByRole("textbox", { name: "Message agent..." });
      await expect(input).toBeEditable({ timeout: 30_000 });
      return { panel, input };
    }

    test("the message shows at once, stays through the switch, and is not doubled", async ({
      page,
    }) => {
      if (!daemon) throw new Error("daemon not started");
      const gate = await gateCreate(page, daemon.port, { delayMs: CREATE_DELAY_MS });
      const { panel, input } = await openChat(page);
      const text = "Open the camera and take a photo";
      await shot(page, `${label}-1-before-send`);

      await watchFirstMessage(page, text);
      await input.fill(text);
      await send(panel, input);

      const pending = panel.getByTestId("draft-pending-conversation");
      await expect(pending.getByText(text)).toBeVisible({ timeout: 2_000 });
      await expect(input).toHaveValue("");
      const shownMs = await firstMessageDelayMs(page);
      console.log(`[A45.19] ${label}: message visible ${shownMs.toFixed(1)} ms after send`);
      expect(shownMs).toBeLessThanOrEqual(100);
      await gate.requested;
      await shot(page, `${label}-2-pending`);

      // Still creating after a few seconds: the message stays, once.
      await page.waitForTimeout(3_000);
      await expect(pending.getByText(text)).toHaveCount(1);

      // The agent arrives: its pane takes over with the same single message.
      await expect(pending).toHaveCount(0, { timeout: CREATE_DELAY_MS + 30_000 });
      if (surface === DEVICE_SURFACE) {
        await expect(page.getByTestId("remote-device-chat-title")).toBeEnabled();
      }
      const sent = panel.getByTestId("user-message").filter({ hasText: text });
      await expect(sent).toHaveCount(1);
      await page.waitForTimeout(1_500);
      await expect(sent).toHaveCount(1);
      // In the dock once: no pending copy beside the row.
      await expect(panel.getByText(text)).toHaveCount(1);
      expect(gate.count()).toBe(1);
      await shot(page, `${label}-3-agent`);
    });

    test("a failed create gives the text back to the composer with the error", async ({ page }) => {
      if (!daemon) throw new Error("daemon not started");
      await gateCreate(page, daemon.port, { fail: "Provider could not start" });
      const { panel, input } = await openChat(page);
      const text = "List the installed apps";
      await input.fill(text);
      await send(panel, input);

      await expect(input).toHaveValue(text, { timeout: 10_000 });
      await expect(panel.getByText("Provider could not start")).toBeVisible();
      await expect(panel.getByTestId("draft-pending-conversation")).toHaveCount(0);
      if (surface === DEVICE_SURFACE) {
        await expect(page.getByTestId("remote-device-chat-title")).toBeDisabled();
      }
      await shot(page, `${label}-4-failed`);
    });

    test("leaving and coming back while creating keeps the message and creates one agent", async ({
      page,
    }) => {
      if (!daemon) throw new Error("daemon not started");
      const gate = await gateCreate(page, daemon.port, { delayMs: CREATE_DELAY_MS });
      const { panel, input } = await openChat(page);
      const text = "Record the screen for ten seconds";
      await input.fill(text);
      await send(panel, input);
      await expect(panel.getByTestId("draft-pending-conversation").getByText(text)).toBeVisible();
      await gate.requested;

      await surface.leave(page);
      await page.waitForTimeout(1_000);
      const back = await surface.comeBack(page);
      const pending = back.getByTestId("draft-pending-conversation");
      await expect(pending.getByText(text)).toBeVisible({ timeout: 2_000 });
      await expect(back.getByRole("textbox", { name: "Message agent..." })).toHaveValue("");
      await shot(page, `${label}-5-back-while-creating`);

      await expect(pending).toHaveCount(0, { timeout: CREATE_DELAY_MS + 30_000 });
      await expect(back.getByTestId("user-message").filter({ hasText: text })).toHaveCount(1);
      expect(gate.count()).toBe(1);
    });

    test("a create that fails while away gives the text back on return", async ({ page }) => {
      if (!daemon) throw new Error("daemon not started");
      await gateCreate(page, daemon.port, { fail: "Provider could not start", delayMs: 3_000 });
      const { panel, input } = await openChat(page);
      const text = "Install the debug build";
      await input.fill(text);
      await send(panel, input);
      await expect(panel.getByTestId("draft-pending-conversation").getByText(text)).toBeVisible();

      await surface.leave(page);
      await page.waitForTimeout(5_000);
      const back = await surface.comeBack(page);
      await expect(back.getByRole("textbox", { name: "Message agent..." })).toHaveValue(text, {
        timeout: 10_000,
      });
      await expect(back.getByText("Provider could not start")).toBeVisible();
      await expect(back.getByTestId("draft-pending-conversation")).toHaveCount(0);
      await shot(page, `${label}-6-failed-while-away`);
    });
  });
}
