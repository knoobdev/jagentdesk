import { type ChildProcess, spawn } from "node:child_process";

// Spec 47.1 (B3): macOS has no `/proc`, so host stats come from `netstat -ibn` and `vm_stat`.
// Spawning them from the daemon every 2 s cost a ChildProcess, three pipes and their sockets per
// reading in a several-hundred-MB process (uv_spawn plus the GC churn). One small `sh` stays up
// while the sidebar row is sampled instead: the daemon writes a command name on its stdin and
// reads the output up to an end marker. The sampler closes it when the last viewer leaves, and
// it exits on its own after IDLE_EXIT_MS without a request.

const END_MARKER = "__jagentdesk_host_stats_end__";
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_IDLE_EXIT_MS = 30_000;
/** A helper that outlives SIGTERM (stuck in the kernel, a trapped signal) gets SIGKILL after this. */
const FORCE_KILL_AFTER_MS = 1000;

export interface LineCommandHelperOptions {
  /** Command name → shell command line. Only these names are ever written to the helper. */
  commands: Readonly<Record<string, string>>;
  timeoutMs?: number;
  idleExitMs?: number;
  shell?: string;
}

interface PendingRequest {
  resolve: (output: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class LineCommandHelper {
  private readonly script: string;
  private readonly names: ReadonlySet<string>;
  private readonly timeoutMs: number;
  private readonly idleExitMs: number;
  private readonly shell: string;
  private child: ChildProcess | null = null;
  private buffer = "";
  private readonly pending: PendingRequest[] = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: LineCommandHelperOptions) {
    const cases = Object.entries(options.commands)
      .map(([name, line]) => `${name}) ${line} 2>/dev/null ;;`)
      .join(" ");
    this.script = `while IFS= read -r cmd; do case "$cmd" in ${cases} esac; printf '\\n%s\\n' '${END_MARKER}'; done`;
    this.names = new Set(Object.keys(options.commands));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.idleExitMs = options.idleExitMs ?? DEFAULT_IDLE_EXIT_MS;
    this.shell = options.shell ?? "/bin/sh";
  }

  /** Pid of the running helper, or null when none is up. */
  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  /**
   * Runs one named command in the helper and resolves with its stdout. Requests run in order.
   * Every request settles: with the answer, or with an error once the helper exits, fails to
   * spawn or takes longer than `timeoutMs`; the helper is then dropped and the next request
   * starts a new one.
   */
  run(name: string): Promise<string> {
    if (!this.names.has(name)) return Promise.reject(new Error(`Unknown helper command: ${name}`));
    let child: ChildProcess;
    try {
      child = this.ensureChild();
    } catch (error) {
      // spawn throws synchronously for some errnos (ENOMEM under memory pressure).
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    this.clearIdleTimer();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.child === child)
          this.fail(
            new Error(`Host stats helper did not answer "${name}" in ${this.timeoutMs} ms`),
          );
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.push({ resolve, reject, timer });
      child.stdin?.write(`${name}\n`, (error) => {
        if (error && this.child === child) this.fail(error);
      });
    });
  }

  /** Stops the helper; a later `run` starts a new one. */
  close(): void {
    this.fail(new Error("Host stats helper closed"));
  }

  private ensureChild(): ChildProcess {
    const current = this.child;
    if (current && isUsable(current)) return current;
    // A helper that died without its exit being seen yet would swallow the request.
    if (current) this.fail(new Error("Host stats helper exited"));
    const child = spawn(this.shell, ["-c", this.script], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    child.unref();
    child.stdout?.setEncoding("utf8");
    // Only the current helper answers: a helper given up on (timed out, then killed) can still
    // print its late answer, which would otherwise resolve the next helper's request.
    child.stdout?.on("data", (chunk: string) => {
      if (this.child === child) this.receive(chunk);
    });
    child.stdout?.on("close", () => {
      if (this.child === child) this.fail(new Error("Host stats helper closed its output"));
    });
    (child.stdout as { unref?: () => void } | null)?.unref?.();
    (child.stdin as { unref?: () => void } | null)?.unref?.();
    child.stdin?.on("error", (error) => {
      if (this.child === child) this.fail(error);
    });
    child.on("error", (error) => {
      if (this.child === child) this.fail(error);
    });
    child.on("exit", () => {
      if (this.child === child) this.fail(new Error("Host stats helper exited"));
    });
    this.child = child;
    this.buffer = "";
    return child;
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    const marker = `\n${END_MARKER}\n`;
    let index = this.buffer.indexOf(marker);
    while (index >= 0) {
      const output = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + marker.length);
      const request = this.pending.shift();
      if (request) {
        clearTimeout(request.timer);
        request.resolve(output);
      }
      index = this.buffer.indexOf(marker);
    }
    if (this.pending.length === 0) this.scheduleIdleExit();
  }

  private fail(error: Error): void {
    const child = this.child;
    this.child = null;
    this.buffer = "";
    this.clearIdleTimer();
    if (child) stopChild(child);
    for (const request of this.pending.splice(0)) {
      clearTimeout(request.timer);
      request.reject(error);
    }
  }

  private scheduleIdleExit(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => this.close(), this.idleExitMs);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}

function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function isUsable(child: ChildProcess): boolean {
  return isRunning(child) && child.stdin !== null && child.stdin.writable;
}

function stopChild(child: ChildProcess): void {
  if (!isRunning(child)) return;
  child.kill("SIGTERM");
  const force = setTimeout(() => {
    if (isRunning(child)) child.kill("SIGKILL");
  }, FORCE_KILL_AFTER_MS);
  force.unref?.();
  child.once("exit", () => clearTimeout(force));
}
