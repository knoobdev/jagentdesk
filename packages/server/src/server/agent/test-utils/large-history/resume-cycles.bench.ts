/**
 * Measures the daemon heap across repeated close → resume cycles of one long agent on an isolated
 * in-process daemon, the way the hourly idle runtime collection and the next timeline read do it.
 * Provider histories are synthetic (see the fixtures beside this file).
 *
 *   node --expose-gc --import tsx \
 *     packages/server/src/server/agent/test-utils/large-history/resume-cycles.bench.ts \
 *     <claude|codex|opencode|opencode-http|fake> [cycles] [clients]
 *
 * BENCH_RESUME=subagents (default) resumes through `agent.provider_subagents.list.request`, the
 * request that resumed collected agents in the field; BENCH_RESUME=timeline through the read.
 *
 * Prints heapUsed after a forced GC per cycle, then the growth per cycle over the last half.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import v8 from "node:v8";
import pino from "pino";
import { ClaudeAgentClient } from "../../providers/claude/agent.js";
import { CodexAppServerAgentClient } from "../../providers/codex-app-server-agent.js";
import {
  createFakeCodexAppServer,
  fakeCodexThreadHistory,
} from "../../providers/codex/test-utils/fake-app-server.js";
import { OpenCodeV2AgentClient } from "../../providers/opencode/v2/agent.js";
import { V2Harness } from "../../providers/opencode/test-utils/v2-harness.js";
import { startV2HttpServer } from "../../providers/opencode/test-utils/v2-http-server.js";
import { V2Runtime } from "../../providers/opencode/v2/runtime.js";
import { generateOpenCodeLargeHistory } from "./opencode-fixture.js";
import type { AgentClient, AgentProvider } from "../../agent-sdk-types.js";
import { createTestJAgentDeskDaemon } from "../../../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../../../test-utils/daemon-client.js";
import { createTestAgentClient } from "../../../test-utils/fake-agent-client.js";
import { generateClaudeLargeHistory } from "./claude-fixture.js";
import { LONG_AGENT_HISTORY, type LargeHistorySize } from "./synthetic-text.js";

const SIZE: LargeHistorySize = {
  ...LONG_AGENT_HISTORY,
  turns: Number(process.env.BENCH_TURNS ?? 60),
};

interface PreparedProvider {
  provider: AgentProvider;
  cwd: string;
  sessionId: string;
  nativeHandle?: string;
  model: string;
  client: AgentClient;
  /** Runs while the agent is open, e.g. dropping the provider's event stream. */
  whileOpen?: () => Promise<void>;
  dispose?: () => Promise<void>;
}

async function prepareClaude(root: string): Promise<PreparedProvider> {
  const history = generateClaudeLargeHistory({ root, size: SIZE });
  process.env.CLAUDE_CONFIG_DIR = history.configDir;
  return {
    provider: "claude",
    model: "claude-opus-4-5-20251101",
    cwd: history.cwd,
    sessionId: history.sessionId,
    client: new ClaudeAgentClient({
      logger: pino({ level: "silent" }),
      queryFactory: () => {
        throw new Error("Resuming history must not query Claude");
      },
      resolveBinary: async () => process.execPath,
      resolveVersion: async () => "2.1.220",
    }),
  };
}

async function prepareOpenCode(root: string): Promise<PreparedProvider> {
  return prepareOpenCodeWith(root, "harness");
}

/** The real `@opencode/client` and shared-server connection against an HTTP server. */
async function prepareOpenCodeHttp(root: string): Promise<PreparedProvider> {
  return prepareOpenCodeWith(root, "http");
}

async function prepareOpenCodeWith(
  root: string,
  transport: "harness" | "http",
): Promise<PreparedProvider> {
  const cwd = path.join(root, "repo");
  mkdirSync(cwd, { recursive: true });
  const history = generateOpenCodeLargeHistory({ size: SIZE, cwd });
  const harness = new V2Harness();
  harness.info.location.directory = cwd;
  harness.history.push(...history.messages);
  const api = harness.api as unknown as Record<string, Record<string, unknown>>;
  for (const [group, operations] of Object.entries(api)) {
    for (const [name, operation] of Object.entries(operations)) {
      if (typeof operation === "function" && operation.name === "unexpected") {
        operations[name] = async () => {
          throw new Error(`OpenCode harness does not serve ${group}.${name}`);
        };
      }
    }
  }
  harness.api.session.switchModel = async ({ model }) => {
    harness.info.model = model;
  };
  harness.api.session.switchAgent = async ({ agent }) => {
    harness.info.agent = agent;
  };
  harness.api.message.list = async (input) => {
    const ordered = input.order === "desc" ? harness.history.toReversed() : [...harness.history];
    const start = input.cursor ? Number(input.cursor) : 0;
    const limit = input.limit ?? 100;
    const data = ordered.slice(start, start + limit);
    const next = start + limit < ordered.length ? String(start + limit) : undefined;
    return { data, cursor: next ? { next } : {} };
  };
  const logger = pino({ level: "silent" });
  if (transport === "harness") {
    return {
      provider: "opencode",
      model: "anthropic/claude-sonnet-4-5",
      cwd,
      sessionId: harness.info.id,
      nativeHandle: harness.info.id,
      client: new OpenCodeV2AgentClient({ logger, runtime: harness.runtime }),
    };
  }
  const server = await startV2HttpServer(harness);
  const runtime = new V2Runtime({
    logger,
    selection: { kind: "explicit", server: { url: server.url } },
  });
  return {
    provider: "opencode",
    model: "anthropic/claude-sonnet-4-5",
    cwd,
    sessionId: harness.info.id,
    nativeHandle: harness.info.id,
    client: new OpenCodeV2AgentClient({ logger, runtime }),
    // The field daemon logged "OpenCode event stream interrupted" about every 17 minutes.
    whileOpen: process.env.BENCH_DROP_STREAMS
      ? async () => {
          server.dropEventStreams();
          const deadline = Date.now() + 10_000;
          while (server.eventStreams() === 0) {
            if (Date.now() > deadline) throw new Error("The event stream did not reconnect");
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
        }
      : undefined,
    dispose: async () => {
      if (server.unserved.length)
        console.log(JSON.stringify({ unserved: [...new Set(server.unserved)] }));
      await server.close();
    },
  };
}

/** The real Codex session over the repo's in-process fake app-server, one per session. */
async function prepareCodex(root: string): Promise<PreparedProvider> {
  const cwd = path.join(root, "repo");
  mkdirSync(cwd, { recursive: true });
  const output = "x".repeat(SIZE.toolOutputChars);
  const turns = Array.from({ length: SIZE.turns }, (_turn, turn) => ({
    id: `turn-${turn}`,
    items: [
      { type: "userMessage", id: `user-${turn}`, content: [{ type: "text", text: `ask ${turn}` }] },
      ...Array.from({ length: SIZE.toolsPerTurn }, (_tool, tool) => ({
        type: "commandExecution",
        id: `command-${turn}-${tool}`,
        command: `cat file-${tool}`,
        cwd,
        status: "completed",
        aggregatedOutput: `${turn}-${tool} ${output}`,
        exitCode: 0,
      })),
      { type: "agentMessage", id: `agent-${turn}`, text: `answer ${turn} ${output.slice(0, 900)}` },
    ],
  }));
  const history = fakeCodexThreadHistory({ "saved-thread": { turns } });
  const client = new CodexAppServerAgentClient(pino({ level: "silent" }), undefined, {
    appServerProcess: {
      resolvePrefix: async () => ({ command: "codex", args: [] }),
      spawn: () => createFakeCodexAppServer(history).child,
    },
  });
  const internals = client as unknown as {
    goalsEnabledPromise: Promise<boolean> | null;
    autoReviewEnabledPromise: Promise<boolean> | null;
  };
  internals.goalsEnabledPromise = Promise.resolve(false);
  internals.autoReviewEnabledPromise = Promise.resolve(false);
  return {
    provider: "codex",
    model: "gpt-5.4",
    cwd,
    sessionId: "saved-thread",
    nativeHandle: "saved-thread",
    client,
  };
}

async function prepareFake(root: string): Promise<PreparedProvider> {
  const cwd = path.join(root, "repo");
  mkdirSync(cwd, { recursive: true });
  return {
    provider: "codex",
    model: "gpt-5.1-codex",
    cwd,
    sessionId: "fake-session",
    client: createTestAgentClient("codex", {
      historyEvents: Array.from({ length: SIZE.turns }, (_turn, turn) => [
        {
          type: "timeline" as const,
          provider: "codex",
          item: { type: "user_message" as const, text: `ask ${turn}` },
        },
        {
          type: "timeline" as const,
          provider: "codex",
          item: { type: "assistant_message" as const, text: `answer ${turn}` },
        },
      ]).flat(),
    }),
  };
}

const PREPARE: Record<string, (root: string) => Promise<PreparedProvider>> = {
  claude: prepareClaude,
  opencode: prepareOpenCode,
  "opencode-http": prepareOpenCodeHttp,
  codex: prepareCodex,
  fake: prepareFake,
};

/** Usage sources and every real provider off; only the bench provider stays enabled. */
function isolatedConfig(provider: string) {
  const usageSources = [
    "claude",
    "codex",
    "copilot",
    "cursor",
    "grok",
    "kimi",
    "minimax",
    "opencode-go",
    "openrouter-host",
    "zai",
  ];
  const providers = ["claude", "codex", "copilot", "opencode", "pi", "omp"];
  return {
    version: 1,
    daemon: { relay: { enabled: false } },
    builtinPlugins: Object.fromEntries(
      usageSources.map((source) => [`${source}-usage-source`, { enabled: false }]),
    ),
    usage: { enabled: false },
    features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
    agents: {
      providers: Object.fromEntries(
        providers.map((name) => [name, { enabled: name === provider }]),
      ),
    },
  };
}

function heapMiB(): number {
  global.gc?.();
  global.gc?.();
  return Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 10) / 10;
}

const AGENT_ID = "00000000-0000-4000-8000-00000000a9e7";
const TAIL = { direction: "tail", limit: 50, wholeTurns: true, timeout: 600_000 } as const;

interface Sample {
  cycle: number;
  heapMiB: number;
  resumeMs: number;
  readMs: number;
}

type BenchDaemon = Awaited<ReturnType<typeof createTestJAgentDeskDaemon>>;

async function seedAgent(daemon: BenchDaemon, prepared: PreparedProvider): Promise<void> {
  const now = new Date().toISOString();
  await daemon.daemon.agentStorage.upsert({
    id: AGENT_ID,
    provider: prepared.provider,
    cwd: prepared.cwd,
    createdAt: now,
    updatedAt: now,
    title: "Long agent",
    labels: {},
    metadata: {},
    lastStatus: "closed",
    config: { model: prepared.model },
    persistence: {
      provider: prepared.provider,
      sessionId: prepared.sessionId,
      ...(prepared.nativeHandle ? { nativeHandle: prepared.nativeHandle } : {}),
    },
  });
}

async function connectClients(daemon: BenchDaemon, count: number): Promise<DaemonClient[]> {
  const clients: DaemonClient[] = [];
  for (let index = 0; index < count; index += 1) {
    const client = new DaemonClient({
      url: `ws://127.0.0.1:${daemon.port}/ws`,
      appVersion: "0.12.12",
    });
    clients.push(client);
    await client.connect();
    await client.fetchAgents({ subscribe: { subscriptionId: `bench-${index}` } });
  }
  return clients;
}

/** Closes the agent's runtime as idle collection does, then reopens it as the apps do. */
async function runCycle(params: {
  cycle: number;
  daemon: BenchDaemon;
  clients: DaemonClient[];
  prepared: PreparedProvider;
}): Promise<Sample> {
  const { cycle, daemon, clients, prepared } = params;
  const [reader, ...others] = clients;
  const manager = daemon.daemon.agentManager;
  if (manager.getAgent(AGENT_ID)) await manager.closeAgent(AGENT_ID);
  const resumeStartedAt = performance.now();
  // The connected apps' provider-subagent poll is what resumed collected agents in the field.
  if ((process.env.BENCH_RESUME ?? "subagents") === "subagents") {
    const listed = await reader.listProviderSubagents(AGENT_ID, { timeout: 600_000 });
    if (listed.error) throw new Error(`Cycle ${cycle} resume failed: ${listed.error}`);
  }
  const tail = await reader.fetchAgentTimeline(AGENT_ID, TAIL);
  const resumeMs = performance.now() - resumeStartedAt;
  if (!manager.getAgent(AGENT_ID)) throw new Error(`Cycle ${cycle} did not resume the agent`);
  if (tail.entries.length === 0) throw new Error(`Cycle ${cycle} read no history`);
  // Every other client opens the chat too, as the connected apps do.
  const readStartedAt = performance.now();
  for (const client of others) await client.fetchAgentTimeline(AGENT_ID, TAIL);
  const readMs = (performance.now() - readStartedAt) / Math.max(1, others.length);
  await prepared.whileOpen?.();
  return { cycle, heapMiB: heapMiB(), resumeMs: Math.round(resumeMs), readMs: Math.round(readMs) };
}

/** Growth per cycle over the second half, after caches and compiled code have settled. */
function summarize(provider: string, samples: Sample[]) {
  const half = samples.slice(Math.floor(samples.length / 2));
  const first = half[0];
  const last = half.at(-1);
  if (!first || !last || last.cycle <= first.cycle) return null;
  const perCycle = (last.heapMiB - first.heapMiB) / (last.cycle - first.cycle);
  const resume = samples.map((sample) => sample.resumeMs).sort((a, b) => a - b);
  return {
    provider,
    growthMiBPerCycle: Math.round(perCycle * 100) / 100,
    firstHeapMiB: samples[0]?.heapMiB,
    lastHeapMiB: last.heapMiB,
    resumeMsMedian: resume[Math.floor(resume.length / 2)],
  };
}

async function main(): Promise<void> {
  const providerName = process.argv[2] ?? "claude";
  const cycles = Number(process.argv[3] ?? 20);
  const clientCount = Number(process.argv[4] ?? 3);
  const snapshotDir = process.env.BENCH_SNAPSHOT_DIR;
  const prepare = PREPARE[providerName];
  if (!prepare) throw new Error(`Unknown provider ${providerName}`);
  if (!global.gc) throw new Error("Run with node --expose-gc");
  const root = await mkdtemp(path.join(os.tmpdir(), "jad-resume-cycles-"));
  const prepared = await prepare(root);
  const homeRoot = path.join(root, "home");
  mkdirSync(path.join(homeRoot, ".jagentdesk"), { recursive: true });
  writeFileSync(
    path.join(homeRoot, ".jagentdesk", "config.json"),
    JSON.stringify(isolatedConfig(prepared.provider)),
  );
  const daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: homeRoot,
    cleanup: false,
    mcpEnabled: false,
    logger: pino({ level: process.env.BENCH_LOG ?? "warn" }),
    agentClients: { [prepared.provider]: prepared.client },
  });
  let clients: DaemonClient[] = [];
  try {
    await seedAgent(daemon, prepared);
    clients = await connectClients(daemon, Math.max(1, clientCount));
    const samples: Sample[] = [];
    const base = heapMiB();
    console.log(JSON.stringify({ provider: providerName, cycles, clientCount, baseHeapMiB: base }));
    for (let cycle = 0; cycle <= cycles; cycle += 1) {
      const sample = await runCycle({ cycle, daemon, clients, prepared });
      samples.push(sample);
      console.log(JSON.stringify(sample));
      if (snapshotDir && (cycle === 2 || cycle === cycles)) {
        mkdirSync(snapshotDir, { recursive: true });
        v8.writeHeapSnapshot(path.join(snapshotDir, `${providerName}-cycle-${cycle}.heapsnapshot`));
      }
    }
    const summary = summarize(providerName, samples);
    if (summary) console.log(JSON.stringify(summary));
  } finally {
    for (const client of clients) await client.close().catch(() => undefined);
    await daemon.close();
    await prepared.dispose?.();
    await rm(root, { recursive: true, force: true });
  }
}

await main();
