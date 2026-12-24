import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { WaitForFinishResult } from "@jagentdesk/client/internal/daemon-client";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { HostDirectory, HostSummary } from "@jagentdesk/protocol/hosts";
import { HostObservationError, type HostObservation } from "../host-operations/index.js";
import { buildStoredAgentPayload } from "../agent-projections.js";
import type { AgentStreamEvent } from "../agent-sdk-types.js";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import {
  createJsonRemoteAgentCallStore,
  createRemoteAgentCalls,
  MAX_REMOTE_CALLS_PER_CALLER,
  type RemoteAgentCalls,
} from "./index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
type Handler = Parameters<HostObservation["observe"]>[1];

function snapshot(status: "idle" | "running" | "closed" | "error"): AgentSnapshotPayload {
  return buildStoredAgentPayload(
    {
      id: "target",
      provider: "codex",
      cwd: "/tmp",
      title: "Old agent on B",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      labels: {},
      lastStatus: status,
    },
    ["codex"],
    (_provider, own) => own ?? {},
  );
}
function settled(status: "idle" | "error" | "permission" = "idle"): WaitForFinishResult {
  return {
    status,
    final: snapshot(status === "error" ? "error" : "idle"),
    lastMessage: "done",
    error: null,
  };
}

/** A destination host: the test drives its stream events and the answers to `wait`. */
class Destination {
  handlers = new Set<Handler>();
  errors = new Set<(error: unknown) => void>();
  waits: Array<ReturnType<typeof deferred<WaitForFinishResult>>> = [];
  opens = 0;
  host: HostObservation = {
    wait: async (_agentId, signal) => {
      const answer = deferred<WaitForFinishResult>();
      signal.addEventListener("abort", () => answer.reject(signal.reason), { once: true });
      this.waits.push(answer);
      return answer.promise;
    },
    observe: async (_agentId, handler, signal, onError) => {
      this.opens++;
      this.handlers.add(handler);
      this.errors.add(onError);
      const stop = () => {
        this.handlers.delete(handler);
        this.errors.delete(onError);
        this.waits = [];
      };
      signal.addEventListener("abort", stop, { once: true });
      return async () => stop();
    },
  };
  emit(status: "idle" | "running", event?: AgentStreamEvent) {
    for (const handler of Array.from(this.handlers)) handler(snapshot(status), event);
  }
  answer(result: WaitForFinishResult) {
    this.waits.shift()!.resolve(result);
  }
  drop(reason: HostObservationError["reason"] = "unreachable") {
    for (const onError of Array.from(this.errors)) onError(new HostObservationError(reason));
  }
}

function hostRow(patch: Partial<HostSummary> = {}): HostSummary {
  return {
    registrationId: "hst_b",
    serverId: "srv-b",
    label: "Build B",
    source: { id: "owner", key: "owner" },
    metadata: {},
    enabled: true,
    status: "connected",
    targetDescription: "local",
    lastOnlineAt: null,
    nextRetryAt: null,
    error: null,
    ...patch,
  } as HostSummary;
}

const homes: string[] = [];
const services: RemoteAgentCalls[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function scenario(options: { home?: string; callers?: Set<string> } = {}) {
  const home = options.home ?? (await mkdtemp(join(tmpdir(), "remote-calls-")));
  if (!options.home) homes.push(home);
  const destination = new Destination();
  const callers = options.callers ?? new Set(["caller"]);
  let directory: HostDirectory = { self: { serverId: "srv-a", label: "A" }, hosts: [hostRow()] };
  const hostListeners = new Set<() => void>();
  const service = createRemoteAgentCalls({
    store: createJsonRemoteAgentCallStore(home, createTestLogger()),
    scope: {
      use: (_serverId, action) => action(destination.host),
    },
    directory: async () => directory,
    onHostsChanged: (listener) => {
      hostListeners.add(listener);
      return () => hostListeners.delete(listener);
    },
    callerExists: async (agentId) => callers.has(agentId),
    logger: createTestLogger(),
    retryDelayMs: 1,
    settleQuietMs: 20,
    confirmFailureMs: 20,
  });
  services.push(service);
  await service.start();
  const changes: string[][] = [];
  service.observe("caller", (calls) => changes.push(calls.map((call) => call.status)));
  return {
    home,
    destination,
    service,
    changes,
    callers,
    setHost(row: HostSummary | null) {
      directory = { ...directory, hosts: row ? [row] : [] };
      for (const listener of hostListeners) listener();
    },
  };
}
const call = {
  callerAgentId: "caller",
  serverId: "srv-b",
  agentId: "target",
  kind: "prompt" as const,
  title: "Old agent on B",
};
async function statusOf(service: RemoteAgentCalls) {
  return (await service.list("caller"))?.map((entry) => entry.status);
}

test("an observed turn goes running to finished, with one entry per target", async () => {
  const { service, destination, home } = await scenario();
  const first = await service.begin(call);
  expect(await service.list("caller")).toEqual([]);
  first.accept();
  expect(await service.list("caller")).toEqual([
    expect.objectContaining({
      serverId: "srv-b",
      hostLabel: "Build B",
      agentId: "target",
      title: "Old agent on B",
      kind: "prompt",
      status: "running",
    }),
  ]);
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.emit("idle", { type: "turn_completed", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);

  const second = await service.begin(call);
  second.accept();
  expect(await statusOf(service)).toEqual(["running"]);
  const disk = await readFile(join(home, "remote-agent-calls.json"), "utf8");
  expect(JSON.parse(disk)).toHaveLength(1);
  expect((await stat(join(home, "remote-agent-calls.json"))).mode & 0o777).toBe(0o600);
});

test("a turn that ended unseen is idle, never finished", async () => {
  const { service, destination } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["idle"]);
});

test("a canceled turn is failed", async () => {
  const { service, destination } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer(settled());
  destination.emit("idle", { type: "turn_canceled", provider: "codex", reason: "user" });
  // The host is asked once more before the turn counts as failed.
  await expect.poll(() => destination.waits.length).toBe(1);
  expect(await statusOf(service)).toEqual(["running"]);
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["failed"]);
});

test("a turn ended by a host that then drops the link is host unavailable, not failed", async () => {
  const { service, destination } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer({ ...settled(), final: snapshot("closed") });
  await expect.poll(() => destination.waits.length).toBe(1);
  for (let failure = 0; failure < 3; failure++) {
    destination.drop("unreachable");
    if (failure < 2) await expect.poll(() => destination.opens).toBe(failure + 2);
  }
  await expect.poll(() => statusOf(service)).toEqual(["host_unavailable"]);
});

test("a permission request shows, and the turn is observed to its end after it", async () => {
  const { service, destination } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer(settled("permission"));
  await expect.poll(() => statusOf(service)).toEqual(["needs_permission"]);
  destination.emit("running", {
    type: "permission_resolved",
    provider: "codex",
    requestId: "p1",
    resolution: { behavior: "allow" },
  } as AgentStreamEvent);
  await expect.poll(() => statusOf(service)).toEqual(["running"]);
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("idle", { type: "turn_completed", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);
});

test("a definite rejection leaves the previous entry and file exactly as they were", async () => {
  const { service, destination, home } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);
  const before = await service.list("caller");
  const disk = await readFile(join(home, "remote-agent-calls.json"), "utf8");

  const rejected = await service.begin({ ...call, kind: "prompt" });
  await rejected.reject();
  expect(await service.list("caller")).toEqual(before);
  expect(await readFile(join(home, "remote-agent-calls.json"), "utf8")).toBe(disk);

  const fresh = await service.begin({ ...call, agentId: "other" });
  await fresh.reject();
  expect(await service.list("caller")).toEqual(before);
});

test("three failed observations make the entry host unavailable; connecting does not count", async () => {
  const { service, destination, setHost } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.drop("unreachable");
  await expect.poll(() => destination.opens).toBe(2);
  await expect.poll(() => destination.waits.length).toBe(1);
  // A link that is connecting waits for the next host change instead of retrying on a timer.
  setHost(hostRow({ status: "connecting" }));
  destination.drop("connecting");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(destination.opens).toBe(2);
  setHost(hostRow({ status: "connecting" }));
  await expect.poll(() => destination.opens).toBe(3);
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.drop("unreachable");
  await expect.poll(() => destination.opens).toBe(4);
  await expect.poll(() => destination.waits.length).toBe(1);
  expect(await statusOf(service)).toEqual(["running"]);
  destination.drop("unreachable");
  await expect.poll(() => statusOf(service)).toEqual(["host_unavailable"]);

  // The host is back: the entry is observed again and its status corrected.
  setHost(hostRow());
  await expect.poll(() => destination.opens).toBe(5);
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  await expect.poll(() => statusOf(service)).toEqual(["running"]);
  destination.emit("idle", { type: "turn_completed", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);
});

test("removing or disabling the host marks unresolved entries at once and keeps results", async () => {
  const { service, destination, setHost } = await scenario();
  (await service.begin(call)).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);
  (await service.begin({ ...call, agentId: "second" })).accept();
  setHost(hostRow({ enabled: false, status: "disabled" }));
  await expect.poll(() => statusOf(service)).toEqual(["finished", "host_unavailable"]);
  setHost(null);
  expect(await statusOf(service)).toEqual(["finished", "host_unavailable"]);
});

test("entries survive a restart and are observed again; deleting the caller removes them", async () => {
  const first = await scenario();
  (await first.service.begin(call)).accept();
  await expect.poll(() => first.destination.waits.length).toBe(1);
  await first.service.close();
  services.splice(services.indexOf(first.service), 1);

  const second = await scenario({ home: first.home });
  expect(await statusOf(second.service)).toEqual(["running"]);
  await expect.poll(() => second.destination.waits.length).toBe(1);
  second.destination.answer(settled());
  await expect.poll(() => statusOf(second.service)).toEqual(["idle"]);
  await second.service.removeCaller("caller");
  expect(await second.service.list("caller")).toEqual([]);
  expect(JSON.parse(await readFile(join(first.home, "remote-agent-calls.json"), "utf8"))).toEqual(
    [],
  );
  second.callers.delete("caller");
  expect(await second.service.list("caller")).toBeNull();
});

test("a caller keeps at most 64 entries and loses its oldest finished one first", async () => {
  const { service, destination } = await scenario();
  (await service.begin({ ...call, agentId: "settled" })).accept();
  await expect.poll(() => destination.waits.length).toBe(1);
  destination.emit("running", { type: "turn_started", provider: "codex" });
  destination.answer(settled());
  await expect.poll(() => statusOf(service)).toEqual(["finished"]);
  for (let index = 1; index < MAX_REMOTE_CALLS_PER_CALLER; index++)
    (await service.begin({ ...call, agentId: `agent-${index}` })).accept();
  expect(await service.list("caller")).toHaveLength(MAX_REMOTE_CALLS_PER_CALLER);
  (await service.begin({ ...call, agentId: "one-more" })).accept();
  const listed = (await service.list("caller"))!;
  expect(listed).toHaveLength(MAX_REMOTE_CALLS_PER_CALLER);
  expect(listed.map((entry) => entry.agentId)).not.toContain("settled");
  expect(listed.map((entry) => entry.agentId)).toContain("one-more");
});

test("a damaged file never stops the daemon: readable records stay, the rest is dropped", async () => {
  const home = await mkdtemp(join(tmpdir(), "remote-calls-damaged-"));
  try {
    const store = createJsonRemoteAgentCallStore(home, createTestLogger());
    const file = join(home, "remote-agent-calls.json");
    const record = {
      callerAgentId: "caller",
      serverId: "srv_b",
      hostLabel: "B",
      agentId: "target",
      title: "Old agent on B",
      kind: "prompt" as const,
      status: "finished" as const,
      calledAt_ms: 1,
      updatedAt_ms: 2,
    };
    await writeFile(file, '[{"callerAgentId":');
    expect(await store.load()).toEqual([]);
    await writeFile(file, JSON.stringify([record, { ...record, status: "a-later-status" }]));
    expect(await store.load()).toEqual([record]);
    await writeFile(file, '{"records":[]}');
    expect(await store.load()).toEqual([]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
