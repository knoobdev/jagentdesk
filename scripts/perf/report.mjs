#!/usr/bin/env node
// Bench result → B1–B10 summary and Markdown (spec 47.2).
//
//   node scripts/perf/report.mjs <result.json>                     # one product
//   node scripts/perf/report.mjs --compare <ours.json> <paseo.json> # budget check vs Paseo
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DAEMON_ROLES = (role) =>
  role === "daemon" || role === "supervisor" || role.startsWith("daemon-child");

function sum(roles, pick, field) {
  let total = 0;
  let seen = false;
  for (const [role, group] of Object.entries(roles ?? {})) {
    if (!pick(role)) continue;
    const value = group[field];
    if (value === null || value === undefined) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

const all = () => true;
const only = (name) => (role) => role === name;
const renderers = (role) => role.startsWith("renderer");
const webviews = (role) => role === "renderer-webview";

/** Renderer + GPU + daemon side CPU, the B3 sum. */
function renderGpuDaemonCpu(roles) {
  if (!roles) return null;
  return [only("renderer-main"), only("gpu"), DAEMON_ROLES]
    .map((pick) => sum(roles, pick, "cpuPct") ?? 0)
    .reduce((a, b) => a + b, 0);
}

function memoryAndCpu(phases) {
  const idle = phases?.idle?.roles;
  const stream = phases?.stream?.roles;
  const cpu = (roles, pick) => sum(roles, pick, "cpuPct");
  return {
    B1_totalMemoryIdleMb: sum(idle, (role) => !webviews(role), "footprintMb"),
    B1_totalRssIdleMb: sum(idle, (role) => !webviews(role), "rssMb"),
    B2_rendererMemoryIdleMb: sum(idle, only("renderer-main"), "footprintMb"),
    B2_rendererRssIdleMb: sum(idle, only("renderer-main"), "rssMb"),
    B3_idleCpuPct: renderGpuDaemonCpu(idle),
    B3_idleGpuCpuPct: cpu(idle, only("gpu")),
    B3_idleRendererCpuPct: cpu(idle, only("renderer-main")),
    B3_idleDaemonCpuPct: cpu(idle, DAEMON_ROLES),
    B3_idleAllCpuPct: cpu(idle, all),
    B4_hiddenCpuPct: cpu(phases?.hidden?.roles, all),
    B6_streamRendererCpuPct: cpu(stream, only("renderer-main")),
    B6_streamGpuCpuPct: cpu(stream, only("gpu")),
    B3b_backgroundAgentCpuPct: renderGpuDaemonCpu(phases?.backgroundAgent?.roles),
    B3b_backgroundAgentGpuCpuPct: cpu(phases?.backgroundAgent?.roles, only("gpu")),
    B3b_backgroundAgentRendererCpuPct: cpu(phases?.backgroundAgent?.roles, only("renderer-main")),
    B8_daemonMemoryIdleMb: sum(idle, DAEMON_ROLES, "footprintMb"),
    B8_daemonRssIdleMb: sum(idle, DAEMON_ROLES, "rssMb"),
  };
}

function loopGrowth(loop) {
  const start = sum(loop?.start, all, "footprintMb");
  const end = sum(loop?.end, all, "footprintMb");
  return {
    B10_loopGrowthPct: start && end ? ((end - start) / start) * 100 : null,
    B10_loopStartMb: start,
    B10_loopEndMb: end,
    B10_heapStartMb: loop?.heapStart?.usedMb ?? null,
    B10_heapEndMb: loop?.heapEnd?.usedMb ?? null,
  };
}

/** Numbers behind B1–B10, plus the breakdown the table prints. */
export function summarize(result) {
  const idle = result.phases?.idle;
  const extraRenderers = (role) => renderers(role) && role !== "renderer-main";
  return {
    ...memoryAndCpu(result.phases),
    B5_openLongAgentMs: result.timings?.openLongAgentMs ?? null,
    B7_startupMs: result.timings?.startupMs ?? null,
    B9_browserTabReleasedPct: result.browserTab?.releasedPct ?? null,
    ...loopGrowth(result.phases?.loop),
    idleRendererHeapMb: idle?.heap?.usedMb ?? null,
    idleDomNodes: idle?.heap?.nodes ?? null,
    extraRenderersIdle: idle ? (sum(idle.roles, extraRenderers, "count") ?? 0) : null,
  };
}

const fmt = (value, digits = 0, unit = "") =>
  value === null || value === undefined || Number.isNaN(value)
    ? "n/a"
    : `${value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}${unit}`;

function roleTable(title, roles) {
  if (!roles) return "";
  const rows = Object.entries(roles).sort(
    ([, a], [, b]) => (b.footprintMb ?? b.rssMb) - (a.footprintMb ?? a.rssMb),
  );
  const lines = [
    `#### ${title}`,
    "",
    "| Process | Count | Memory (MB) | RSS (MB) | CPU % |",
    "|---|---:|---:|---:|---:|",
  ];
  for (const [role, g] of rows) {
    lines.push(
      `| ${role} | ${g.count} | ${fmt(g.footprintMb)} | ${fmt(g.rssMb)} | ${fmt(g.cpuPct, 1)} |`,
    );
  }
  lines.push(
    `| **total** | ${rows.reduce((n, [, g]) => n + g.count, 0)} | ${fmt(sum(roles, all, "footprintMb"))} | ${fmt(sum(roles, all, "rssMb"))} | ${fmt(sum(roles, all, "cpuPct"), 1)} |`,
    "",
  );
  return lines.join("\n");
}

function b9Text(s) {
  return s.B9_browserTabReleasedPct === null
    ? "n/a (scenario opens no agent browser tab)"
    : fmt(s.B9_browserTabReleasedPct, 0, " %");
}

function header(result) {
  const m = result.machine;
  const load = (values) => values?.map((x) => x.toFixed(1)).join("/") ?? "?";
  const ds = result.dataset ?? {};
  const loop = result.phases?.loop ?? {};
  return [
    `### ${result.product}${result.label ? ` ${result.label}` : ""}${result.quick ? " (quick)" : ""}`,
    "",
    `${result.startedAt} · ${m.model}, ${m.cpus} CPUs, ${m.memGb} GB, macOS ${m.macos} · load ${load(m.loadAtStart)} → ${load(m.loadAtEnd)}`,
    `Dataset: ${ds.agents ?? "?"} agents in ${ds.workspaces ?? "?"} workspaces, long agent ${ds.longAgentId ?? "?"}, seeded in ${ds.seedSeconds ?? "?"} s. Loop: ${loop.steps ?? "?"} steps over ${fmt((loop.seconds ?? 0) / 60, 1)} min.`,
    "",
    "Memory = physical footprint (Activity Monitor). CPU % = one core is 100 %.",
    "",
  ];
}

function metricRows(s) {
  const mb = (v) => fmt(v, 0, " MB");
  return [
    "| # | Metric | Value |",
    "|---|---|---:|",
    `| B1 | Total memory, idle 2 min, no browser tab | ${mb(s.B1_totalMemoryIdleMb)} (RSS ${mb(s.B1_totalRssIdleMb)}) |`,
    `| B2 | Main renderer memory, idle | ${mb(s.B2_rendererMemoryIdleMb)} (RSS ${mb(s.B2_rendererRssIdleMb)}) |`,
    `| B3 | Idle CPU renderer + GPU + daemon (60 s, visible) | ${fmt(s.B3_idleCpuPct, 1, " %")} (renderer ${fmt(s.B3_idleRendererCpuPct, 1)}, GPU ${fmt(s.B3_idleGpuCpuPct, 1)}, daemon ${fmt(s.B3_idleDaemonCpuPct, 1)}) |`,
    `| B3b | Same, while one agent streams in another workspace | ${fmt(s.B3b_backgroundAgentCpuPct, 1, " %")} (renderer ${fmt(s.B3b_backgroundAgentRendererCpuPct, 1)}, GPU ${fmt(s.B3b_backgroundAgentGpuCpuPct, 1)}) |`,
    `| B4 | CPU with window hidden (all processes) | ${fmt(s.B4_hiddenCpuPct, 1, " %")} |`,
    `| B5 | Open 8,000-row agent until content shows | ${fmt(s.B5_openLongAgentMs, 0, " ms")} |`,
    `| B6 | Renderer CPU while one turn streams | ${fmt(s.B6_streamRendererCpuPct, 1, " %")} (GPU ${fmt(s.B6_streamGpuCpuPct, 1)}) |`,
    `| B7 | Launch until usable (daemon already running) | ${fmt(s.B7_startupMs, 0, " ms")} |`,
    `| B8 | Daemon memory, 200 agents, idle | ${mb(s.B8_daemonMemoryIdleMb)} (RSS ${mb(s.B8_daemonRssIdleMb)}) |`,
    `| B9 | Browser tab memory released after sleep | ${b9Text(s)} |`,
    `| B10 | Memory growth over the use loop | ${fmt(s.B10_loopGrowthPct, 1, " %")} (${fmt(s.B10_loopStartMb, 0)} → ${mb(s.B10_loopEndMb)}; JS heap ${fmt(s.B10_heapStartMb, 0)} → ${mb(s.B10_heapEndMb)}) |`,
    "",
    `Idle renderer JS heap ${mb(s.idleRendererHeapMb)}, DOM nodes ${fmt(s.idleDomNodes)}, extra renderers ${fmt(s.extraRenderersIdle)}.`,
    "",
  ];
}

export function renderMarkdown(result) {
  const s = result.summary ?? summarize(result);
  const phases = result.phases ?? {};
  const lines = [
    ...header(result),
    ...metricRows(s),
    roleTable("Idle (last 60 s)", phases.idle?.roles),
    roleTable("Streaming one turn", phases.stream?.roles),
    roleTable("Window hidden", phases.hidden?.roles),
    roleTable("One agent streaming in another workspace", phases.backgroundAgent?.roles),
    roleTable("End of use loop", phases.loop?.end),
  ];
  return `${lines.join("\n")}\n`;
}

/** Budget check of spec 47.2. */
export function renderComparison(ours, paseo) {
  const a = ours.summary ?? summarize(ours);
  const b = paseo.summary ?? summarize(paseo);
  const ratio = (x, y) => (x === null || y === null || y === 0 ? null : x / y);
  const verdict = (ok) => {
    if (ok === null) return "n/a";
    return ok ? "pass" : "**fail**";
  };
  const rows = [
    [
      "B1",
      "Total memory idle (MB)",
      a.B1_totalMemoryIdleMb,
      b.B1_totalMemoryIdleMb,
      "≤ 80 % of Paseo",
      (x, y) => ratio(x, y) <= 0.8,
    ],
    [
      "B2",
      "Main renderer memory idle (MB)",
      a.B2_rendererMemoryIdleMb,
      b.B2_rendererMemoryIdleMb,
      "≤ 80 % of Paseo",
      (x, y) => ratio(x, y) <= 0.8,
    ],
    [
      "B3",
      "Idle CPU renderer+GPU+daemon (%)",
      a.B3_idleCpuPct,
      b.B3_idleCpuPct,
      "≤ 2 %, GPU ≤ 1 %",
      (x) => x <= 2 && (a.B3_idleGpuCpuPct ?? 0) <= 1,
    ],
    [
      "B3b",
      "CPU r+g+d, agent streaming elsewhere (%)",
      a.B3b_backgroundAgentCpuPct,
      b.B3b_backgroundAgentCpuPct,
      "informative",
      () => null,
    ],
    ["B4", "Hidden CPU (%)", a.B4_hiddenCpuPct, b.B4_hiddenCpuPct, "≤ 0.5 %", (x) => x <= 0.5],
    [
      "B5",
      "Open 8,000-row agent (ms)",
      a.B5_openLongAgentMs,
      b.B5_openLongAgentMs,
      "≤ Paseo and ≤ 1,000 ms",
      (x, y) => x <= y && x <= 1000,
    ],
    [
      "B6",
      "Streaming renderer CPU (%)",
      a.B6_streamRendererCpuPct,
      b.B6_streamRendererCpuPct,
      "≤ 80 % of Paseo",
      (x, y) => ratio(x, y) <= 0.8,
    ],
    ["B7", "Launch until usable (ms)", a.B7_startupMs, b.B7_startupMs, "≤ Paseo", (x, y) => x <= y],
    [
      "B8",
      "Daemon memory idle (MB)",
      a.B8_daemonMemoryIdleMb,
      b.B8_daemonMemoryIdleMb,
      "≤ Paseo",
      (x, y) => x <= y,
    ],
    ["B9", "Browser tab released (%)", a.B9_browserTabReleasedPct, null, "≥ 90 %", (x) => x >= 90],
    [
      "B10",
      "Use-loop growth (%)",
      a.B10_loopGrowthPct,
      b.B10_loopGrowthPct,
      "≤ 10 %",
      (x) => x <= 10,
    ],
  ];
  const lines = [
    `| # | Metric | ${ours.product} | ${paseo.product} | Ratio | Budget | Result |`,
    "|---|---|---:|---:|---:|---|---|",
  ];
  for (const [id, name, x, y, budget, check] of rows) {
    const ok = x === null || (check.length > 1 && y === null) ? null : check(x, y);
    const r = ratio(x, y);
    lines.push(
      `| ${id} | ${name} | ${fmt(x, 1)} | ${fmt(y, 1)} | ${r === null ? "n/a" : `${(r * 100).toFixed(0)} %`} | ${budget} | ${verdict(ok)} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  if (argv[0] === "--compare") {
    process.stdout.write(renderComparison(read(argv[1]), read(argv[2])));
  } else {
    process.stdout.write(renderMarkdown(read(argv[0])));
  }
}
