import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionInboundMessage, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import type { DesktopBrowserTabSleepPreparation } from "@/desktop/host";
import {
  clearResidentBrowserWebviewsForTests,
  ensureResidentBrowserWebview,
  getResidentBrowserWebview,
  presentBrowserWebview,
  releaseResidentBrowserWebview,
  removeResidentBrowserWebview,
} from "./resident-webviews";
import {
  BROWSER_TAB_SLEEP_AFTER_MS,
  holdBrowserTabAwake,
  installBrowserTabSleep,
  isBrowserTabSleeping,
  listSleepingBrowserTabs,
  resetBrowserTabSleepForTests,
  setBrowserTabSleepDepsForTests,
  sweepBrowserTabs,
  wakeBrowserTab,
} from "./tab-sleep";
import { createWorkspaceBrowser, getBrowserRecord, useBrowserStore } from "./store";
import { mountBrowserAutomationHandler } from "./automation/handler";

vi.mock("@/desktop/browser/proxy", () => ({
  installBrowserProxyRendererBridge: () => {},
  readHostBrowserRouting: () => ({ kind: "local" }),
  prepareHostBrowserPartition: async () => ({
    ok: true,
    partition: "persist:jagentdesk-browser",
    isRemoteHost: false,
  }),
}));

type ExecuteRequest = Extract<
  SessionOutboundMessage,
  { type: "browser.automation.execute.request" }
>;
type ExecuteResponse = Extract<
  SessionInboundMessage,
  { type: "browser.automation.execute.response" }
>;

const WORKSPACE_ID = "ws-1";
const SERVER_ID = "server-1";
const PARTITION = "persist:jagentdesk-browser";

let now = 1_000_000;
let prepareResult: DesktopBrowserTabSleepPreparation;
const prepareSleep = vi.fn(async (_browserId: string) => prepareResult);
const finishWake = vi.fn(async (_browserId: string) => true);
const registered = new Set<string>();
const executeAutomationCommand = vi.fn(async (request: ExecuteRequest) => ({
  requestId: request.requestId,
  ok: true as const,
  result: {
    command: "list_tabs" as const,
    tabs: [] as Array<{
      browserId: string;
      url: string;
      title: string;
      isActive: boolean;
      isLoading: boolean;
    }>,
  },
}));

function openParkedTab(url: string): string {
  const { browserId } = createWorkspaceBrowser({ initialUrl: url });
  const webview = ensureResidentBrowserWebview({
    browserId,
    serverId: SERVER_ID,
    workspaceId: WORKSPACE_ID,
    url,
  });
  expect(webview).not.toBeNull();
  return browserId;
}

function advance(ms: number): void {
  now += ms;
}

beforeEach(() => {
  now = 1_000_000;
  registered.clear();
  prepareSleep.mockClear();
  finishWake.mockClear();
  executeAutomationCommand.mockClear();
  prepareResult = { ok: true, url: "https://example.test/after", title: "After" };
  vi.stubGlobal("jagentdeskDesktop", {
    platform: "darwin",
    browser: {
      profilePartition: PARTITION,
      registerAttachedBrowser: async () => {},
      prepareSleep,
      finishWake,
      executeAutomationCommand,
    },
  });
  setBrowserTabSleepDepsForTests({
    now: () => now,
    isRegistered: async ({ browserId }) => registered.has(browserId),
    delay: async () => {
      // A wake polls until main lists the new guest; the test's "main" registers it at once.
      for (const element of document.querySelectorAll("webview[data-jagentdesk-browser-id]")) {
        registered.add(element.getAttribute("data-jagentdesk-browser-id") ?? "");
      }
    },
  });
});

afterEach(() => {
  resetBrowserTabSleepForTests();
  clearResidentBrowserWebviewsForTests();
  useBrowserStore.setState({ browsersById: {} });
  vi.unstubAllGlobals();
});

describe("browser tab sleep (spec 47.1)", () => {
  it("sleeps a parked tab after 5 minutes unused and keeps its id, URL and title", async () => {
    const browserId = openParkedTab("https://example.test/before");
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS - 1);
    expect(await sweepBrowserTabs()).toEqual([]);
    expect(getResidentBrowserWebview(browserId)).not.toBeNull();

    advance(1);
    expect(await sweepBrowserTabs()).toEqual([browserId]);

    expect(prepareSleep).toHaveBeenCalledWith(browserId);
    expect(isBrowserTabSleeping(browserId)).toBe(true);
    expect(document.querySelector(`webview[data-jagentdesk-browser-id="${browserId}"]`)).toBe(null);
    expect(listSleepingBrowserTabs()).toEqual([
      {
        browserId,
        serverId: SERVER_ID,
        workspaceId: WORKSPACE_ID,
        partition: PARTITION,
        url: "https://example.test/after",
        title: "After",
        sleptAt: now,
      },
    ]);
    expect(getBrowserRecord(browserId)?.url).toBe("https://example.test/after");
    expect(getBrowserRecord(browserId)?.title).toBe("After");
  });

  it("never sleeps a tab a pane shows or an agent is driving", async () => {
    const shown = openParkedTab("https://example.test/shown");
    const driven = openParkedTab("https://example.test/driven");
    const anchor = document.createElement("div");
    document.body.appendChild(anchor);
    presentBrowserWebview(shown, getResidentBrowserWebview(shown)!, anchor, anchor, {
      mode: "responsive",
    });
    const release = holdBrowserTabAwake(driven);

    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS * 3);
    expect(await sweepBrowserTabs()).toEqual([]);

    release();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    expect(await sweepBrowserTabs()).toEqual([driven]);
    expect(isBrowserTabSleeping(shown)).toBe(false);
    anchor.remove();
  });

  it("stays awake when main refuses (pending dialog, download, live view)", async () => {
    const browserId = openParkedTab("https://example.test/dialog");
    prepareResult = { ok: false, reason: "dialog" };
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    expect(await sweepBrowserTabs()).toEqual([]);
    expect(isBrowserTabSleeping(browserId)).toBe(false);
    expect(getResidentBrowserWebview(browserId)).not.toBeNull();
  });

  it("does not re-attach the old webview when its pane releases it during sleep", async () => {
    const browserId = openParkedTab("https://example.test/pane");
    const oldWebview = getResidentBrowserWebview(browserId)!;
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    await sweepBrowserTabs();

    releaseResidentBrowserWebview(browserId, oldWebview);
    expect(oldWebview.isConnected).toBe(false);
    expect(getResidentBrowserWebview(browserId)).toBeNull();
  });

  it("wakes with a new webview at the same URL and partition, then restores the scroll", async () => {
    const browserId = openParkedTab("https://example.test/before");
    const oldWebview = getResidentBrowserWebview(browserId);
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    await sweepBrowserTabs();

    await expect(wakeBrowserTab(browserId)).resolves.toBe(true);

    const webview = getResidentBrowserWebview(browserId);
    expect(webview).not.toBeNull();
    expect(webview).not.toBe(oldWebview);
    expect(webview?.getAttribute("src")).toBe("https://example.test/after");
    expect(webview?.getAttribute("partition")).toBe(PARTITION);
    expect(isBrowserTabSleeping(browserId)).toBe(false);
    expect(finishWake).toHaveBeenCalledWith(browserId);
  });

  it("forgets a sleeping tab that is closed", async () => {
    installBrowserTabSleep();
    const browserId = openParkedTab("https://example.test/closed");
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    await sweepBrowserTabs();
    expect(isBrowserTabSleeping(browserId)).toBe(true);

    useBrowserStore.getState().removeBrowser(browserId);
    removeResidentBrowserWebview(browserId);
    await vi.waitFor(() => expect(isBrowserTabSleeping(browserId)).toBe(false));
    expect(listSleepingBrowserTabs()).toEqual([]);
  });
});

describe("browser tools on a sleeping tab", () => {
  class FakeClient {
    readonly responses: ExecuteResponse[] = [];
    private handler: ((request: ExecuteRequest) => void) | null = null;
    on(_type: "browser.automation.execute.request", handler: (request: ExecuteRequest) => void) {
      this.handler = handler;
      return () => {
        this.handler = null;
      };
    }
    sendBrowserAutomationExecuteResponse(response: ExecuteResponse) {
      this.responses.push(response);
    }
    receive(request: ExecuteRequest) {
      this.handler?.(request);
    }
  }

  async function sleepingTab(): Promise<string> {
    const browserId = openParkedTab("https://example.test/before");
    await sweepBrowserTabs();
    advance(BROWSER_TAB_SLEEP_AFTER_MS);
    await sweepBrowserTabs();
    expect(isBrowserTabSleeping(browserId)).toBe(true);
    return browserId;
  }

  it("keeps a sleeping tab in list_tabs so the agent's tab id stays valid", async () => {
    const browserId = await sleepingTab();
    const client = new FakeClient();
    const unmount = mountBrowserAutomationHandler({ client, serverId: SERVER_ID });
    client.receive({
      type: "browser.automation.execute.request",
      requestId: "list-1",
      workspaceId: WORKSPACE_ID,
      command: { command: "list_tabs", args: {} },
    });
    await vi.waitFor(() => expect(client.responses).toHaveLength(1));
    const payload = client.responses[0]!.payload;
    expect(payload.ok && payload.result.command === "list_tabs" && payload.result.tabs).toEqual([
      {
        browserId,
        workspaceId: WORKSPACE_ID,
        url: "https://example.test/after",
        title: "After",
        isActive: false,
        isLoading: false,
      },
    ]);
    unmount();
  });

  it("wakes the tab before running the command", async () => {
    const browserId = await sleepingTab();
    const client = new FakeClient();
    const unmount = mountBrowserAutomationHandler({ client, serverId: SERVER_ID });
    executeAutomationCommand.mockImplementationOnce(async (request) => {
      // By the time main runs the command, the tab has its webview again.
      expect(getResidentBrowserWebview(browserId)).not.toBeNull();
      expect(isBrowserTabSleeping(browserId)).toBe(false);
      return {
        requestId: request.requestId,
        ok: true as const,
        result: { command: "list_tabs" as const, tabs: [] },
      };
    });
    client.receive({
      type: "browser.automation.execute.request",
      requestId: "snap-1",
      workspaceId: WORKSPACE_ID,
      command: { command: "snapshot", args: { browserId } },
    });
    await vi.waitFor(() => expect(client.responses).toHaveLength(1));
    expect(executeAutomationCommand).toHaveBeenCalledTimes(1);
    expect(client.responses[0]!.payload.ok).toBe(true);
    unmount();
  });
});
