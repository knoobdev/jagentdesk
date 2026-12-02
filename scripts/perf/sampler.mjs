// Per-process memory and CPU sampling for the bench (spec 47.3), macOS.
//
// RSS comes from `ps`. "Memory" is the physical footprint Activity Monitor shows (top's MEM
// column); Electron helpers share framework pages, so summed RSS over-counts and footprint is
// what the budget compares. CPU % is the delta of cumulative CPU time between two samples, not
// ps's decaying average.
import { execFileSync } from "node:child_process";

/** "1:02.35" / "01:02:03" / "1-02:03:04" → seconds. */
export function parseCpuTime(text) {
  let days = 0;
  let rest = text.trim();
  const dash = rest.indexOf("-");
  if (dash !== -1) {
    days = Number(rest.slice(0, dash));
    rest = rest.slice(dash + 1);
  }
  const parts = rest.split(":").map(Number);
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return days * 86_400 + seconds;
}

/** Every process: pid, ppid, rss (KB), cumulative cpu seconds, command line. */
export function listProcesses() {
  const out = execFileSync("ps", ["-axww", "-o", "pid=,ppid=,rss=,time=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const processes = new Map();
  for (const line of out.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    processes.set(Number(match[1]), {
      pid: Number(match[1]),
      ppid: Number(match[2]),
      rssKb: Number(match[3]),
      cpuSeconds: parseCpuTime(match[4]),
      command: match[5],
    });
  }
  return processes;
}

export function descendants(processes, rootPid) {
  const children = new Map();
  for (const proc of processes.values()) {
    if (!children.has(proc.ppid)) children.set(proc.ppid, []);
    children.get(proc.ppid).push(proc.pid);
  }
  const result = [];
  const queue = [...(children.get(rootPid) ?? [])];
  while (queue.length > 0) {
    const pid = queue.shift();
    result.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return result;
}

const UNIT_MB = { B: 1 / 1024 / 1024, K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024 };

/** Physical footprint in MB per pid (top's MEM column, what Activity Monitor calls Memory). */
export function footprintMb(pids) {
  if (pids.length === 0) return new Map();
  const args = ["-l", "1", "-s", "0", "-stats", "pid,mem"];
  for (const pid of pids) args.push("-pid", String(pid));
  let out;
  try {
    out = execFileSync("top", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return new Map();
  }
  const result = new Map();
  let inTable = false;
  for (const line of out.split("\n")) {
    if (/^PID\s+MEM/.test(line.trim())) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const match = /^\s*(\d+)\s+([\d.]+)([BKMGT])\+?-?\s*$/.exec(line);
    if (!match) continue;
    const mb = Number(match[2]) * UNIT_MB[match[3]];
    result.set(Number(match[1]), mb);
  }
  return result;
}

function electronHelperRole(command) {
  const type = /--type=([\w-]+)/.exec(command)?.[1];
  if (!type) return null;
  if (type === "renderer") return "renderer";
  if (type === "gpu-process") return "gpu";
  if (type === "utility") {
    const sub = /--utility-sub-type=([\w.]+)/.exec(command)?.[1] ?? "unknown";
    if (sub.startsWith("network.")) return "network";
    if (sub.startsWith("storage.")) return "storage";
    if (sub.startsWith("audio.")) return "audio";
    return `utility:${sub.split(".").at(-2) ?? sub}`;
  }
  return type;
}

function daemonChildRole(command) {
  if (/go-ios|\/ios(\s|$)/.test(command)) return "daemon-child:go-ios";
  if (/tailnet-bridge/.test(command)) return "daemon-child:tailnet";
  if (/terminal-worker|terminal\/worker/.test(command)) return "daemon-child:terminal-worker";
  if (/esbuild/.test(command)) return "daemon-child:esbuild";
  if (/ELECTRON_RUN_AS_NODE|node-entrypoint-runner|\.js\b/.test(command))
    return "daemon-child:node";
  return `daemon-child:${command.split(/\s+/)[0].split("/").at(-1)}`;
}

function rendererRole(kind) {
  if (kind === "window") return "renderer-main";
  return kind ? `renderer-${kind}` : "renderer-other";
}

/**
 * Labels every process the run owns. `rendererPids` maps a renderer pid to the kind of
 * webContents it hosts ("window" for the app UI, "webview" for agent browser tabs).
 */
export function classify({ processes, mainPid, supervisorPid, daemonPid, rendererPids }) {
  const roles = new Map();
  if (processes.has(mainPid)) roles.set(mainPid, "main");
  for (const pid of descendants(processes, mainPid)) {
    const proc = processes.get(pid);
    let role = electronHelperRole(proc.command) ?? "app-child";
    if (role === "renderer") {
      const kind = rendererPids.get(pid);
      role = rendererRole(kind);
    }
    roles.set(pid, role);
  }
  if (supervisorPid && processes.has(supervisorPid)) roles.set(supervisorPid, "supervisor");
  if (daemonPid && processes.has(daemonPid)) roles.set(daemonPid, "daemon");
  for (const root of [supervisorPid, daemonPid]) {
    if (!root) continue;
    for (const pid of descendants(processes, root)) {
      if (roles.has(pid)) continue;
      roles.set(pid, daemonChildRole(processes.get(pid).command));
    }
  }
  return roles;
}

/**
 * One sample: per-process RSS, footprint and cumulative CPU. `withFootprint` runs `top`,
 * which costs ~0.3 s of CPU, so callers take it every few samples.
 */
export function takeSample({ ids, withFootprint }) {
  const processes = listProcesses();
  const roles = classify({ processes, ...ids });
  const footprint = withFootprint ? footprintMb([...roles.keys()]) : new Map();
  const procs = [];
  for (const [pid, role] of roles) {
    const proc = processes.get(pid);
    procs.push({
      pid,
      role,
      rssMb: proc.rssKb / 1024,
      footprintMb: footprint.get(pid) ?? null,
      cpuSeconds: proc.cpuSeconds,
    });
  }
  return { t: Date.now(), procs };
}

/** CPU % per pid between two samples (100 % = one core). */
export function cpuBetween(a, b) {
  const dt = (b.t - a.t) / 1000;
  const before = new Map(a.procs.map((p) => [p.pid, p.cpuSeconds]));
  const result = new Map();
  if (dt <= 0) return result;
  for (const p of b.procs) {
    const prev = before.get(p.pid);
    if (prev === undefined) continue;
    result.set(p.pid, (Math.max(0, p.cpuSeconds - prev) / dt) * 100);
  }
  return result;
}

/** Folds pids into roles: memory summed per role, CPU summed per role. */
export function byRole(sample, cpu) {
  const roles = {};
  for (const p of sample.procs) {
    const group = (roles[p.role] ??= {
      count: 0,
      rssMb: 0,
      footprintMb: null,
      cpuPct: null,
    });
    group.count += 1;
    group.rssMb += p.rssMb;
    if (p.footprintMb !== null) group.footprintMb = (group.footprintMb ?? 0) + p.footprintMb;
    const c = cpu?.get(p.pid);
    if (c !== undefined) group.cpuPct = (group.cpuPct ?? 0) + c;
  }
  return roles;
}
