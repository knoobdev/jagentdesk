// Renderer profiling for the bench (spec 47.3, perfbench task 3): heap snapshot with
// dominator-tree retained sizes, allocation sampling by source location, and an idle
// performance trace that says which rAF callbacks, timers and animations keep the
// renderer and GPU busy. Positions in the production bundle are mapped back to source files
// when the bundle has a source map next to it (build with `expo export --source-maps`).
import { createWriteStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

// ---------------------------------------------------------------------------------------------
// Source maps

const mapCache = new Map();

async function loadTraceMapping() {
  try {
    return await import("@jridgewell/trace-mapping");
  } catch {
    return null;
  }
}

/** Resolves `app://…/_expo/static/js/web/entry-x.js` to the file on disk under appDistDir. */
function bundleFile(url, appDistDir) {
  if (!url || !appDistDir) return null;
  try {
    const { pathname } = new URL(url);
    const file = path.join(appDistDir, decodeURIComponent(pathname));
    return existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

export async function createSourceMapper(appDistDir) {
  const tm = await loadTraceMapping();
  return function map(url, line, column) {
    const file = bundleFile(url, appDistDir);
    if (!tm || !file) return null;
    let tracer = mapCache.get(file);
    if (tracer === undefined) {
      const mapFile = `${file}.map`;
      tracer = existsSync(mapFile)
        ? new tm.TraceMap(JSON.parse(readFileSync(mapFile, "utf8")))
        : null;
      mapCache.set(file, tracer);
    }
    if (!tracer) return null;
    const pos = tm.originalPositionFor(tracer, { line: line + 1, column });
    if (!pos.source) return null;
    const source = pos.source.replace(/^.*?(packages\/|node_modules\/|plugins\/)/, "$1");
    return { source, line: pos.line, name: pos.name };
  };
}

function where(mapper, frame) {
  const mapped = mapper(frame.url, frame.lineNumber, frame.columnNumber);
  if (mapped) return `${mapped.source}:${mapped.line}`;
  if (!frame.url) return frame.functionName || "(native)";
  return `${frame.url.split("/").at(-1)}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`;
}

/** Groups source paths into a module label (package/plugin folder or node_modules package). */
function moduleOf(location) {
  const nm = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(location);
  if (nm) return `npm:${nm[1]}`;
  const pkg = /^packages\/app\/src\/([^/]+(?:\/[^/]+)?)/.exec(location);
  if (pkg) return `app/${pkg[1]}`;
  const plugin = /^plugins\/([^/]+)/.exec(location);
  if (plugin) return `plugin:${plugin[1]}`;
  const other = /^packages\/([^/]+)/.exec(location);
  if (other) return `pkg:${other[1]}`;
  return location.split(":")[0];
}

// ---------------------------------------------------------------------------------------------
// Heap snapshot

export async function takeHeapSnapshot(cdp, file) {
  const out = createWriteStream(file);
  const onChunk = ({ chunk }) => out.write(chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await new Promise((resolve) => out.end(resolve));
  return file;
}

/** Flat-array views over a parsed .heapsnapshot. */
function openSnapshot(snap) {
  const meta = snap.snapshot.meta;
  const nf = meta.node_fields;
  const ef = meta.edge_fields;
  const g = {
    nodes: snap.nodes,
    edges: snap.edges,
    strings: snap.strings,
    NF: nf.length,
    EF: ef.length,
    nTypes: meta.node_types[0],
    eTypes: meta.edge_types[0],
    iType: nf.indexOf("type"),
    iName: nf.indexOf("name"),
    iSelf: nf.indexOf("self_size"),
    iEdgeCount: nf.indexOf("edge_count"),
    iDetached: nf.indexOf("detachedness"),
    eiType: ef.indexOf("type"),
    eiName: ef.indexOf("name_or_index"),
    eiTo: ef.indexOf("to_node"),
  };
  g.N = g.nodes.length / g.NF;
  g.weakType = g.eTypes.indexOf("weak");
  g.shortcutType = g.eTypes.indexOf("shortcut");
  g.firstEdge = new Uint32Array(g.N + 1);
  for (let i = 0, e = 0; i < g.N; i += 1) {
    g.firstEdge[i] = e;
    e += g.nodes[i * g.NF + g.iEdgeCount] * g.EF;
    g.firstEdge[i + 1] = e;
  }
  return g;
}

const nodeType = (g, i) => g.nTypes[g.nodes[i * g.NF + g.iType]];
const nodeName = (g, i) => g.strings[g.nodes[i * g.NF + g.iName]];
const selfSize = (g, i) => g.nodes[i * g.NF + g.iSelf];
const isStrong = (g, e) => {
  const t = g.edges[e + g.eiType];
  return t !== g.weakType && t !== g.shortcutType;
};
const edgeTarget = (g, e) => g.edges[e + g.eiTo] / g.NF;

function edgeName(g, e) {
  const t = g.eTypes[g.edges[e + g.eiType]];
  const v = g.edges[e + g.eiName];
  return t === "element" || t === "hidden" ? `[${v}]` : String(g.strings[v]);
}

function nodeLabel(g, i) {
  const type = nodeType(g, i);
  const name = nodeName(g, i);
  if (type === "object" || type === "native") return name.split(" ")[0] || type;
  if (type === "closure") return `closure ${name || "(anonymous)"}`;
  return `(${type})`;
}

/** Iterative post-order DFS from the root over strong edges. */
function postOrder(g) {
  const postIndex = new Int32Array(g.N).fill(-1);
  const order = new Uint32Array(g.N);
  const visited = new Uint8Array(g.N);
  const stackNode = new Uint32Array(g.N);
  const stackEdge = new Uint32Array(g.N);
  stackNode[0] = 0;
  stackEdge[0] = g.firstEdge[0];
  visited[0] = 1;
  let sp = 1;
  let post = 0;
  while (sp > 0) {
    const node = stackNode[sp - 1];
    const e = stackEdge[sp - 1];
    if (e >= g.firstEdge[node + 1]) {
      postIndex[node] = post;
      order[post] = node;
      post += 1;
      sp -= 1;
      continue;
    }
    stackEdge[sp - 1] = e + g.EF;
    const to = edgeTarget(g, e);
    if (!isStrong(g, e) || visited[to]) continue;
    visited[to] = 1;
    stackNode[sp] = to;
    stackEdge[sp] = g.firstEdge[to];
    sp += 1;
  }
  return { postIndex, order, reachable: post };
}

/** CSR predecessor lists over strong edges between reachable nodes. */
function predecessors(g, postIndex) {
  const start = new Uint32Array(g.N + 1);
  const forEachStrongEdge = (fn) => {
    for (let i = 0; i < g.N; i += 1) {
      if (postIndex[i] < 0) continue;
      for (let e = g.firstEdge[i]; e < g.firstEdge[i + 1]; e += g.EF) {
        if (isStrong(g, e)) fn(i, edgeTarget(g, e));
      }
    }
  };
  forEachStrongEdge((_from, to) => {
    start[to + 1] += 1;
  });
  for (let i = 0; i < g.N; i += 1) start[i + 1] += start[i];
  const list = new Uint32Array(start[g.N]);
  const fill = start.slice(0, g.N);
  forEachStrongEdge((from, to) => {
    list[fill[to]++] = from;
  });
  return { start, list };
}

function intersect(idom, a, b) {
  let x = a;
  let y = b;
  while (x !== y) {
    while (x < y) x = idom[x];
    while (y < x) y = idom[y];
  }
  return x;
}

/** Cooper–Harvey–Kennedy dominators, indexed by post-order number (the root is the highest). */
function dominators({ order, postIndex, reachable }, preds) {
  const idom = new Int32Array(reachable).fill(-1);
  const rootPost = postIndex[0];
  idom[rootPost] = rootPost;
  let changed = true;
  while (changed) {
    changed = false;
    for (let p = reachable - 2; p >= 0; p -= 1) {
      const node = order[p];
      let next = -1;
      for (let k = preds.start[node]; k < preds.start[node + 1]; k += 1) {
        const pp = postIndex[preds.list[k]];
        if (pp < 0 || idom[pp] === -1) continue;
        next = next === -1 ? pp : intersect(idom, pp, next);
      }
      if (next !== -1 && idom[p] !== next) {
        idom[p] = next;
        changed = true;
      }
    }
  }
  return idom;
}

function retainedSizes(g, { order, reachable }, idom) {
  const retained = new Float64Array(reachable);
  for (let p = 0; p < reachable; p += 1) retained[p] += selfSize(g, order[p]);
  for (let p = 0; p < reachable - 1; p += 1) {
    if (idom[p] !== -1) retained[idom[p]] += retained[p];
  }
  return retained;
}

function aggregateByConstructor(g, top) {
  const byConstructor = new Map();
  let total = 0;
  let detachedDom = 0;
  for (let i = 0; i < g.N; i += 1) {
    const size = selfSize(g, i);
    total += size;
    const key = nodeLabel(g, i);
    const entry = byConstructor.get(key) ?? { count: 0, selfSize: 0 };
    entry.count += 1;
    entry.selfSize += size;
    byConstructor.set(key, entry);
    if (g.iDetached !== -1 && g.nodes[i * g.NF + g.iDetached] === 2) detachedDom += size;
  }
  const list = [...byConstructor.entries()]
    .map(([name, v]) => ({ name, count: v.count, selfMb: v.selfSize / MB }))
    .sort((a, b) => b.selfMb - a.selfMb)
    .slice(0, top);
  return { totalMb: total / MB, detachedDomMb: detachedDom / MB, byConstructor: list };
}

/** "Parent.edge → Child.edge …" from the root down to the node, along dominators. */
function dominatorPath(g, dfs, idom, node) {
  const parts = [];
  const rootPost = dfs.postIndex[0];
  let p = dfs.postIndex[node];
  while (p !== rootPost && parts.length < 10) {
    const child = dfs.order[p];
    const parent = dfs.order[idom[p]];
    let name = "…";
    for (let e = g.firstEdge[parent]; e < g.firstEdge[parent + 1]; e += g.EF) {
      if (edgeTarget(g, e) === child) {
        name = edgeName(g, e);
        break;
      }
    }
    parts.unshift(`${nodeLabel(g, parent)}.${name}`);
    p = idom[p];
  }
  return parts.join(" → ");
}

const MB = 1024 * 1024;

/**
 * Parses a .heapsnapshot and computes retained sizes along the dominator tree (weak edges
 * ignored, as DevTools does). Returns the largest retainers with their dominator path and
 * self size per constructor.
 */
export function analyzeHeapSnapshot(file, { top = 30 } = {}) {
  const g = openSnapshot(JSON.parse(readFileSync(file, "utf8")));
  const dfs = postOrder(g);
  const idom = dominators(dfs, predecessors(g, dfs.postIndex));
  const retained = retainedSizes(g, dfs, idom);
  const candidates = [];
  for (let p = 0; p < dfs.reachable; p += 1) {
    const type = nodeType(g, dfs.order[p]);
    if (type !== "synthetic" && type !== "hidden" && retained[p] >= MB) candidates.push(p);
  }
  candidates.sort((a, b) => retained[b] - retained[a]);
  const topRetainers = candidates.slice(0, top * 3).map((p) => ({
    name: nodeLabel(g, dfs.order[p]),
    retainedMb: retained[p] / MB,
    selfKb: selfSize(g, dfs.order[p]) / 1024,
    path: dominatorPath(g, dfs, idom, dfs.order[p]),
  }));
  return { nodeCount: g.N, ...aggregateByConstructor(g, top), topRetainers };
}

// ---------------------------------------------------------------------------------------------
// Allocation sampling

export async function startAllocationSampling(cdp) {
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.startSampling", { samplingInterval: 16_384 });
}

/** Live sampled allocations grouped by source location and by module. */
export async function stopAllocationSampling(cdp, mapper, { top = 40 } = {}) {
  const { profile } = await cdp.send("HeapProfiler.getSamplingProfile");
  await cdp.send("HeapProfiler.stopSampling");
  const bySite = new Map();
  const byModule = new Map();
  let total = 0;
  const visit = (node, stack) => {
    const frame = node.callFrame;
    const site = frame.url ? where(mapper, frame) : null;
    const nextStack = site ? [site, ...stack].slice(0, 6) : stack;
    if (node.selfSize > 0) {
      total += node.selfSize;
      // Attribute to the innermost frame that maps to app or package source.
      const owner =
        nextStack.find((s) => /^(packages|plugins)\//.test(s)) ?? nextStack[0] ?? "(native)";
      bySite.set(owner, (bySite.get(owner) ?? 0) + node.selfSize);
      const mod = moduleOf(owner);
      byModule.set(mod, (byModule.get(mod) ?? 0) + node.selfSize);
    }
    for (const child of node.children ?? []) visit(child, nextStack);
  };
  visit(profile.head, []);
  const toList = (map) =>
    [...map.entries()]
      .map(([name, bytes]) => ({ name, mb: bytes / 1024 / 1024 }))
      .sort((a, b) => b.mb - a.mb)
      .slice(0, top);
  return { totalMb: total / 1024 / 1024, bySite: toList(bySite), byModule: toList(byModule) };
}

// ---------------------------------------------------------------------------------------------
// Idle trace

const TRACE_CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame",
  "disabled-by-default-devtools.timeline.stack",
  "blink",
  "cc",
  "gpu",
  "viz",
  "v8.execute",
  "toplevel",
].join(",");

export async function traceIdle(cdp, mapper, { seconds = 10 } = {}) {
  const events = [];
  const onData = ({ value }) => events.push(...value);
  cdp.on("Tracing.dataCollected", onData);
  const complete = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: TRACE_CATEGORIES.split(","),
      recordMode: "recordAsMuchAsPossible",
    },
  });
  await delay(seconds * 1000);
  await cdp.send("Tracing.end");
  await complete;
  cdp.off("Tracing.dataCollected", onData);
  return summarizeTrace(events, mapper, seconds);
}

const CALLBACK_TRIGGERS = new Set([
  "FireAnimationFrame",
  "TimerFire",
  "EventDispatch",
  "FireIdleCallback",
  "RunMicrotasks",
  "v8.callFunction",
]);
const COUNTED_PHASES = new Set(["X", "I", "i", "B"]);

function tally(map, key, durUs) {
  const c = map.get(key) ?? { count: 0, durMs: 0 };
  c.count += 1;
  c.durMs += (durUs ?? 0) / 1000;
  map.set(key, c);
}

function traceNames(events) {
  const threads = new Map();
  const processes = new Map();
  for (const ev of events) {
    if (ev.ph !== "M") continue;
    if (ev.name === "thread_name") threads.set(`${ev.pid}:${ev.tid}`, ev.args.name);
    if (ev.name === "process_name") processes.set(ev.pid, ev.args.name);
  }
  return { threads, processes };
}

function timerInstalls(events, mapper) {
  const installs = new Map();
  for (const ev of events) {
    if (ev.name !== "TimerInstall") continue;
    const data = ev.args?.data ?? {};
    installs.set(data.timerId, {
      timeout: data.timeout,
      singleShot: data.singleShot,
      stack: (data.stackTrace ?? []).slice(0, 4).map((f) => where(mapper, traceFrame(f))),
    });
  }
  return installs;
}

/** Trace events carry 1-based lines and columns; CDP call frames are 0-based. */
function traceFrame(data) {
  return {
    url: data.url,
    functionName: data.functionName,
    lineNumber: Math.max(0, (data.lineNumber ?? 1) - 1),
    columnNumber: Math.max(0, (data.columnNumber ?? 1) - 1),
  };
}

function triggerLabel(trigger, installs) {
  if (!trigger) return "task";
  if (trigger.name === "EventDispatch") return `event ${trigger.args?.data?.type ?? ""}`;
  if (trigger.name !== "TimerFire") return trigger.name;
  const install = installs.get(trigger.args?.data?.timerId);
  if (!install) return "timer";
  return `timer ${install.timeout} ms${install.singleShot ? "" : " (interval)"}`;
}

/** JS callbacks on one renderer main thread, keyed by what fired them and where they live. */
function threadCallbacks(threadEvents, { mapper, installs, into }) {
  const open = [];
  for (const ev of threadEvents) {
    while (open.length && open.at(-1).ts + (open.at(-1).dur ?? 0) <= ev.ts) open.pop();
    if (ev.name === "FunctionCall") {
      const trigger = open.toReversed().find((o) => CALLBACK_TRIGGERS.has(o.name));
      const data = ev.args?.data ?? {};
      const frame = traceFrame(data);
      tally(into, `${triggerLabel(trigger, installs)} → ${where(mapper, frame)}`, ev.dur);
    }
    open.push(ev);
  }
}

export function summarizeTrace(events, mapper, seconds) {
  const { threads, processes } = traceNames(events);
  const installs = timerInstalls(events, mapper);
  const counts = new Map();
  const rendererMain = new Map();
  for (const ev of events) {
    if (!COUNTED_PHASES.has(ev.ph)) continue;
    const proc = processes.get(ev.pid) ?? String(ev.pid);
    const thread = threads.get(`${ev.pid}:${ev.tid}`) ?? ev.tid;
    tally(counts, `${proc} / ${thread} / ${ev.name}`, ev.dur);
    if (proc === "Renderer" && thread === "CrRendererMain") tally(rendererMain, ev.name, ev.dur);
  }
  const callbacks = new Map();
  for (const [key, name] of threads) {
    if (name !== "CrRendererMain") continue;
    const threadEvents = events
      .filter((ev) => `${ev.pid}:${ev.tid}` === key && ev.ph === "X")
      .sort((a, b) => a.ts - b.ts);
    threadCallbacks(threadEvents, { mapper, installs, into: callbacks });
  }
  const list = (map, n) =>
    [...map.entries()]
      .map(([name, v]) => ({ name, perSecond: v.count / seconds, msPerSecond: v.durMs / seconds }))
      .sort((a, b) => b.msPerSecond - a.msPerSecond || b.perSecond - a.perSecond)
      .slice(0, n);
  return {
    seconds,
    eventCount: events.length,
    busiest: list(counts, 40),
    // Every event name on the renderer main thread (nested events overlap).
    rendererMain: list(rendererMain, 80),
    callbacks: list(callbacks, 30),
  };
}

function frameType(payload) {
  if (typeof payload !== "string" || !payload.startsWith("{")) return "(binary)";
  try {
    const msg = JSON.parse(payload);
    const inner = msg.message ?? msg.payload ?? msg;
    const type = String(inner.type ?? inner.method ?? msg.type ?? "(untyped)");
    // agent_stream: split by event, and timeline item kind, to compare what a stream sends.
    const event = inner.payload?.event;
    if (type !== "agent_stream" || !event) return type;
    const item = event.item?.type ? `/${event.item.type}` : "";
    return `${type}:${event.type ?? "?"}${item}`;
  } catch {
    return "(unparsed)";
  }
}

/** WebSocket frames the renderer sends and receives, per message type, over `seconds`. */
export async function webSocketTraffic(cdp, { seconds = 60 } = {}) {
  const sent = new Map();
  const received = new Map();
  const count = (map, params) => {
    const type = frameType(params.response?.payloadData);
    const c = map.get(type) ?? { count: 0, bytes: 0, samples: [] };
    c.count += 1;
    c.bytes += params.response?.payloadData?.length ?? 0;
    // Two frames of each type (the 10th and 11th, past any burst at the start), trimmed.
    if (c.count === 10 || c.count === 11)
      c.samples.push(String(params.response?.payloadData ?? "").slice(0, 1200));
    map.set(type, c);
  };
  const onSent = (params) => count(sent, params);
  const onReceived = (params) => count(received, params);
  cdp.on("Network.webSocketFrameSent", onSent);
  cdp.on("Network.webSocketFrameReceived", onReceived);
  await cdp.send("Network.enable");
  await delay(seconds * 1000);
  cdp.off("Network.webSocketFrameSent", onSent);
  cdp.off("Network.webSocketFrameReceived", onReceived);
  await cdp.send("Network.disable");
  const list = (map) =>
    [...map.entries()]
      .map(([type, v]) => ({
        type,
        perMinute: (v.count * 60) / seconds,
        kbPerMinute: (v.bytes * 60) / seconds / 1024,
        samples: v.samples,
      }))
      .sort((a, b) => b.perMinute - a.perMinute);
  return { seconds, sent: list(sent), received: list(received) };
}

export async function runningAnimations(page) {
  return await page.evaluate(() => {
    const describe = (el) => {
      if (!el || !(el instanceof Element)) return String(el);
      const id = el.getAttribute("data-testid") ?? el.id;
      const cls =
        typeof el.className === "string" ? el.className.split(" ").slice(0, 2).join(".") : "";
      return `${el.tagName.toLowerCase()}${id ? `#${id}` : ""}${cls ? `.${cls}` : ""}`;
    };
    return document.getAnimations().map((a) => ({
      type: a.constructor.name,
      name: a.animationName ?? a.id ?? "",
      playState: a.playState,
      iterations: a.effect?.getTiming?.().iterations ?? null,
      durationMs: a.effect?.getTiming?.().duration ?? null,
      target: describe(a.effect?.target),
    }));
  });
}

// ---------------------------------------------------------------------------------------------
// CPU profile (sampling profiler over one phase)

export async function startCpuProfile(cdp, { intervalUs = 500 } = {}) {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: intervalUs });
  await cdp.send("Profiler.start");
}

/** Stops the profiler, writes the `.cpuprofile` (open it in DevTools) and summarises it. */
export async function stopCpuProfile(cdp, mapper, file, { top = 40 } = {}) {
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.send("Profiler.disable");
  if (file) writeFileSync(file, JSON.stringify(profile));
  return { ...summarizeCpuProfile(profile, mapper, { top }), cpuProfile: file ?? null };
}

/**
 * Self time per function and per module, and inclusive time per function (each function
 * counted once per sample, so recursion does not double it), in ms.
 */
export function summarizeCpuProfile(profile, mapper, { top = 40 } = {}) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parent.set(child, node.id);
  }
  const labels = new Map();
  const labelOf = (node) => {
    let label = labels.get(node.id);
    if (label === undefined) {
      const frame = node.callFrame;
      const name = frame.functionName || "(anonymous)";
      label = frame.url ? `${name} @ ${where(mapper, frame)}` : name;
      labels.set(node.id, label);
    }
    return label;
  };
  const self = new Map();
  const modules = new Map();
  const inclusive = new Map();
  let totalUs = 0;
  let idleUs = 0;
  for (let i = 0; i < profile.samples.length; i += 1) {
    const dt = profile.timeDeltas[i + 1] ?? 0;
    const node = byId.get(profile.samples[i]);
    if (!node) continue;
    totalUs += dt;
    const label = labelOf(node);
    if (label === "(idle)") idleUs += dt;
    self.set(label, (self.get(label) ?? 0) + dt);
    const loc = node.callFrame.url ? where(mapper, node.callFrame) : label;
    const mod = node.callFrame.url ? moduleOf(loc) : label;
    modules.set(mod, (modules.get(mod) ?? 0) + dt);
    const seen = new Set();
    for (let id = node.id; id !== undefined; id = parent.get(id)) {
      const l = labelOf(byId.get(id));
      if (seen.has(l)) continue;
      seen.add(l);
      inclusive.set(l, (inclusive.get(l) ?? 0) + dt);
    }
  }
  const list = (map) =>
    [...map.entries()]
      .map(([name, us]) => ({ name, ms: Math.round(us / 100) / 10 }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, top);
  return {
    totalMs: Math.round(totalUs / 1000),
    busyMs: Math.round((totalUs - idleUs) / 1000),
    self: list(self),
    modules: list(modules),
    inclusive: list(inclusive),
  };
}

/** Full profile pass; writes the heap snapshot next to the results. */
export async function profileRenderer({ page, outDir, label, appDistDir, phase }) {
  const cdp = await page.context().newCDPSession(page);
  const mapper = await createSourceMapper(appDistDir);
  const trace = await traceIdle(cdp, mapper, { seconds: 10 });
  const traffic = await webSocketTraffic(cdp, { seconds: 60 });
  const animations = await runningAnimations(page);
  const file = path.join(outDir, `${label}-${phase}.heapsnapshot`);
  await takeHeapSnapshot(cdp, file);
  const heap = analyzeHeapSnapshot(file);
  await cdp.detach();
  return { phase, trace, traffic, animations, heap, heapSnapshot: file };
}

/** Minimal CDP client over a V8 inspector WebSocket (the Electron main process). */
export async function connectInspector(url) {
  const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 1024 * 1024 * 1024 });
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.id !== undefined) {
      const call = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) call?.reject(new Error(msg.error.message));
      else call?.resolve(msg.result);
      return;
    }
    for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
  });
  return {
    send(method, params = {}) {
      nextId += 1;
      const id = nextId;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(fn);
    },
    off(method, fn) {
      listeners.get(method)?.delete(fn);
    },
    detach() {
      ws.close();
    },
  };
}

/**
 * Heap snapshot of a Node process through its inspector: the Electron main process (guard
 * `/inspector`) or the daemon (SIGUSR1, see bench.mjs).
 */
export async function profileMainProcess({ inspectorUrl, outDir, label, phase, process = "main" }) {
  const cdp = await connectInspector(inspectorUrl);
  try {
    const usage = await cdp.send("Runtime.getHeapUsage");
    const file = path.join(outDir, `${label}-${process}-${phase}.heapsnapshot`);
    await takeHeapSnapshot(cdp, file);
    return {
      phase,
      usedMb: usage.usedSize / MB,
      totalMb: usage.totalSize / MB,
      heap: analyzeHeapSnapshot(file),
      heapSnapshot: file,
    };
  } finally {
    cdp.detach();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // node scripts/perf/profile.mjs <file.heapsnapshot>
  const result = analyzeHeapSnapshot(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
}
