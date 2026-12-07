import { fileURLToPath } from "url";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  acquirePidLock,
  PidLockError,
  releasePidLock,
  startPidLockHeartbeat,
  updatePidLock,
} from "../src/server/pid-lock.js";
import { resolveJAgentDeskHome } from "../src/server/jagentdesk-home.js";
import { PRIVATE_FILE_MODE } from "../src/server/private-files.js";
import { loadPersistedConfig } from "../src/server/persisted-config.js";
import { reapTerminalWorkers } from "../src/terminal/terminal-worker-reaper.js";
import { runSupervisor } from "./supervisor.js";
import { memoryPoolArgs } from "./worker-v8-args.js";
import { resolveSupervisorLogFile } from "./supervisor-log-config.js";

process.title = "JAgentDesk Supervisor";

interface DaemonRunnerConfig {
  devMode: boolean;
  reclaimStalePidLock: boolean;
  workerArgs: string[];
}

function parseConfig(argv: string[]): DaemonRunnerConfig {
  let devMode = false;
  let reclaimStalePidLock = false;
  const workerArgs: string[] = [];

  for (const arg of argv) {
    if (arg === "--dev") {
      devMode = true;
      continue;
    }
    if (arg === "--reclaim-stale-pid-lock") {
      reclaimStalePidLock = true;
      continue;
    }
    workerArgs.push(arg);
  }

  return { devMode, reclaimStalePidLock, workerArgs };
}

function resolveWorkerEntry(): string {
  const candidates = [
    fileURLToPath(new URL("../server/server/daemon-worker.js", import.meta.url)),
    fileURLToPath(new URL("../dist/server/server/daemon-worker.js", import.meta.url)),
    fileURLToPath(new URL("../src/server/daemon-worker.ts", import.meta.url)),
    fileURLToPath(new URL("../../src/server/daemon-worker.ts", import.meta.url)),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

function resolveDevWorkerEntry(): string {
  const candidate = fileURLToPath(new URL("../src/server/daemon-worker.ts", import.meta.url));
  if (!existsSync(candidate)) {
    throw new Error(`Dev worker entry not found: ${candidate}`);
  }
  return candidate;
}

// Spec 47.1/47.2 (B1, B8, B10): V8 grows the young generation to two 16 MB semi-spaces under
// load and keeps them committed, so the idle daemon's footprint carried up to 30 MB of empty
// nursery after any burst (opening agents, a seed). 4 MB semi-spaces keep it at 8 MB; the old
// generation stayed the same size (docs/perf/v0.12.11-perf5.md). Node/V8 flags, so they go
// before the script in both the fork and the packaged Electron-as-node spawn.
//
// --no-memory-pool: V8 14's process-wide page pool keeps every heap page a GC frees and is meant
// to hand them back after --memory-pool-timeout; in the Electron-as-node daemon they never went
// back. After a spike (opening big agents, a FigCraft import) the daemon kept hundreds of MB of
// empty heap pages: measured in Electron 41, a 260 MB spike then a compacting GC left the
// footprint at 286 MB with the pool and 25 MB without. Without the pool a freed page is unmapped
// at once and a new one is mapped when the heap grows again. Only V8 14.6+ knows the flag, and an
// unknown flag stops Node from starting (Node 22 and 24 run the dev and CLI daemons).
const WORKER_V8_ARGS = ["--max-semi-space-size=4", ...memoryPoolArgs(process.versions.v8)];

function resolveWorkerExecArgv(workerEntry: string, devMode: boolean): string[] {
  const execArgv = [...WORKER_V8_ARGS, ...(workerEntry.endsWith(".ts") ? ["--import", "tsx"] : [])];
  if (!devMode) {
    return execArgv;
  }
  const devArgs = [
    "--heapsnapshot-near-heap-limit=3",
    "--max-old-space-size=3072",
    "--report-on-fatalerror",
    "--report-directory=/tmp/jagentdesk-reports",
  ];
  const inspectArg = process.env.JAGENTDESK_NODE_INSPECT ?? "--inspect";
  if (inspectArg !== "0" && inspectArg !== "false" && inspectArg !== "off") {
    devArgs.push(inspectArg);
  }
  return [...devArgs, ...execArgv];
}

function resolvePackagedNodeEntrypointRunnerPath(currentScriptPath: string): string | null {
  const packageMarker = `${path.sep}node_modules${path.sep}@jagentdesk${path.sep}server${path.sep}`;
  const markerIndex = currentScriptPath.lastIndexOf(packageMarker);
  if (markerIndex === -1) {
    return null;
  }

  const appRoot = currentScriptPath.slice(0, markerIndex);
  const runnerPath = path.join(appRoot, "dist", "daemon", "node-entrypoint-runner.js");
  return existsSync(runnerPath) ? runnerPath : null;
}

async function main(): Promise<void> {
  const config = parseConfig(process.argv.slice(2));
  const workerEntry = config.devMode ? resolveDevWorkerEntry() : resolveWorkerEntry();
  const workerExecArgv = resolveWorkerExecArgv(workerEntry, config.devMode);
  const workerEnv: NodeJS.ProcessEnv = { ...process.env };
  const packagedNodeEntrypointRunner =
    process.env.ELECTRON_RUN_AS_NODE === "1"
      ? resolvePackagedNodeEntrypointRunnerPath(fileURLToPath(import.meta.url))
      : null;

  const jagentdeskHome = resolveJAgentDeskHome(workerEnv);
  const persistedConfig = loadPersistedConfig(jagentdeskHome);
  const supervisorLogFile = resolveSupervisorLogFile(jagentdeskHome, persistedConfig, workerEnv);

  try {
    await acquirePidLock(jagentdeskHome, null, {
      ownerPid: process.pid,
      reclaimStaleDesktopLock: config.reclaimStalePidLock,
    });
  } catch (error) {
    if (error instanceof PidLockError) {
      failStartup(error.message, error.message);
    }
    throw error;
  }

  let lockReleased = false;
  let requestSupervisorShutdown: ((reason: string) => void) | null = null;
  const stopLockHeartbeat = startPidLockHeartbeat(jagentdeskHome, {
    ownerPid: process.pid,
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`PID lock heartbeat failed: ${message}\n`);
      if (error instanceof PidLockError) {
        requestSupervisorShutdown?.("pid_lock_ownership_lost");
      }
    },
  });
  const releaseLock = async (): Promise<void> => {
    if (lockReleased) {
      return;
    }
    lockReleased = true;
    stopLockHeartbeat();
    await releasePidLock(jagentdeskHome, {
      ownerPid: process.pid,
    });
  };

  const supervisor = runSupervisor({
    name: "DaemonRunner",
    startupMessage: "Starting daemon worker (IPC restart and crash restart enabled)",
    resolveWorkerEntry: () => workerEntry,
    workerArgs: config.workerArgs,
    workerEnv,
    workerExecArgv,
    resolveWorkerSpawnSpec: packagedNodeEntrypointRunner
      ? (resolvedWorkerEntry) => ({
          command: process.execPath,
          args: [
            ...workerExecArgv,
            packagedNodeEntrypointRunner,
            "node-script",
            resolvedWorkerEntry,
            ...config.workerArgs,
          ],
          env: {
            ...workerEnv,
            ELECTRON_RUN_AS_NODE: "1",
          },
        })
      : undefined,
    restartOnCrash: true,
    logFile: supervisorLogFile,
    onWorkerReady: async ({ listen }) => {
      await updatePidLock(jagentdeskHome, { listen }, { ownerPid: process.pid });
    },
    onSupervisorExit: releaseLock,
    cleanupTerminals: async (log) => {
      const result = await reapTerminalWorkers({ jagentdeskHome, log });
      log("Terminal worker cleanup result", { ...result });
    },
  });
  requestSupervisorShutdown = supervisor.requestShutdown;
}

// The supervisor opens its log only after config and the PID lock succeed. A background
// launch discards stderr, so earlier failures also go to the default daemon.log, which is
// the file the CLI tails when a background start exits early.
function failStartup(detail: string, summary: string): never {
  process.stderr.write(`${detail}\n`);
  try {
    const logPath = path.join(resolveJAgentDeskHome(process.env), "daemon.log");
    mkdirSync(path.dirname(logPath), { recursive: true });
    appendFileSync(
      logPath,
      `${JSON.stringify({
        level: "fatal",
        time: new Date().toISOString(),
        pid: process.pid,
        name: "DaemonRunner",
        msg: summary,
      })}\n`,
      { mode: PRIVATE_FILE_MODE },
    );
  } catch {
    // stderr already carries the failure.
  }
  process.exit(1);
}

void main().catch((error) => {
  if (error instanceof Error) failStartup(error.stack ?? error.message, error.message);
  failStartup(String(error), String(error));
});
