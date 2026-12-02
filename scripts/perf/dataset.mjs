// Standard bench dataset (spec 47.3): 5 workspaces, ≥200 agents, one agent with ≥8,000
// timeline rows. Everything is created through the product's own CLI against the running
// isolated daemon, using the development `mock` provider (no model, no account), so the same
// generator works for JAgentDesk and Paseo without knowing either storage format. All text is
// neutral fixture text.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const WORKSPACE_NAMES = [
  "fixture-alpha",
  "fixture-bravo",
  "fixture-charlie",
  "fixture-delta",
  "fixture-echo",
];

const TOPICS = [
  "Refactor the config loader",
  "Add tests for the parser",
  "Tidy the build script",
  "Document the cache module",
  "Rename internal helpers",
  "Split the router file",
  "Trim unused exports",
  "Speed up the list view",
];

export const LONG_AGENT_TITLE = "Fixture long history";
export const LONG_AGENT_MARKER = "FIXTURE-LONG-HISTORY-END";

/** Five small git repositories with neutral content. */
export function createWorkspaceDirs(root) {
  const dirs = [];
  for (const name of WORKSPACE_NAMES) {
    const dir = path.join(root, name);
    mkdirSync(path.join(dir, "src"), { recursive: true });
    writeFileSync(path.join(dir, "README.md"), `# ${name}\n\nBench fixture project.\n`);
    writeFileSync(
      path.join(dir, "src", "index.ts"),
      "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
    );
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: dir,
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
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Initial fixture commit");
    dirs.push(dir);
  }
  return dirs;
}

function createCli({ cli, env }) {
  return async function run(args, { timeoutMs = 120_000 } = {}) {
    const { stdout } = await execFileAsync(cli, args, {
      env,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  };
}

function parseJson(stdout) {
  const text = stdout.trim();
  const start = text.search(/[[{]/);
  return JSON.parse(text.slice(start));
}

async function mapLimit(items, limit, fn) {
  const results = Array.from({ length: items.length });
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

/**
 * Seeds the daemon. Returns ids the scenario navigates to.
 * Long agent: 4 turns × 2,000 tool rows + one mixed realistic turn + a marker turn.
 */
export async function seedDataset({
  cli,
  env,
  workspaceDirs,
  agentCount = 200,
  longRows = 8_000,
  log = console.log,
}) {
  const run = createCli({ cli, env });
  const startedAt = Date.now();

  const longCwd = workspaceDirs[0];
  const created = parseJson(
    await run([
      "run",
      "--json",
      "--provider",
      "mock",
      "--model",
      "one-minute-stream",
      "--title",
      LONG_AGENT_TITLE,
      "--cwd",
      longCwd,
      "--background",
      "Fixture turn 1: emit 2000 tool agent stream updates",
    ]),
  );
  const longAgentId = created.agentId;
  log(`[dataset] long agent ${longAgentId}`);
  await run(["wait", longAgentId, "--timeout", "300"], { timeoutMs: 330_000 });
  const turns = Math.ceil(longRows / 2000);
  for (let turn = 2; turn <= turns; turn += 1) {
    await run(["send", longAgentId, `Fixture turn ${turn}: emit 2000 tool agent stream updates`], {
      timeoutMs: 330_000,
    });
    log(`[dataset] long agent turn ${turn}/${turns} done`);
  }
  await run(
    [
      "send",
      longAgentId,
      `${LONG_AGENT_MARKER}: emit 40 coalesced agent stream updates and summarise the fixture work`,
    ],
    { timeoutMs: 330_000 },
  );

  const others = Array.from({ length: agentCount - 1 }, (_, index) => ({
    index,
    cwd: workspaceDirs[(index + 1) % workspaceDirs.length],
    title: `${TOPICS[index % TOPICS.length]} #${String(index + 1).padStart(3, "0")}`,
  }));
  const createAgent = async (agent, placement) => {
    const out = parseJson(
      await run([
        "run",
        "--json",
        "--provider",
        "mock",
        "--model",
        "ten-second-stream",
        "--title",
        agent.title,
        ...placement,
        "--background",
        `${agent.title}: emit 12 tool agent stream updates`,
      ]),
    );
    if ((agent.index + 1) % 50 === 0) log(`[dataset] ${agent.index + 1} agents created`);
    return { agentId: out.agentId, cwd: agent.cwd };
  };
  // An agent run with --cwd opens a new workspace each time: open one per directory, then
  // put every other agent into those five with --workspace.
  const firstPerDir = others.slice(0, workspaceDirs.length - 1);
  const rest = others.slice(workspaceDirs.length - 1);
  const agentIds = [];
  for (const agent of firstPerDir) agentIds.push(await createAgent(agent, ["--cwd", agent.cwd]));
  const listed = parseJson(await run(["workspace", "ls", "--json"]));
  const workspaces = workspaceDirs.map((dir) => {
    const match = listed.find((w) => w.cwd === dir);
    if (!match) throw new Error(`No workspace for ${dir} in ${JSON.stringify(listed)}`);
    return match;
  });
  const workspaceByDir = new Map(workspaces.map((w) => [w.cwd, w.workspaceId]));
  agentIds.push(
    ...(await mapLimit(rest, 6, (agent) =>
      createAgent(agent, ["--workspace", workspaceByDir.get(agent.cwd)]),
    )),
  );

  log(`[dataset] seeded in ${Math.round((Date.now() - startedAt) / 1000)} s`);
  return {
    longAgentId,
    agents: agentIds,
    workspaces,
    seedSeconds: Math.round((Date.now() - startedAt) / 1000),
  };
}
