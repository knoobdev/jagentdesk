import { describe, expect, test } from "vitest";
import { JAGENTDESK_BROWSER_PROFILE_PARTITION } from "../browser-profile.js";
import { getHostBrowserProxyPartition } from "../browser-proxy/partition.js";
import {
  getJAgentDeskBrowserIdForWebContents,
  getJAgentDeskBrowserScope,
  isJAgentDeskBrowserWebviewAttach,
  prepareJAgentDeskBrowserWebContents,
  registerAttachedJAgentDeskBrowser,
  unregisterJAgentDeskBrowser,
  unregisterJAgentDeskBrowserFromHost,
} from "./index.js";

class FakeRenderer {
  public constructor(public readonly id: number) {}

  public isDestroyed(): boolean {
    return false;
  }
}

class FakeBrowserGuest {
  public readonly backgroundThrottlingCalls: boolean[] = [];
  private destroyedListener: (() => void) | null = null;
  private destroyed = false;

  public constructor(
    public readonly id: number,
    public readonly hostWebContents: FakeRenderer,
    public readonly session: object,
  ) {}

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public setBackgroundThrottling(allowed: boolean): void {
    this.backgroundThrottlingCalls.push(allowed);
  }

  public once(event: "destroyed", listener: () => void): void {
    expect(event).toBe("destroyed");
    this.destroyedListener = listener;
  }

  public destroy(): void {
    this.destroyed = true;
    this.destroyedListener?.();
  }
}

describe("browser webview attachment", () => {
  test("accepts only allowed URLs on the shared profile or registered host proxy partitions", () => {
    const hostPartition = getHostBrowserProxyPartition("remote-host-a");
    const unregisteredHostPartition = getHostBrowserProxyPartition("remote-host-b");
    const isAllowedHostPartition = (partition: string) => partition === hostPartition;

    expect(
      isJAgentDeskBrowserWebviewAttach({
        src: "https://example.com",
        partition: JAGENTDESK_BROWSER_PROFILE_PARTITION,
        isAllowedHostPartition,
      }),
    ).toBe(true);
    expect(
      isJAgentDeskBrowserWebviewAttach({
        src: "http://localhost:3000",
        partition: hostPartition,
        isAllowedHostPartition,
      }),
    ).toBe(true);
    expect(
      isJAgentDeskBrowserWebviewAttach({
        src: "http://localhost:3000",
        partition: unregisteredHostPartition,
        isAllowedHostPartition,
      }),
    ).toBe(false);
    expect(
      isJAgentDeskBrowserWebviewAttach({
        src: "https://example.com",
        partition: "persist:jagentdesk-browser-tab-a",
        isAllowedHostPartition,
      }),
    ).toBe(false);
    expect(
      isJAgentDeskBrowserWebviewAttach({
        src: "https://example.com",
        partition: "persist:foreign",
        isAllowedHostPartition,
      }),
    ).toBe(false);
  });

  test("registers a guest attached to an allowed host proxy session", () => {
    const localSession = {};
    const proxiedSession = {};
    const renderer = new FakeRenderer(9);
    const guest = new FakeBrowserGuest(901, renderer, proxiedSession);

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-proxied",
      serverId: "remote-host-a",
      workspaceId: "workspace-remote",
      webContentsId: guest.id,
      sender: renderer,
      profileSession: localSession,
      isAllowedSession: (session) => session === proxiedSession,
      hostSessionForServer: (serverId) => (serverId === "remote-host-a" ? proxiedSession : {}),
      findWebContents: () => guest,
    });

    expect(registered).toBe(true);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBe("browser-proxied");
    expect(getJAgentDeskBrowserScope("browser-proxied")).toEqual({
      serverId: "remote-host-a",
      workspaceId: "workspace-remote",
    });
    unregisterJAgentDeskBrowser("browser-proxied");
  });

  test("rejects a host partition belonging to another serverId", () => {
    const localSession = {};
    const otherHostSession = {};
    const renderer = new FakeRenderer(91);
    const guest = new FakeBrowserGuest(911, renderer, otherHostSession);

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-mismatched-host",
      serverId: "remote-host-a",
      workspaceId: "workspace-remote",
      webContentsId: guest.id,
      sender: renderer,
      profileSession: localSession,
      isAllowedSession: (session) => session === otherHostSession,
      hostSessionForServer: (serverId) => (serverId === "remote-host-b" ? otherHostSession : {}),
      findWebContents: () => guest,
    });

    expect(registered).toBe(false);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBeNull();
  });

  test("rejects a registration without a serverId", () => {
    const profileSession = {};
    const renderer = new FakeRenderer(92);
    const guest = new FakeBrowserGuest(921, renderer, profileSession);

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-no-server",
      serverId: " ",
      workspaceId: "workspace-a",
      webContentsId: guest.id,
      sender: renderer,
      profileSession,
      findWebContents: () => guest,
    });

    expect(registered).toBe(false);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBeNull();
  });

  test("binds explicit browser identity to the renderer that hosts the guest", () => {
    const profileSession = {};
    const renderer = new FakeRenderer(1);
    const guest = new FakeBrowserGuest(101, renderer, profileSession);

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-a",
      serverId: "local-host",
      workspaceId: "workspace-a",
      webContentsId: guest.id,
      sender: renderer,
      profileSession,
      findWebContents: () => guest,
    });

    expect(registered).toBe(true);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBe("browser-a");
    expect(getJAgentDeskBrowserScope("browser-a")).toEqual({
      serverId: "local-host",
      workspaceId: "workspace-a",
    });
    unregisterJAgentDeskBrowser("browser-a");
  });

  test("rejects a guest hosted by another renderer", () => {
    const profileSession = {};
    const owner = new FakeRenderer(1);
    const claimant = new FakeRenderer(2);
    const guest = new FakeBrowserGuest(201, owner, profileSession);

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-rejected-owner",
      serverId: "local-host",
      workspaceId: "workspace-a",
      webContentsId: guest.id,
      sender: claimant,
      profileSession,
      findWebContents: () => guest,
    });

    expect(registered).toBe(false);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBeNull();
  });

  test("rejects a guest outside the shared profile", () => {
    const profileSession = {};
    const renderer = new FakeRenderer(1);
    const guest = new FakeBrowserGuest(301, renderer, {});

    const registered = registerAttachedJAgentDeskBrowser({
      browserId: "browser-rejected-profile",
      serverId: "local-host",
      workspaceId: "workspace-a",
      webContentsId: guest.id,
      sender: renderer,
      profileSession,
      findWebContents: () => guest,
    });

    expect(registered).toBe(false);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBeNull();
  });

  test("concurrent windows cannot swap browser identities", () => {
    const profileSession = {};
    const firstRenderer = new FakeRenderer(1);
    const secondRenderer = new FakeRenderer(2);
    const firstGuest = new FakeBrowserGuest(401, firstRenderer, profileSession);
    const secondGuest = new FakeBrowserGuest(402, secondRenderer, profileSession);
    const guests = new Map([
      [firstGuest.id, firstGuest],
      [secondGuest.id, secondGuest],
    ]);

    registerAttachedJAgentDeskBrowser({
      browserId: "browser-second",
      serverId: "local-host",
      workspaceId: "workspace-second",
      webContentsId: secondGuest.id,
      sender: secondRenderer,
      profileSession,
      findWebContents: (id) => guests.get(id) ?? null,
    });
    registerAttachedJAgentDeskBrowser({
      browserId: "browser-first",
      serverId: "local-host",
      workspaceId: "workspace-first",
      webContentsId: firstGuest.id,
      sender: firstRenderer,
      profileSession,
      findWebContents: (id) => guests.get(id) ?? null,
    });

    expect(getJAgentDeskBrowserIdForWebContents(firstGuest)).toBe("browser-first");
    expect(getJAgentDeskBrowserIdForWebContents(secondGuest)).toBe("browser-second");
    unregisterJAgentDeskBrowser("browser-first");
    unregisterJAgentDeskBrowser("browser-second");
  });

  test("unregisters the same browser only from its requesting host", () => {
    const profileSession = {};
    const firstRenderer = new FakeRenderer(11);
    const secondRenderer = new FakeRenderer(22);
    const firstGuest = new FakeBrowserGuest(501, firstRenderer, profileSession);
    const secondGuest = new FakeBrowserGuest(502, secondRenderer, profileSession);

    for (const [renderer, guest] of [
      [firstRenderer, firstGuest],
      [secondRenderer, secondGuest],
    ] as const) {
      registerAttachedJAgentDeskBrowser({
        browserId: "browser-shared-hosts",
        serverId: "local-host",
        workspaceId: "workspace-shared",
        webContentsId: guest.id,
        sender: renderer,
        profileSession,
        findWebContents: () => guest,
      });
    }

    unregisterJAgentDeskBrowserFromHost(firstRenderer.id, "browser-shared-hosts");

    expect(getJAgentDeskBrowserIdForWebContents(firstGuest)).toBeNull();
    expect(getJAgentDeskBrowserIdForWebContents(secondGuest)).toBe("browser-shared-hosts");
    expect(getJAgentDeskBrowserScope("browser-shared-hosts")).toEqual({
      serverId: "local-host",
      workspaceId: "workspace-shared",
    });
    unregisterJAgentDeskBrowser("browser-shared-hosts");
  });

  test("prepares throttling once and removes registration when the guest is destroyed", () => {
    const profileSession = {};
    const renderer = new FakeRenderer(31);
    const guest = new FakeBrowserGuest(601, renderer, profileSession);
    prepareJAgentDeskBrowserWebContents(guest);
    registerAttachedJAgentDeskBrowser({
      browserId: "browser-cleanup",
      serverId: "local-host",
      workspaceId: "workspace-cleanup",
      webContentsId: guest.id,
      sender: renderer,
      profileSession,
      findWebContents: () => guest,
    });

    expect(guest.backgroundThrottlingCalls).toEqual([false]);
    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBe("browser-cleanup");

    guest.destroy();

    expect(getJAgentDeskBrowserIdForWebContents(guest)).toBeNull();
    expect(guest.backgroundThrottlingCalls).toEqual([false]);
  });
});
