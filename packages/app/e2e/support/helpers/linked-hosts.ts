import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { connectDaemonClient } from "./daemon-client-loader";
import { buildCreateAgentPreferences, buildSeededHost } from "./daemon-registry";
import { startIsolatedHostDaemon, type IsolatedHostDaemon } from "./isolated-host-daemon";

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
  "grok",
];

export interface LinkedHostDaemon extends IsolatedHostDaemon {
  label: string;
}

/** A daemon that reaches no account of the machine running the test: only the mock provider is on. */
export async function startQuietHost(serverId: string, label: string): Promise<LinkedHostDaemon> {
  const root = await mkdtemp(path.join(tmpdir(), "jagentdesk-e2e-linked-host-"));
  await writeFile(
    path.join(root, "config.json"),
    JSON.stringify({
      version: 1,
      builtinPlugins: Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
      agents: {
        providers: Object.fromEntries(REAL_PROVIDERS.map((id) => [id, { enabled: false }])),
      },
    }),
  );
  const daemon = await startIsolatedHostDaemon(serverId, {
    jagentdeskHome: root,
    preserveHome: true,
    environment: {
      NODE_ENV: "development",
      JAGENTDESK_TAILSCALE_ENABLED: "0",
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      OPENCODE_CONFIG_DIR: path.join(root, "opencode-config"),
    },
  });
  return {
    ...daemon,
    label,
    close: async () => {
      await daemon.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export function connectHostClient(host: LinkedHostDaemon): Promise<DaemonClient> {
  return connectDaemonClient<DaemonClient>({ clientIdPrefix: "linked-hosts", port: host.port });
}

/** Seeds the app with direct connections to exactly these hosts, on the first navigation only. */
export async function seedAppHosts(page: Page, hosts: LinkedHostDaemon[]): Promise<void> {
  // Never reach the developer's own daemon.
  await page.route(/:(6767)\b/, (route) => route.abort());
  await page.routeWebSocket(/:(6767)\b/, async (ws) => {
    await ws.close({ code: 1008, reason: "Blocked connection to localhost:6767 during e2e." });
  });
  const nowIso = new Date().toISOString();
  await page.addInitScript(
    ({ registry, preferences }) => {
      if (localStorage.getItem("@jagentdesk:e2e")) return;
      localStorage.setItem("@jagentdesk:e2e", "1");
      localStorage.setItem("@jagentdesk:daemon-registry", JSON.stringify(registry));
      localStorage.setItem("@jagentdesk:create-agent-preferences", JSON.stringify(preferences));
    },
    {
      registry: hosts.map((host) =>
        buildSeededHost({
          serverId: host.serverId,
          label: host.label,
          endpoint: `127.0.0.1:${host.port}`,
          nowIso,
        }),
      ),
      preferences: buildCreateAgentPreferences(hosts[0]!.serverId),
    },
  );
}
