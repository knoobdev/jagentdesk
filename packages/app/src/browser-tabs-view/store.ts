import { useEffect } from "react";
import { create } from "zustand";
import type { BrowserAgentTab } from "@jagentdesk/protocol/browser-automation/agent-tabs";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { useBrowserStore } from "@/desktop/browser/store";

// Spec 04 §27f (ADR-0071): the browser tabs agents opened in desktop apps, as the daemon lists
// them, for clients that hold no webview (phones, the browser web app).

const EMPTY: readonly BrowserAgentTab[] = [];

interface RemoteBrowserTabsState {
  /** Keyed by `${serverId}:${agentId}`. */
  tabsByAgent: Record<string, readonly BrowserAgentTab[]>;
  setAgentTabs: (serverId: string, agentId: string, tabs: readonly BrowserAgentTab[]) => void;
}

export const useRemoteBrowserTabsStore = create<RemoteBrowserTabsState>()((set) => ({
  tabsByAgent: {},
  setAgentTabs: (serverId, agentId, tabs) =>
    set((state) => ({
      tabsByAgent: { ...state.tabsByAgent, [agentKey(serverId, agentId)]: tabs },
    })),
}));

function agentKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

export function useAgentRemoteBrowserTabs(
  serverId: string,
  agentId: string,
): readonly BrowserAgentTab[] {
  return useRemoteBrowserTabsStore(
    (state) => state.tabsByAgent[agentKey(serverId, agentId)] ?? EMPTY,
  );
}

/** The tab with this id on this host, from whichever agent's list holds it. */
export function useRemoteBrowserTab(serverId: string, browserId: string): BrowserAgentTab | null {
  return useRemoteBrowserTabsStore((state) => findTab(state, serverId, browserId));
}

export function findRemoteBrowserTab(serverId: string, browserId: string): BrowserAgentTab | null {
  return findTab(useRemoteBrowserTabsStore.getState(), serverId, browserId);
}

function findTab(
  state: RemoteBrowserTabsState,
  serverId: string,
  browserId: string,
): BrowserAgentTab | null {
  const prefix = `${serverId}:`;
  for (const [key, tabs] of Object.entries(state.tabsByAgent)) {
    if (!key.startsWith(prefix)) continue;
    const tab = tabs.find((entry) => entry.browserId === browserId);
    if (tab) return tab;
  }
  return null;
}

/** Re-lists one agent's tabs and names their workspace tabs from the result. */
export async function refreshAgentRemoteBrowserTabs(input: {
  client: DaemonClient;
  serverId: string;
  agentId: string;
}): Promise<readonly BrowserAgentTab[]> {
  const payload = await input.client.listAgentBrowserTabs(input.agentId);
  useRemoteBrowserTabsStore.getState().setAgentTabs(input.serverId, input.agentId, payload.tabs);
  const browsers = useBrowserStore.getState();
  for (const tab of payload.tabs) {
    // The live view's tab label comes from the browser store, as on desktop.
    browsers.ensureBrowser({ browserId: tab.browserId, url: tab.url, title: tab.title });
    browsers.updateBrowser(tab.browserId, { url: tab.url, title: tab.title });
  }
  return payload.tabs;
}

/**
 * Loads an agent's tab list and follows `browser.tabs.changed` while the agent's chat is on screen.
 * A reconnect reloads it: tabs opened or closed meanwhile arrive with it.
 */
export function useAgentRemoteBrowserTabsSync(input: {
  client: DaemonClient | null;
  serverId: string;
  agentId: string;
  enabled: boolean;
}): void {
  const { client, serverId, agentId, enabled } = input;
  useEffect(() => {
    if (!enabled || !client) return;
    let cancelled = false;
    const load = () => {
      void refreshAgentRemoteBrowserTabs({ client, serverId, agentId }).catch((error) => {
        if (!cancelled)
          console.warn("[BrowserTabs] Failed to list the agent's browser tabs", error);
      });
    };
    const subscription = client.observeEvents(["browser.tabs.changed"]);
    const stop = subscription.subscribe({
      snapshot: () => {},
      update: (message) => {
        if (message.type !== "browser.tabs.changed") return;
        if (message.payload.agentIds.includes(agentId)) load();
      },
    });
    load();
    return () => {
      cancelled = true;
      stop();
      void subscription.release().catch(() => undefined);
    };
  }, [agentId, client, enabled, serverId]);
}
