import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { AgentClient, FetchCatalogOptions } from "./agent/agent-sdk-types.js";
import {
  createDaemonTestContext,
  type DaemonTestContext,
} from "./test-utils/daemon-test-context.js";
import { createTestAgentClient } from "./test-utils/fake-agent-client.js";

// B15 (spec 47): the first send in a dock chat. Times each step the app takes against an isolated
// daemon with the fake provider, so the report can say where the wait goes: creating the dock
// workspace, `agent.create` (which today includes the provider starting its session and the
// provider catalogue for the new folder), and the first turn reaching the provider.

const PROVIDER_START_MS = 1_500;
const CATALOG_MS = 1_200;

interface Timings {
  /** Catalogue loads for the new folder, the snapshot's own warm-up included. */
  catalogLoads: number;
  workspaceMs: number;
  agentListedMs: number;
  createAnsweredMs: number;
  turnStartedMs: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The fake provider, with a slow session start and a slow model/mode catalogue. */
function slowProvider(input: {
  startMs: number;
  catalogMs: number;
  onStartTurn: () => void;
  onCatalog: () => void;
}): AgentClient {
  const inner = createTestAgentClient("codex", {
    beforeCreateSession: () => sleep(input.startMs),
    onStartTurn: input.onStartTurn,
  });
  return Object.assign(Object.create(Object.getPrototypeOf(inner)), inner, {
    fetchCatalog: async (options: FetchCatalogOptions) => {
      input.onCatalog();
      await sleep(input.catalogMs);
      return inner.fetchCatalog(options);
    },
  }) as AgentClient;
}

describe("first send timing (B15)", () => {
  let ctx: DaemonTestContext | null = null;
  const dirs: string[] = [];

  afterEach(async () => {
    await ctx?.cleanup();
    ctx = null;
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function measure(input: {
    startMs: number;
    catalogMs: number;
    model?: string;
  }): Promise<Timings> {
    let turnStartedAt = 0;
    let catalogLoads = 0;
    ctx = await createDaemonTestContext({
      agentClients: {
        codex: slowProvider({
          ...input,
          onCatalog: () => {
            catalogLoads += 1;
          },
          onStartTurn: () => {
            turnStartedAt = performance.now();
          },
        }),
      },
    });
    const cwd = mkdtempSync(path.join(tmpdir(), "rxdevchat-first-send-"));
    dirs.push(cwd);
    let agentListedAt = 0;
    const stop = ctx.client.on("agent_update", (message) => {
      if (agentListedAt === 0 && message.payload.kind === "upsert")
        agentListedAt = performance.now();
    });

    const start = performance.now();
    const created = await ctx.client.createWorkspace({
      source: { kind: "directory", path: cwd },
      title: "Pixel agent",
    });
    const workspaceAt = performance.now();
    const workspaceId = created.workspace?.id;
    if (!workspaceId) throw new Error(created.error ?? "no workspace");
    await ctx.client.createAgent({
      provider: "codex",
      cwd,
      workspaceId,
      title: "Pixel agent",
      ...(input.model ? { model: input.model } : {}),
      initialPrompt: "hello",
      clientMessageId: "msg-first-send",
    });
    const createAnsweredAt = performance.now();
    stop();
    return {
      catalogLoads,
      workspaceMs: Math.round(workspaceAt - start),
      agentListedMs: Math.round(agentListedAt - workspaceAt),
      createAnsweredMs: Math.round(createAnsweredAt - workspaceAt),
      turnStartedMs: Math.round(turnStartedAt - workspaceAt),
    };
  }

  test("agent.create waits for the provider's start, and loads the folder's catalogue once", async () => {
    const fast = await measure({ startMs: 0, catalogMs: 0, model: "gpt-5.4" });
    // Daemon overhead alone; logged for the report, not asserted (it moves with machine load).
    console.log("[B15] fake provider, no delays", fast);
    expect(fast.catalogLoads).toBe(1);
    await ctx?.cleanup();
    ctx = null;

    // What the app sends: the composer's model.
    const chosen = await measure({
      startMs: PROVIDER_START_MS,
      catalogMs: CATALOG_MS,
      model: "gpt-5.4",
    });
    console.log(`[B15] start ${PROVIDER_START_MS} ms, catalogue ${CATALOG_MS} ms, model`, chosen);
    // The answer and the agent's first listing wait for the provider's session start, and the
    // first turn starts before the answer: clients get an agent that already runs its turn.
    expect(chosen.agentListedMs).toBeGreaterThanOrEqual(PROVIDER_START_MS);
    expect(chosen.turnStartedMs).toBeLessThanOrEqual(chosen.createAnsweredMs);
    expect(chosen.catalogLoads).toBe(1);
    await ctx?.cleanup();
    ctx = null;

    // No model: the provider's default comes from the catalogue the create already loaded.
    const unset = await measure({ startMs: PROVIDER_START_MS, catalogMs: CATALOG_MS });
    console.log(`[B15] start ${PROVIDER_START_MS} ms, catalogue ${CATALOG_MS} ms, no model`, unset);
    expect(unset.catalogLoads).toBe(1);
  }, 60_000);
});
