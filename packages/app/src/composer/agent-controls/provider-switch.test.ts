import type { ProviderSnapshotEntry } from "@jagentdesk/protocol/agent-types";
import { describe, expect, it, vi } from "vitest";
import {
  getProviderModelRows,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import {
  applyLiveAgentModelPick,
  buildLiveAgentModelSelectorProviders,
  resolveLiveAgentSwitchFrom,
  type LiveAgentModelPickClient,
} from "./provider-switch";

// Guard for mid-session provider switching (spec 40 §3 and §6, ADR-0057). It was lost once when an
// upstream picker change was ported; these cases fail if a picker port drops it again.

const entries: ProviderSnapshotEntry[] = [
  {
    provider: "claude",
    label: "Claude",
    status: "ready",
    enabled: true,
    models: [
      { provider: "claude", id: "sonnet", label: "Sonnet" },
      { provider: "claude", id: "opus", label: "Opus" },
    ],
  },
  {
    provider: "codex",
    label: "Codex",
    status: "ready",
    enabled: true,
    models: [{ provider: "codex", id: "gpt-5.5", label: "GPT-5.5" }],
  },
  {
    provider: "opencode",
    label: "OpenCode",
    status: "ready",
    enabled: false,
    models: [{ provider: "opencode", id: "big", label: "Big" }],
  },
];

function modelKeysOf(provider: ProviderSelectorProvider): [string, string[]] {
  return [
    provider.id,
    getProviderModelRows(provider).map((row) => `${row.provider}/${row.modelId}`),
  ];
}

function recordingClient() {
  const client: LiveAgentModelPickClient = {
    setAgentModel: vi.fn(async () => {}),
    switchAgentProvider: vi.fn(async () => {}),
  };
  return client;
}

describe("live agent model menu", () => {
  it("lists every enabled provider, each with its own models, when the host can switch", () => {
    const providers = buildLiveAgentModelSelectorProviders({
      canSwitchProvider: true,
      agentProvider: "claude",
      snapshotEntries: entries,
      agentSnapshotEntry: entries[0],
    });

    expect(providers?.map((provider) => provider.id)).toEqual(["claude", "codex"]);
    const rows = Object.fromEntries((providers ?? []).map(modelKeysOf));
    expect(rows).toEqual({
      claude: ["claude/sonnet", "claude/opus"],
      codex: ["codex/gpt-5.5"],
    });
  });

  it("lists only the agent's provider on a host without cross-provider continuity", () => {
    const providers = buildLiveAgentModelSelectorProviders({
      canSwitchProvider: false,
      agentProvider: "claude",
      snapshotEntries: entries,
      agentSnapshotEntry: entries[0],
    });
    expect(providers?.map((provider) => provider.id)).toEqual(["claude"]);
    expect(resolveLiveAgentSwitchFrom(false, "claude")).toBeNull();
  });

  it("switches from the agent's provider when the host can switch", () => {
    expect(resolveLiveAgentSwitchFrom(true, "claude")).toBe("claude");
  });
});

describe("live agent model pick", () => {
  it("sends switch_agent_provider for a model of another provider, keeping the agent", async () => {
    const client = recordingClient();
    const kind = await applyLiveAgentModelPick({
      client,
      agentId: "agent-1",
      agentProvider: "claude",
      provider: "codex",
      modelId: "gpt-5.5",
    });
    expect(kind).toBe("provider");
    expect(client.switchAgentProvider).toHaveBeenCalledWith("agent-1", "codex", "gpt-5.5");
    expect(client.setAgentModel).not.toHaveBeenCalled();
  });

  it("keeps a model of the agent's own provider a plain model change", async () => {
    const client = recordingClient();
    const kind = await applyLiveAgentModelPick({
      client,
      agentId: "agent-1",
      agentProvider: "claude",
      provider: "claude",
      modelId: "opus",
    });
    expect(kind).toBe("model");
    expect(client.setAgentModel).toHaveBeenCalledWith("agent-1", "opus");
    expect(client.switchAgentProvider).not.toHaveBeenCalled();
  });
});
