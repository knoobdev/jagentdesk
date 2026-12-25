import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { buildCreateAgentPreferences, buildSeededHost } from "./daemon-registry";
import { startIsolatedHostDaemon, type IsolatedHostDaemon } from "./isolated-host-daemon";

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

export interface IsolatedMockHome {
  /** `JAGENTDESK_HOME` for the daemon; seed more files into it before starting. */
  home: string;
  /** Holds XDG_STATE_HOME and OPENCODE_CONFIG_DIR, so no provider CLI writes to the user's. */
  state: string;
  cleanup(): Promise<void>;
}

/**
 * A daemon home that keeps the daemon away from the user's accounts: every real provider and
 * usage source off (only the mock provider runs), relay and speech off.
 */
export async function createIsolatedMockHome(prefix: string): Promise<IsolatedMockHome> {
  const home = await mkdtemp(path.join(tmpdir(), `jagentdesk-e2e-${prefix}-`));
  const state = await mkdtemp(path.join(tmpdir(), `jagentdesk-e2e-${prefix}-state-`));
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
  return {
    home,
    state,
    async cleanup() {
      await rm(home, { recursive: true, force: true });
      await rm(state, { recursive: true, force: true });
    },
  };
}

export async function startIsolatedMockDaemon(
  serverId: string,
  home: IsolatedMockHome,
): Promise<IsolatedHostDaemon> {
  return startIsolatedHostDaemon(serverId, {
    jagentdeskHome: home.home,
    environment: {
      NODE_ENV: "development",
      XDG_STATE_HOME: path.join(home.state, "xdg-state"),
      OPENCODE_CONFIG_DIR: path.join(home.state, "opencode"),
      JAGENTDESK_TAILSCALE_ENABLED: "0",
      JAGENTDESK_RELAY_ENABLED: "0",
    },
  });
}

/**
 * Points the app at the isolated daemon only: the developer daemon on 6767 is blocked, and the
 * host registry holds just this host.
 */
export async function useOnlyIsolatedHost(
  page: Page,
  input: { serverId: string; port: number; appSettings?: Record<string, unknown> },
): Promise<void> {
  const host = buildSeededHost({
    serverId: input.serverId,
    endpoint: `127.0.0.1:${input.port}`,
    nowIso: new Date().toISOString(),
  });
  await page.route(/:6767\b/, (route) => route.abort());
  await page.routeWebSocket(/:6767\b/, async (socket) => {
    await socket.close({ code: 1008, reason: "Blocked developer daemon during e2e." });
  });
  await page.addInitScript(
    ({ seededHost, preferences, appSettings }) => {
      localStorage.setItem("@jagentdesk:e2e", "1");
      localStorage.setItem("@jagentdesk:daemon-registry", JSON.stringify([seededHost]));
      localStorage.setItem("@jagentdesk:create-agent-preferences", JSON.stringify(preferences));
      if (appSettings) {
        localStorage.setItem("@jagentdesk:app-settings", JSON.stringify(appSettings));
      }
    },
    {
      seededHost: host,
      preferences: buildCreateAgentPreferences(input.serverId),
      appSettings: input.appSettings ?? null,
    },
  );
}
