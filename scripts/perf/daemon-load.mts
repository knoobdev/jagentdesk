// Daemon load bench for spec 47 B12/B14: an isolated in-process daemon holding long agents.
//
//   TSX_TSCONFIG_PATH=packages/server/tsconfig.server.json \
//     node --expose-gc --import tsx scripts/perf/daemon-load.mts
//     [--agents 3] [--rows 20000] [--poll-rounds 5] [--idle-seconds 65] [--json /abs/out.json]
//
// Seeds N agents of R projected timeline rows each (user prompts, streamed reasoning and replies,
// shell/read/edit/search/write tool calls with realistic output sizes, all neutral fixture text)
// through the daemon's own timeline store, then times the RPCs an app sends when it opens a long
// agent, the longest event-loop block each one causes, how long a cheap request sent at the same
// time waits, and the heap after GC. The daemon runs on a free port in temp dirs with the fake
// providers only: no provider CLI, account or usage source is touched. See docs/perf/README.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance, PerformanceObserver } from "node:perf_hooks";
import { parseArgs } from "node:util";
import pino from "pino";
import type { AgentTimelineItem } from "../../packages/server/src/server/agent/agent-sdk-types.js";
import type { AgentTimelineStore } from "../../packages/server/src/server/agent/agent-timeline-store.js";
import { DaemonClient } from "../../packages/server/src/server/test-utils/daemon-client.js";
import { createTestJAgentDeskDaemon } from "../../packages/server/src/server/test-utils/jagentdesk-daemon.js";

const { values: args } = parseArgs({
  options: {
    agents: { type: "string", default: "3" },
    rows: { type: "string", default: "20000" },
    json: { type: "string" },
    "poll-rounds": { type: "string", default: "5" },
    "idle-seconds": { type: "string", default: "65" },
  },
});
const AGENTS = Number(args.agents);
const ROWS = Number(args.rows);
const POLL_ROUNDS = Number(args["poll-rounds"]);
/** Past the ledger cache's idle time (60 s): what the daemon holds once nobody reads a ledger. */
const IDLE_SECONDS = Number(args["idle-seconds"]);

/** Deterministic PRNG, so every run seeds the same history. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS =
  "the config loader parser cache module router build script helper export value list view " +
  "test case update return result option field record entry index table query state event " +
  "handler request response error check guard branch merge commit path file line column token".split(
    " ",
  );

function text(random: () => number, chars: number): string {
  const parts: string[] = [];
  let length = 0;
  while (length < chars) {
    const word = WORDS[Math.floor(random() * WORDS.length)];
    parts.push(word);
    length += word.length + 1;
    if (random() < 0.08) {
      parts.push("\n");
      length += 1;
    }
  }
  return parts.join(" ").slice(0, chars);
}

function codeLines(random: () => number, lines: number): string {
  const out: string[] = [];
  for (let line = 0; line < lines; line += 1) {
    out.push(
      `  const ${WORDS[line % WORDS.length]}${line} = ${text(random, 20 + Math.floor(random() * 50))};`,
    );
  }
  return out.join("\n");
}

function sized(random: () => number, min: number, max: number): number {
  return Math.floor(min + random() * (max - min));
}

/** Source entries of one turn: they project to about `rowsWanted` rows. */
function* turnItems(input: {
  random: () => number;
  cwd: string;
  turn: number;
  agent: number;
}): Generator<AgentTimelineItem> {
  const { random, cwd, turn, agent } = input;
  yield {
    type: "user_message",
    text: text(random, sized(random, 80, 1500)),
    messageId: `m-${agent}-${turn}`,
  };
  for (let chunk = 0; chunk < 3; chunk += 1) yield { type: "reasoning", text: text(random, 200) };
  const tools = sized(random, 10, 22);
  for (let index = 0; index < tools; index += 1) {
    if (random() < 0.3) {
      for (let chunk = 0; chunk < 4; chunk += 1) {
        yield { type: "assistant_message", text: text(random, 60) };
      }
    }
    const callId = `call-${agent}-${turn}-${index}`;
    const file = path.join(cwd, "src", `file-${Math.floor(random() * 60)}.ts`);
    const kind = random();
    let running: AgentTimelineItem;
    let done: AgentTimelineItem;
    if (kind < 0.35) {
      const command = `npm run ${WORDS[index % WORDS.length]} -- --filter ${text(random, 30)}`;
      const failed = random() < 0.15;
      running = {
        type: "tool_call",
        callId,
        name: "shell",
        status: "running",
        error: null,
        detail: { type: "shell", command },
      };
      done = {
        type: "tool_call",
        callId,
        name: "shell",
        status: "completed",
        error: null,
        detail: {
          type: "shell",
          command,
          output: text(random, sized(random, 500, 8000)),
          exitCode: failed ? 1 : 0,
        },
      };
    } else if (kind < 0.6) {
      running = {
        type: "tool_call",
        callId,
        name: "read",
        status: "running",
        error: null,
        detail: { type: "read", filePath: file },
      };
      done = {
        type: "tool_call",
        callId,
        name: "read",
        status: "completed",
        error: null,
        detail: {
          type: "read",
          filePath: file,
          content: codeLines(random, sized(random, 40, 300)),
        },
      };
    } else if (kind < 0.8) {
      const diff = `--- a/${file}\n+++ b/${file}\n@@ -1,4 +1,4 @@\n${codeLines(random, sized(random, 10, 60))}`;
      running = {
        type: "tool_call",
        callId,
        name: "edit",
        status: "running",
        error: null,
        detail: { type: "edit", filePath: file },
      };
      done = {
        type: "tool_call",
        callId,
        name: "edit",
        status: "completed",
        error: null,
        detail: { type: "edit", filePath: file, unifiedDiff: diff },
      };
    } else if (kind < 0.93) {
      const query = text(random, 20);
      running = {
        type: "tool_call",
        callId,
        name: "grep",
        status: "running",
        error: null,
        detail: { type: "search", query, toolName: "grep" },
      };
      done = {
        type: "tool_call",
        callId,
        name: "grep",
        status: "completed",
        error: null,
        detail: {
          type: "search",
          query,
          toolName: "grep",
          content: text(random, sized(random, 300, 4000)),
        },
      };
    } else {
      running = {
        type: "tool_call",
        callId,
        name: "write",
        status: "running",
        error: null,
        detail: { type: "write", filePath: file },
      };
      done = {
        type: "tool_call",
        callId,
        name: "write",
        status: "completed",
        error: null,
        detail: {
          type: "write",
          filePath: file,
          content: codeLines(random, sized(random, 20, 120)),
        },
      };
    }
    yield running;
    yield done;
  }
  for (let chunk = 0; chunk < 6; chunk += 1) {
    yield { type: "assistant_message", text: text(random, sized(random, 100, 500)) };
  }
}

function git(cwd: string, ...gitArgs: string[]): void {
  execFileSync("git", gitArgs, {
    cwd,
    stdio: "ignore",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Bench Fixture",
      GIT_AUTHOR_EMAIL: "fixture@bench.invalid",
      GIT_COMMITTER_NAME: "Bench Fixture",
      GIT_COMMITTER_EMAIL: "fixture@bench.invalid",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
}

/** A git repo whose src files exist and some carry uncommitted edits, so ledger diffs are real. */
function createWorkspace(root: string, index: number): string {
  const cwd = path.join(root, `fixture-${index}`);
  mkdirSync(path.join(cwd, "src"), { recursive: true });
  const random = prng(1000 + index);
  for (let file = 0; file < 60; file += 1) {
    writeFileSync(path.join(cwd, "src", `file-${file}.ts`), `${codeLines(random, 80)}\n`);
  }
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", "fixture");
  for (let file = 0; file < 60; file += 3) {
    writeFileSync(path.join(cwd, "src", `file-${file}.ts`), `${codeLines(random, 90)}\n`);
  }
  return cwd;
}

interface Measured {
  name: string;
  ms: number;
  loopMaxMs: number;
  /** Longest gap between 2 ms timer ticks while the request ran. */
  blockMs: number;
  /** Longest GC pause while the request ran. */
  gcMaxMs: number;
  probeMs: number | null;
  error?: string;
}

const loop = monitorEventLoopDelay({ resolution: 5 });
loop.enable();

/** Longest single GC pause since the last reset. */
const gcPauses = { max: 0 };
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) gcPauses.max = Math.max(gcPauses.max, entry.duration);
}).observe({ entryTypes: ["gc"] });

/** Longest gap between 2 ms timer ticks since the last reset: the longest event-loop block. */
const gaps = { last: performance.now(), max: 0 };
setInterval(() => {
  const now = performance.now();
  gaps.max = Math.max(gaps.max, now - gaps.last - 2);
  gaps.last = now;
}, 2).unref();

/**
 * Times one request, the longest event-loop block while it ran, and how long a cheap `ping` sent
 * right after it waited for its answer.
 */
async function measure(
  name: string,
  probe: DaemonClient,
  run: () => Promise<unknown>,
): Promise<Measured> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  loop.reset();
  gaps.max = 0;
  gaps.last = performance.now();
  gcPauses.max = 0;
  const started = performance.now();
  const work = run();
  const probeStarted = performance.now();
  const probed = probe.ping({ timeoutMs: 60_000 }).then(() => performance.now() - probeStarted);
  let error: string | undefined;
  try {
    await work;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const ms = performance.now() - started;
  const probeMs = await probed.catch(() => null);
  // A block is recorded by the first timer tick after it, which can come after the reply.
  await new Promise((resolve) => setTimeout(resolve, 30));
  return {
    name,
    ms,
    loopMaxMs: loop.max / 1e6,
    blockMs: gaps.max,
    gcMaxMs: gcPauses.max,
    probeMs,
    ...(error ? { error } : {}),
  };
}

function heapAfterGc(): number {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("Run with --expose-gc");
  gc();
  gc();
  return process.memoryUsage().heapUsed / 1024 / 1024;
}

async function main(): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "jad-daemon-load-"));
  const homeRoot = path.join(root, "home");
  const home = path.join(homeRoot, ".jagentdesk");
  mkdirSync(home, { recursive: true });
  // Isolation: real providers and every usage source off before the first start.
  const disabled = { enabled: false };
  writeFileSync(
    path.join(home, "config.json"),
    JSON.stringify({
      agents: {
        providers: { copilot: disabled, pi: disabled, omp: disabled },
      },
    }),
  );
  process.env.XDG_STATE_HOME = path.join(root, "xdg-state");
  process.env.OPENCODE_CONFIG_DIR = path.join(root, "opencode");
  const workspaces = path.join(root, "workspaces");
  mkdirSync(workspaces);

  const loadAtStart = os.loadavg();
  const heapAtStart = heapAfterGc();
  const daemon = await createTestJAgentDeskDaemon({
    jagentdeskHomeRoot: homeRoot,
    logger: pino({ level: "silent" }),
    providerOverrides: { copilot: disabled, pi: disabled, omp: disabled },
  });
  const connect = async () => {
    const client = new DaemonClient({
      url: `ws://127.0.0.1:${daemon.port}/ws`,
      appVersion: "0.15.0",
    });
    await client.connect();
    await client.fetchAgents({ subscribe: { subscriptionId: `load-${Math.random()}` } });
    return client;
  };
  const client = await connect();
  const probe = await connect();
  const results: Measured[] = [];
  const timings: Record<string, number> = {};
  try {
    const manager = daemon.daemon.agentManager;
    const store = (manager as unknown as { timelineStore: AgentTimelineStore }).timelineStore;
    const agents: { id: string; cwd: string }[] = [];
    const seedStarted = performance.now();
    for (let index = 0; index < AGENTS; index += 1) {
      const cwd = createWorkspace(workspaces, index);
      const agent = await client.createAgent({
        provider: "codex",
        cwd,
        title: `Fixture long ${index}`,
      });
      const random = prng(index + 1);
      let turn = 0;
      while (store.size(agent.id) < ROWS) {
        const batch = [...turnItems({ random, cwd, turn, agent: index })];
        store.transaction(agent.id, () => {
          for (const item of batch) store.append(agent.id, item);
        });
        turn += 1;
      }
      agents.push({ id: agent.id, cwd });
    }
    timings.seedMs = performance.now() - seedStarted;
    const heapSeeded = heapAfterGc();

    for (const [index, agent] of agents.entries()) {
      const label = `agent${index}`;
      // What an app sends to open an agent: the tail of its timeline and its ledger (B11's
      // daemon share). The first open folds the ledger; a reopen finds it folded.
      const open = () =>
        Promise.all([
          client.fetchAgentTimeline(agent.id, { direction: "tail", limit: 200, wholeTurns: true }),
          client.getAgentLedger(agent.id),
        ]);
      results.push(
        await measure(`${label} open: timeline tail + agent.ledger.get (1st)`, probe, open),
      );
      results.push(
        await measure(`${label} agent.ledger.get (2nd, unchanged)`, probe, () =>
          client.getAgentLedger(agent.id),
        ),
      );
      await manager.appendTimelineItem(agent.id, {
        type: "assistant_message",
        text: "One more reply.",
      });
      results.push(
        await measure(`${label} agent.ledger.get (after 1 new row)`, probe, () =>
          client.getAgentLedger(agent.id),
        ),
      );
      results.push(await measure(`${label} reopen: timeline tail + agent.ledger.get`, probe, open));
      results.push(
        await measure(`${label} agent.provider_subagents.list`, probe, () =>
          client.listProviderSubagents(agent.id),
        ),
      );
      results.push(
        await measure(`${label} list_commands_request`, probe, () => client.listCommands(agent.id)),
      );
      // B12's second case: the long agent finishes a turn (turn-end work: rollover check,
      // durable context, progress) on the fake provider.
      results.push(
        await measure(`${label} turn: send until finished`, probe, async () => {
          await client.sendAgentMessage(agent.id, "Continue with the next step.");
          const finished = await client.waitForFinish(agent.id, 60_000);
          if (finished.status !== "idle") throw new Error(`turn ended ${finished.status}`);
        }),
      );
    }
    const cwd = agents[0].cwd;
    results.push(
      await measure("file_explorer_request list", probe, () => client.listDirectory(cwd, "src")),
    );
    results.push(
      await measure("file_explorer_request file", probe, () =>
        client.readFile(cwd, "src/file-0.ts"),
      ),
    );
    results.push(
      await measure("fs.file.subscribe.request", probe, async () => {
        const subscription = await client.subscribeFile(
          { cwd, path: "src/file-1.ts" },
          () => undefined,
        );
        subscription.unsubscribe();
      }),
    );
    results.push(
      await measure("skills.catalog.list.request", probe, () => client.listNativeSkills({ cwd })),
    );
    results.push(
      await measure("usage.list_reports.request", probe, () => client.listUsageReports()),
    );
    const heapOpened = heapAfterGc();

    // Three open chats on an old app: each polls the ledger while the agents keep writing. Heap
    // is sampled without forcing GC, as the daemon's own metrics see it.
    const poll = { rounds: POLL_ROUNDS, longestBlockMs: 0, peakHeapMb: 0, totalMs: 0 };
    const sampler = setInterval(() => {
      poll.peakHeapMb = Math.max(poll.peakHeapMb, process.memoryUsage().heapUsed / 1024 / 1024);
    }, 20);
    const pollStarted = performance.now();
    for (let round = 0; round < POLL_ROUNDS; round += 1) {
      for (const agent of agents) {
        await manager.appendTimelineItem(agent.id, {
          type: "assistant_message",
          text: `Poll round ${round}.`,
        });
        gaps.max = 0;
        gaps.last = performance.now();
        await client.getAgentLedger(agent.id);
        await new Promise((resolve) => setTimeout(resolve, 10));
        poll.longestBlockMs = Math.max(poll.longestBlockMs, gaps.max);
      }
    }
    poll.totalMs = performance.now() - pollStarted;
    clearInterval(sampler);
    await new Promise((resolve) => setTimeout(resolve, IDLE_SECONDS * 1000));
    const heapIdle = heapAfterGc();

    const loadAtEnd = os.loadavg();
    const report = {
      loadAverage: { start: loadAtStart, end: loadAtEnd },
      agents: AGENTS,
      rowsPerAgent: ROWS,
      timings,
      heapMb: { start: heapAtStart, seeded: heapSeeded, afterRequests: heapOpened, idle: heapIdle },
      poll,
      results,
    };
    if (args.json) writeFileSync(args.json, JSON.stringify(report, null, 2));
    console.log(
      `load average (1/5/15 min): start ${loadAtStart.map((value) => value.toFixed(1)).join("/")}, ` +
        `end ${loadAtEnd.map((value) => value.toFixed(1)).join("/")}`,
    );
    console.log(
      `seed ${(timings.seedMs / 1000).toFixed(1)} s; heap after GC: start ${heapAtStart.toFixed(0)} MB, seeded ${heapSeeded.toFixed(0)} MB, after requests ${heapOpened.toFixed(0)} MB, after ${IDLE_SECONDS} s without reads ${heapIdle.toFixed(0)} MB`,
    );
    console.log(
      `ledger polling, ${POLL_ROUNDS} rounds x ${agents.length} agents with a new row each: ` +
        `${(poll.totalMs / 1000).toFixed(1)} s, longest block ${poll.longestBlockMs.toFixed(0)} ms, ` +
        `peak heap used (no forced GC) ${poll.peakHeapMb.toFixed(0)} MB`,
    );
    console.log(
      "| request | ms | longest block ms | longest GC pause ms | ping sent alongside ms |",
    );
    console.log("|---|---:|---:|---:|---:|");
    for (const result of results) {
      const probeText = result.probeMs === null ? "—" : result.probeMs.toFixed(0);
      const note = result.error ? ` (error: ${result.error.slice(0, 60)})` : "";
      console.log(
        `| ${result.name}${note} | ${result.ms.toFixed(0)} | ${result.blockMs.toFixed(0)} | ${result.gcMaxMs.toFixed(0)} | ${probeText} |`,
      );
    }
  } finally {
    await client.close().catch(() => undefined);
    await probe.close().catch(() => undefined);
    await daemon.close();
    rmSync(root, { recursive: true, force: true });
  }
}

await main();
