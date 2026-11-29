import { describe, expect, test } from "vitest";
import pino from "pino";
import type {
  BrowserAutomationCommandName,
  BrowserAutomationExecuteRequest,
  BrowserAutomationExecuteResponse,
} from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import { BROWSER_AUTOMATION_COMMAND_NAMES } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type { SessionOutboundMessage } from "../messages.js";
import { BrowserToolsBroker, type BrowserHostClient } from "./broker.js";
import { BrowserTabViewers, NO_DESKTOP_MESSAGE, type BrowserTabViewer } from "./tab-viewers.js";

// Spec 04 §27f (ADR-0071): agent tabs for every client, and their live view through the daemon.

const BROWSER_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_BROWSER_ID = "22222222-2222-4222-8222-222222222222";
const WORKSPACE_ID = "ws-1";
const FRAME = "/9j/4AAQSkZJRgABAQ";

type Payload = BrowserAutomationExecuteResponse["payload"];

/** A desktop that answers every command at once, keeping its own list of tabs. */
class FakeDesktop implements BrowserHostClient {
  readonly hostKind = "desktop app";
  readonly requests: BrowserAutomationExecuteRequest[] = [];
  readonly tabs = new Map<string, { url: string; title: string }>();
  broker: BrowserToolsBroker | null = null;
  nextBrowserId = BROWSER_ID;

  constructor(
    readonly id: string,
    readonly label: string,
    readonly supportedCommands: readonly BrowserAutomationCommandName[] = [
      ...BROWSER_AUTOMATION_COMMAND_NAMES,
    ],
  ) {}

  sendBrowserAutomationRequest(request: BrowserAutomationExecuteRequest): void {
    this.requests.push(request);
    queueMicrotask(() => {
      this.broker?.receiveResponse({
        type: "browser.automation.execute.response",
        payload: this.answer(request),
      });
    });
  }

  commands(name: string): BrowserAutomationExecuteRequest[] {
    return this.requests.filter((request) => request.command.command === name);
  }

  private answer(request: BrowserAutomationExecuteRequest): Payload {
    const { requestId, command } = request;
    switch (command.command) {
      case "new_tab": {
        const url = command.args.url ?? "about:blank";
        this.tabs.set(this.nextBrowserId, { url, title: "" });
        return {
          requestId,
          ok: true,
          result: {
            command: "new_tab",
            browserId: this.nextBrowserId,
            workspaceId: WORKSPACE_ID,
            url,
          },
        };
      }
      case "list_tabs":
        return {
          requestId,
          ok: true,
          result: {
            command: "list_tabs",
            tabs: [...this.tabs].map(([browserId, tab]) => ({
              browserId,
              workspaceId: WORKSPACE_ID,
              url: tab.url,
              title: tab.title,
              isActive: false,
              isLoading: false,
            })),
          },
        };
      case "view_screencast":
        return {
          requestId,
          ok: true,
          result: {
            command: "view_screencast",
            browserId: command.args.browserId,
            active: command.args.action === "start",
          },
        };
      case "view_input":
        return {
          requestId,
          ok: true,
          result: { command: "view_input", browserId: command.args.browserId },
        };
      default:
        return {
          requestId,
          ok: false,
          error: { code: "browser_unsupported", message: "not in this fake", retryable: false },
        };
    }
  }
}

class RecordingViewer implements BrowserTabViewer {
  readonly messages: SessionOutboundMessage[] = [];
  behind = false;
  deliver(message: SessionOutboundMessage, options?: { droppable: boolean }): boolean {
    if (this.behind && options?.droppable) return false;
    this.messages.push(message);
    return true;
  }
  frames(): SessionOutboundMessage[] {
    return this.messages.filter((message) => message.type === "browser.tab.frame");
  }
}

function setup(options: { supportedCommands?: readonly BrowserAutomationCommandName[] } = {}) {
  const broker = new BrowserToolsBroker({ defaultTimeoutMs: 1_000, now: () => 1_000 });
  const files = new Map<string, string>();
  broker.setLocalFiles({
    resolveUrl: async (url) => files.get(url) ?? null,
    shareFile: async (filePath) => ({ url: `http://127.0.0.1:1/api/agent-files/t/${filePath}` }),
  });
  const desktop = new FakeDesktop("conn-desktop", "MacBook", options.supportedCommands);
  desktop.broker = broker;
  const unregister = broker.registerClient(desktop);
  const viewers = new BrowserTabViewers({ broker, logger: pino({ level: "silent" }) });
  const changes: string[][] = [];
  broker.onAgentTabsChanged((agentIds) => changes.push(agentIds));
  return { broker, desktop, unregister, viewers, files, changes };
}

async function openTab(broker: BrowserToolsBroker, url: string, agentId = "agent-1") {
  const payload = await broker.execute({
    agentId,
    workspaceId: WORKSPACE_ID,
    command: { command: "new_tab", args: { url } },
  });
  expect(payload.ok).toBe(true);
}

function frameFrom(browserId = BROWSER_ID) {
  return {
    type: "browser.screencast.frame" as const,
    browserId,
    seq: 1,
    mimeType: "image/jpeg" as const,
    dataBase64: FRAME,
    width: 1280,
    height: 800,
  };
}

describe("agent browser tabs", () => {
  test("a tab an agent opens is listed for that agent only, with its desktop and file", async () => {
    const { broker, viewers, files, changes } = setup();
    files.set("http://127.0.0.1:1/api/agent-files/tok/report.html", "/w/app/docs/report.html");
    await openTab(broker, "http://127.0.0.1:1/api/agent-files/tok/report.html");

    const listed = await viewers.list("agent-1");
    expect(listed.tabs).toEqual([
      expect.objectContaining({
        browserId: BROWSER_ID,
        agentId: "agent-1",
        device: "MacBook",
        available: true,
        live: true,
        filePath: "/w/app/docs/report.html",
      }),
    ]);
    expect((await viewers.list("agent-2")).tabs).toEqual([]);
    expect(changes).toContainEqual(["agent-1"]);
  });

  test("closing the desktop keeps the tab, unavailable; tabs closed in the app drop out", async () => {
    const { broker, desktop, unregister, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");

    unregister();
    expect((await viewers.list("agent-1")).tabs).toEqual([
      expect.objectContaining({ browserId: BROWSER_ID, available: false }),
    ]);

    broker.registerClient(desktop);
    desktop.tabs.get(BROWSER_ID)!.title = "Vite App";
    expect((await viewers.list("agent-1")).tabs).toEqual([
      expect.objectContaining({ available: true, title: "Vite App" }),
    ]);

    desktop.tabs.delete(BROWSER_ID);
    expect((await viewers.list("agent-1")).tabs).toEqual([]);
  });

  test("a desktop without the live view lists its tabs as not live", async () => {
    const { broker, viewers } = setup({
      supportedCommands: BROWSER_AUTOMATION_COMMAND_NAMES.filter(
        (name) => name !== "view_screencast" && name !== "view_input",
      ),
    });
    await openTab(broker, "http://localhost:5173/");
    expect((await viewers.list("agent-1")).tabs[0]).toMatchObject({ available: true, live: false });
  });
});

describe("live view", () => {
  test("the screencast runs only while someone watches, and frames reach only watchers", async () => {
    const { broker, desktop, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    const watcher = new RecordingViewer();
    const other = new RecordingViewer();

    expect(
      await viewers.subscribe({ viewer: watcher, agentId: "agent-1", browserId: BROWSER_ID }),
    ).toEqual({ device: "MacBook", error: null });
    expect(desktop.commands("view_screencast").map((r) => r.command.args)).toEqual([
      { browserId: BROWSER_ID, action: "start" },
    ]);

    viewers.frame("conn-desktop", frameFrom());
    viewers.frame("someone-else", frameFrom());
    expect(watcher.frames()).toHaveLength(1);
    expect(other.frames()).toHaveLength(0);

    viewers.unsubscribe(watcher, BROWSER_ID);
    await Promise.resolve();
    expect(desktop.commands("view_screencast").map((r) => r.command.args)).toEqual([
      { browserId: BROWSER_ID, action: "start" },
      { browserId: BROWSER_ID, action: "stop" },
    ]);
    viewers.frame("conn-desktop", frameFrom());
    expect(watcher.frames()).toHaveLength(1);
    expect(viewers.activeStreams()).toEqual([]);
  });

  test("a second watcher shares the stream; the last one leaving stops it", async () => {
    const { broker, desktop, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    const first = new RecordingViewer();
    const second = new RecordingViewer();
    await viewers.subscribe({ viewer: first, agentId: "agent-1", browserId: BROWSER_ID });
    await viewers.subscribe({ viewer: second, agentId: "agent-1", browserId: BROWSER_ID });
    expect(desktop.commands("view_screencast")).toHaveLength(1);

    viewers.detach(first);
    expect(desktop.commands("view_screencast")).toHaveLength(1);
    viewers.detach(second);
    expect(desktop.commands("view_screencast")).toHaveLength(2);
  });

  test("a client too far behind skips frames instead of queueing them", async () => {
    const { broker, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    const slow = new RecordingViewer();
    await viewers.subscribe({ viewer: slow, agentId: "agent-1", browserId: BROWSER_ID });
    slow.behind = true;
    viewers.frame("conn-desktop", frameFrom());
    slow.behind = false;
    viewers.frame("conn-desktop", frameFrom());
    expect(slow.frames()).toHaveLength(1);
  });

  test("watching another agent's tab or a tab with no desktop is refused", async () => {
    const { broker, unregister, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    const viewer = new RecordingViewer();
    expect(
      (await viewers.subscribe({ viewer, agentId: "agent-2", browserId: BROWSER_ID })).error,
    ).not.toBeNull();
    expect(
      (await viewers.subscribe({ viewer, agentId: "agent-1", browserId: SECOND_BROWSER_ID })).error,
    ).not.toBeNull();
    unregister();
    expect(await viewers.subscribe({ viewer, agentId: "agent-1", browserId: BROWSER_ID })).toEqual({
      device: "MacBook",
      error: NO_DESKTOP_MESSAGE,
    });
  });

  test("the desktop leaving ends the stream for its watchers", async () => {
    const { broker, unregister, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    const viewer = new RecordingViewer();
    await viewers.subscribe({ viewer, agentId: "agent-1", browserId: BROWSER_ID });
    unregister();
    expect(viewer.messages).toContainEqual({
      type: "browser.tab.frames.ended",
      payload: { browserId: BROWSER_ID, reason: "host_gone" },
    });
    expect(viewers.activeStreams()).toEqual([]);
  });

  test("input goes to the desktop holding the tab", async () => {
    const { broker, desktop, viewers } = setup();
    await openTab(broker, "http://localhost:5173/");
    expect(
      await viewers.input({
        agentId: "agent-1",
        browserId: BROWSER_ID,
        input: { kind: "tap", x: 0.5, y: 0.25 },
      }),
    ).toBeNull();
    expect(desktop.commands("view_input").at(-1)?.command.args).toEqual({
      browserId: BROWSER_ID,
      input: { kind: "tap", x: 0.5, y: 0.25 },
    });
    expect(
      await viewers.input({ agentId: "agent-2", browserId: BROWSER_ID, input: { kind: "reload" } }),
    ).not.toBeNull();
  });
});
