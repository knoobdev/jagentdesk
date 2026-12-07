import { describe, afterEach, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import {
  DaemonClient,
  DaemonConnectionError,
  type DaemonClientTrace,
  type DaemonTransport,
  type Logger,
} from "./daemon-client";
import { CLIENT_CAPS } from "@jagentdesk/protocol/client-capabilities";
import { BROWSER_AUTOMATION_COMMAND_NAMES } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import {
  decodeFileTransferFrame,
  encodeFileTransferFrame,
  FileTransferOpcode,
} from "@jagentdesk/protocol/binary-frames/index";
import {
  asUint8Array,
  decodeTerminalResizePayload,
  decodeTerminalStreamFrame,
  encodeTerminalSnapshotPayload,
  encodeTerminalStreamFrame,
  TerminalStreamOpcode,
} from "@jagentdesk/protocol/terminal-stream-protocol";

expectTypeOf<"getGitDiff" extends keyof DaemonClient ? true : false>().toEqualTypeOf<false>();

expectTypeOf<
  "getHighlightedDiff" extends keyof DaemonClient ? true : false
>().toEqualTypeOf<false>();

expectTypeOf<
  "exploreFileSystem" extends keyof DaemonClient ? true : false
>().toEqualTypeOf<false>();

function createMockLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

interface TraceRecord {
  phase: "begin" | "end";
  name?: string;
  args?: Record<string, string>;
}

function createTraceRecorder(): { trace: DaemonClientTrace; records: TraceRecord[] } {
  const records: TraceRecord[] = [];
  return {
    trace: {
      isEnabled: () => true,
      beginSection: (name, args) => records.push({ phase: "begin", name, args }),
      endSection: () => records.push({ phase: "end" }),
    },
    records,
  };
}

function createMockTransport() {
  const sent: Array<string | Uint8Array | ArrayBuffer> = [];

  let onMessage: (data: unknown) => void = () => {};
  let onOpen: () => void = () => {};
  let onClose: (_event?: unknown) => void = () => {};
  let onError: (_event?: unknown) => void = () => {};
  let serverInfoOrdinal = 1;

  const transport: DaemonTransport = {
    send: (data) => {
      sent.push(data);
      if (typeof data !== "string") {
        return;
      }
      const frame = JSON.parse(data) as { type?: string };
      if (frame.type === "ping") {
        onMessage(JSON.stringify({ type: "pong" }));
      }
    },
    close: () => {},
    onMessage: (handler) => {
      onMessage = handler;
      return () => {};
    },
    onOpen: (handler) => {
      onOpen = handler;
      return () => {};
    },
    onClose: (handler) => {
      onClose = handler;
      return () => {};
    },
    onError: (handler) => {
      onError = handler;
      return () => {};
    },
  };

  return {
    transport,
    sent,
    triggerOpen: (options?: { preserveSent?: boolean; features?: Record<string, unknown> }) => {
      onOpen();
      if (!options?.preserveSent) {
        // Ignore HELLO handshake payloads in assertions.
        sent.length = 0;
      }
      onMessage(
        JSON.stringify({
          type: "session",
          message: {
            type: "status",
            payload: {
              status: "server_info",
              serverId: `srv_test_${serverInfoOrdinal++}`,
              hostname: null,
              version: null,
              ...(options?.features ? { features: options.features } : {}),
            },
          },
        }),
      );
    },
    triggerClose: (event?: unknown) => onClose(event),
    triggerError: (event?: unknown) => onError(event),
    triggerMessage: (data: unknown) => onMessage(data),
  };
}

function wrapSessionMessage(message: unknown): string {
  return JSON.stringify({
    type: "session",
    message,
  });
}

function assertStr(data: string | Uint8Array | ArrayBuffer | undefined): string {
  if (typeof data !== "string") throw new Error("Expected string frame");
  return data;
}

function assertUint8Array(data: string | Uint8Array | ArrayBuffer | undefined): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new Error("Expected binary frame");
}

function parseSentFrame(
  data: string | Uint8Array | ArrayBuffer | undefined,
): Record<string, unknown> {
  return z
    .object({
      type: z.literal("session"),
      message: z.record(z.string(), z.unknown()),
    })
    .parse(JSON.parse(assertStr(data))).message;
}

function respondToScheduleRequest(
  mock: ReturnType<typeof createMockTransport>,
  request: Record<string, unknown>,
): void {
  const responseType =
    request.type === "schedule/create" ? "schedule/create/response" : "schedule/update/response";

  mock.triggerMessage(
    wrapSessionMessage({
      type: responseType,
      payload: {
        requestId: request.requestId,
        schedule: null,
        error: null,
      },
    }),
  );
}

const clients: DaemonClient[] = [];

afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()));
  clients.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("traces WebSocket frames, message types, and JSON parse duration", async () => {
  const mock = createMockTransport();
  const recorder = createTraceRecorder();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "trace_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
    trace: recorder.trace,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen({ preserveSent: true });
  await connectPromise;

  expect(recorder.records).toEqual([
    {
      phase: "begin",
      name: "jagentdesk.ws.message.outbound",
      args: { envelopeType: "hello", messageType: "hello" },
    },
    { phase: "end" },
    {
      phase: "begin",
      name: "jagentdesk.ws.frame.outbound",
      args: { kind: "text", size: expect.any(String) },
    },
    { phase: "end" },
    {
      phase: "begin",
      name: "jagentdesk.ws.frame.inbound",
      args: { kind: "text", size: expect.any(String) },
    },
    {
      phase: "begin",
      name: "jagentdesk.ws.json.parse",
      args: { size: expect.any(String) },
    },
    { phase: "end" },
    {
      phase: "begin",
      name: "jagentdesk.ws.message.inbound",
      args: { envelopeType: "session", messageType: "status" },
    },
    { phase: "end" },
    { phase: "end" },
  ]);
});

test("does not infer browser automation capabilities from Electron runtime", async () => {
  vi.stubGlobal("navigator", {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) JAgentDesk/0.1.89 Chrome/146 Electron/41.2.0 Safari/537.36",
  });
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "electron_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen({ preserveSent: true });
  await connectPromise;

  const hello = z
    .object({
      type: z.literal("hello"),
      capabilities: z.record(z.unknown()),
    })
    .parse(JSON.parse(assertStr(mock.sent[0])));
  expect(hello.capabilities[CLIENT_CAPS.browserHost]).toBeUndefined();
  expect(hello.capabilities[CLIENT_CAPS.selectiveAgentTimeline]).toBeUndefined();
});

test("advertises consumer-provided browser automation capabilities", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "browser_capability_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
    capabilities: {
      [CLIENT_CAPS.browserHost]: {
        supportedCommands: [...BROWSER_AUTOMATION_COMMAND_NAMES],
        hostKind: "desktop app",
      },
    },
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen({ preserveSent: true });
  await connectPromise;

  const hello = z
    .object({
      type: z.literal("hello"),
      capabilities: z.record(z.unknown()),
    })
    .parse(JSON.parse(assertStr(mock.sent[0])));
  expect(hello.capabilities[CLIENT_CAPS.browserHost]).toEqual({
    supportedCommands: [...BROWSER_AUTOMATION_COMMAND_NAMES],
    hostKind: "desktop app",
  });
});

test("dockerList targets an SSH server's Docker when given serverId", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "docker_list_server_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const remote = client.dockerList({ serverId: "srv_docker", requestId: "req_remote" });
  const local = client.dockerList({ requestId: "req_local" });
  const sent = mock.sent.map((frame) => JSON.parse(assertStr(frame)).message);
  expect(sent).toEqual([
    { type: "docker/list", serverId: "srv_docker", requestId: "req_remote" },
    { type: "docker/list", requestId: "req_local" },
  ]);

  for (const requestId of ["req_remote", "req_local"]) {
    mock.triggerMessage(
      wrapSessionMessage({
        type: "docker/list/response",
        payload: { requestId, error: null, available: true, containers: [], images: [] },
      }),
    );
  }
  await expect(remote).resolves.toEqual({
    requestId: "req_remote",
    error: null,
    available: true,
    containers: [],
    images: [],
  });
  await expect(local).resolves.toMatchObject({ requestId: "req_local", available: true });
});

test("Hub management requires daemon support before dispatching requests", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "hub_feature_gate_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  mock.triggerOpen();
  await connecting;

  await expect(client.getHubStatus()).rejects.toThrow(
    "Update the host to use Hub relationship management.",
  );
  expect(mock.sent).toEqual([]);
});

test("sets the complete viewed timeline subscription only when the daemon supports it", async () => {
  const supportedTransport = createMockTransport();
  const supportedClient = new DaemonClient({
    url: "ws://test",
    clientId: "timeline_supported",
    transportFactory: () => supportedTransport.transport,
    reconnect: { enabled: false },
  });
  const legacyTransport = createMockTransport();
  const legacyClient = new DaemonClient({
    url: "ws://test",
    clientId: "timeline_legacy",
    transportFactory: () => legacyTransport.transport,
    reconnect: { enabled: false },
  });
  clients.push(supportedClient, legacyClient);

  const supportedConnect = supportedClient.connect();
  supportedTransport.triggerOpen({ features: { selectiveAgentTimeline: true } });
  await supportedConnect;
  const legacyConnect = legacyClient.connect();
  legacyTransport.triggerOpen();
  await legacyConnect;

  expect(supportedClient.getLastServerInfoMessage()?.features).toEqual({
    selectiveAgentTimeline: true,
  });

  const setPromise = supportedClient.setAgentTimelineSubscription(["agent-b", "agent-a"]);
  await Promise.resolve();
  const request = parseSentFrame(supportedTransport.sent[0]);
  supportedTransport.triggerMessage(
    wrapSessionMessage({
      type: "agent.timeline.set_subscription.response",
      payload: {
        requestId: request.requestId,
        agentIds: ["agent-a", "agent-b"],
      },
    }),
  );
  await setPromise;
  await legacyClient.setAgentTimelineSubscription(["agent-a"]);

  expect({ request, legacyFrames: legacyTransport.sent }).toEqual({
    request: {
      type: "agent.timeline.set_subscription.request",
      requestId: expect.any(String),
      agentIds: ["agent-a", "agent-b"],
    },
    legacyFrames: [],
  });
});

test("normalizes legacy and dedicated agent attention notifications", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "attention_normalization",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connect = client.connect();
  mock.triggerOpen();
  await connect;
  const notifications: unknown[] = [];
  client.onAgentAttentionRequired((notification) => notifications.push(notification));
  const payload = {
    agentId: "agent-a",
    reason: "finished",
    timestamp: "2026-07-12T00:00:00.000Z",
    shouldNotify: true,
  } as const;

  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent_stream",
      payload: {
        agentId: payload.agentId,
        timestamp: payload.timestamp,
        event: { type: "attention_required", provider: "codex", ...payload },
      },
    }),
  );
  mock.triggerMessage(wrapSessionMessage({ type: "agent_attention_required", payload }));

  expect(notifications).toEqual([payload, payload]);
});

const noopLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

type PongMode = { kind: "answer"; delayMs: number } | { kind: "silent" };

class FakeDaemon {
  private onMessage: (data: unknown) => void = () => {};
  private onOpen: () => void = () => {};
  private onClose: (event?: unknown) => void = () => {};
  private onError: (event?: unknown) => void = () => {};
  private pongMode: PongMode = { kind: "answer", delayMs: 0 };
  private withheldPongs = 0;
  private pingsSentAt: number[] = [];
  private closeEvents: Array<{ code?: number; reason?: string }> = [];

  readonly transport: DaemonTransport = {
    send: (data) => {
      if (typeof data !== "string") {
        return;
      }
      const frame = JSON.parse(data) as { type?: string };
      if (frame.type !== "ping") {
        return;
      }
      this.pingsSentAt.push(performance.now());
      if (this.withheldPongs > 0) {
        this.withheldPongs -= 1;
        return;
      }
      if (this.pongMode.kind === "silent") {
        return;
      }
      if (this.pongMode.delayMs === 0) {
        this.onMessage(JSON.stringify({ type: "pong" }));
        return;
      }
      setTimeout(() => {
        this.onMessage(JSON.stringify({ type: "pong" }));
      }, this.pongMode.delayMs);
    },
    close: (code?: number, reason?: string) => {
      this.closeEvents.push({ code, reason });
    },
    onMessage: (handler) => {
      this.onMessage = handler;
      return () => {};
    },
    onOpen: (handler) => {
      this.onOpen = handler;
      return () => {};
    },
    onClose: (handler) => {
      this.onClose = handler;
      return () => {};
    },
    onError: (handler) => {
      this.onError = handler;
      return () => {};
    },
  };

  finishTransfer(): void {
    // Four MiB of JSON whitespace precedes this valid application message.
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        type: "session",
        message: {
          type: "status",
          payload: {
            status: "server_info",
            serverId: "srv_heartbeat_test",
            features: { binaryChunkingV1: true },
            hostname: null,
            version: null,
          },
        },
      }),
    );
    const frame = new Uint8Array(bytes.length + 4);
    frame.set([0x31, 1, 0, 2]);
    frame.set(bytes, 4);
    this.onMessage(frame);
    this.onMessage(JSON.stringify({ type: "pong" }));
    this.daemonAnswersPingsAfter("fast");
  }

  receiveChunk(start: boolean): void {
    const frame = new Uint8Array(1024 * 1024 + 4);
    frame.set([0x31, 1, 0, start ? 1 : 0]);
    frame.fill(32, 4);
    this.onMessage(frame);
  }

  openConnection(): void {
    this.onOpen();
    this.onMessage(
      JSON.stringify({
        type: "session",
        message: {
          type: "status",
          payload: {
            status: "server_info",
            serverId: "srv_heartbeat_test",
            features: { binaryChunkingV1: true },
            hostname: null,
            version: null,
          },
        },
      }),
    );
  }

  daemonAnswersPingsAfter(delay: "fast" | `${number}s`): void {
    this.pongMode = {
      kind: "answer",
      delayMs: delay === "fast" ? 0 : Number.parseFloat(delay) * 1000,
    };
  }

  daemonGoesSilent(): void {
    this.pongMode = { kind: "silent" };
  }

  daemonWithholdsNextPongThenAnswersFast(): void {
    this.withheldPongs += 1;
    this.daemonAnswersPingsAfter("fast");
  }

  daemonClosesWith(reason: string): void {
    this.onClose({ reason });
  }

  daemonSendsPong(): void {
    this.onMessage(JSON.stringify({ type: "pong" }));
  }

  triggerError(event?: unknown): void {
    this.onError(event);
  }

  pingTimestamps(): string[] {
    return this.pingsSentAt.map((timestamp) => `${timestamp / 1000}s`);
  }

  teardownCount(): number {
    return this.closeEvents.filter((event) => event.reason === "Liveness check timed out").length;
  }

  closesFromClient(): Array<{ code?: number; reason?: string }> {
    return this.closeEvents;
  }
}

class DaemonClientSession {
  private readonly daemon = new FakeDaemon();
  private readonly client: DaemonClient;

  constructor(options: { livenessHeartbeat?: boolean } = {}) {
    this.client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_heartbeat_test",
      logger: noopLogger,
      reconnect: { enabled: false },
      transportFactory: () => this.daemon.transport,
      ...options,
    });
    clients.push(this.client);
  }

  async connect(): Promise<void> {
    const connection = this.client.connect();
    this.daemon.openConnection();
    await connection;
  }

  async advance(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  daemonAnswersPingsAfter(delay: "fast" | `${number}s`): void {
    this.daemon.daemonAnswersPingsAfter(delay);
  }

  daemonGoesSilent(): void {
    this.daemon.daemonGoesSilent();
  }

  daemonWithholdsNextPongThenAnswersFast(): void {
    this.daemon.daemonWithholdsNextPongThenAnswersFast();
  }

  daemonClosesWith(reason: string): void {
    this.daemon.daemonClosesWith(reason);
  }

  pingTimestamps(): string[] {
    return this.daemon.pingTimestamps();
  }

  state(): ReturnType<DaemonClient["getConnectionState"]> {
    return this.client.getConnectionState();
  }

  lastError(): string | null {
    return this.client.lastError;
  }

  teardownCount(): number {
    return this.daemon.teardownCount();
  }

  closesFromClient(): Array<{ code?: number; reason?: string }> {
    return this.daemon.closesFromClient();
  }

  lastLivenessRttMs(): number | null {
    return this.client.getLastLivenessRttMs();
  }

  measureLatency(input: { timeoutMs: number }): Promise<number> {
    return this.client.measureLatency(input);
  }
}

function useHeartbeatClock(): void {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
  });
}

test("dedupes in-flight checkout status requests per agentId", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const p1 = client.getCheckoutStatus("/tmp/project");
  const p2 = client.getCheckoutStatus("/tmp/project");

  expect(mock.sent).toHaveLength(1);

  const request = parseSentFrame(mock.sent[0]);

  const response = {
    type: "session",
    message: {
      type: "checkout_status_response",
      payload: {
        cwd: "/tmp/project",
        error: null,
        requestId: request.requestId,
        isGit: false,
        isJAgentDeskOwnedWorktree: false,
        repoRoot: null,
        currentBranch: null,
        isDirty: null,
        baseRef: null,
        aheadBehind: null,
        aheadOfOrigin: null,
        behindOfOrigin: null,
        hasRemote: false,
        remoteUrl: null,
      },
    },
  };

  mock.triggerMessage(JSON.stringify(response));
  const [r1, r2] = await Promise.all([p1, p2]);
  expect(r1).toMatchObject({
    cwd: "/tmp/project",
    requestId: request.requestId,
    isGit: false,
  });
  expect(r2).toMatchObject({
    cwd: "/tmp/project",
    requestId: request.requestId,
    isGit: false,
  });

  // After completion, a new call should issue a new request.
  const p3 = client.getCheckoutStatus("/tmp/project");
  expect(mock.sent).toHaveLength(2);

  const request2 = parseSentFrame(mock.sent[1]);

  mock.triggerMessage(
    JSON.stringify({
      ...response,
      message: {
        ...response.message,
        payload: { ...response.message.payload, requestId: request2.requestId },
      },
    }),
  );

  await expect(p3).resolves.toMatchObject({
    cwd: "/tmp/project",
    requestId: request2.requestId,
    isGit: false,
  });
});

test("passes password as HTTP bearer header and WebSocket subprotocol", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const transportFactory = vi.fn(() => mock.transport);

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    password: "shared-secret",
    logger,
    reconnect: { enabled: false },
    transportFactory,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  expect(transportFactory).toHaveBeenCalledWith({
    url: "ws://test",
    headers: { Authorization: "Bearer shared-secret" },
    protocols: ["jagentdesk.bearer.shared-secret"],
  });
});

test("advertises client capabilities in hello", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
    capabilities: {
      browser_host: {
        supportedCommands: ["list_tabs"],
        hostKind: "desktop app",
      },
    },
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen({ preserveSent: true });
  await connectPromise;

  expect(mock.sent).toHaveLength(1);
  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "hello",
    clientId: "clsk_unit_test",
    clientType: "cli",
    protocolVersion: 1,
    capabilities: {
      agent_active_turn_behaviors: true,
      background_agents: true,
      binary_chunking_v1: true,
      plugin_binary_payloads: true,
      explicit_event_subscriptions: true,
      plugin_timeline_items: true,
      timeline_notifications: true,
      binary_screen_frames: true,
      custom_mode_icons: true,
      project_updates: true,
      provider_subagents: true,
      projected_subagent_timeline: true,
      reasoning_merge_enum: true,
      terminal_chunked_replay: true,
      browser_host: {
        supportedCommands: ["list_tabs"],
        hostKind: "desktop app",
      },
    },
  });
});

test("allows callers to disable default client capabilities", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_capability_override_test",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
    capabilities: {
      [CLIENT_CAPS.projectUpdates]: false,
    },
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen({ preserveSent: true });
  await connectPromise;

  const hello = z
    .object({
      type: z.literal("hello"),
      capabilities: z.record(z.unknown()),
    })
    .parse(JSON.parse(assertStr(mock.sent[0])));
  expect(hello.capabilities[CLIENT_CAPS.projectUpdates]).toBe(false);
});

test("sends new-agent run options when creating schedules", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.scheduleCreate({
    requestId: "request-1",
    prompt: "Run the task",
    cadence: { type: "cron", expression: "* * * * *" },
    target: {
      type: "new-agent",
      config: {
        provider: "claude",
        cwd: "/tmp/project",
        thinkingOptionId: "think-hard",
        archiveOnFinish: false,
        isolation: "worktree",
      },
    },
  });

  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "schedule/create",
    requestId: "request-1",
    prompt: "Run the task",
    cadence: { type: "cron", expression: "* * * * *" },
    target: {
      type: "new-agent",
      config: {
        provider: "claude",
        cwd: "/tmp/project",
        thinkingOptionId: "think-hard",
        archiveOnFinish: false,
        isolation: "worktree",
      },
    },
  });

  respondToScheduleRequest(mock, request);
  await expect(createPromise).resolves.toEqual({
    requestId: "request-1",
    schedule: null,
    error: null,
  });
});

test("sends new-agent run options when updating schedules", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const updatePromise = client.scheduleUpdate({
    id: "schedule-1",
    requestId: "request-1",
    newAgentConfig: {
      thinkingOptionId: "think-hard",
      archiveOnFinish: false,
      isolation: "worktree",
    },
  });

  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "schedule/update",
    requestId: "request-1",
    scheduleId: "schedule-1",
    newAgentConfig: {
      thinkingOptionId: "think-hard",
      archiveOnFinish: false,
      isolation: "worktree",
    },
  });

  respondToScheduleRequest(mock, request);
  await expect(updatePromise).resolves.toEqual({
    requestId: "request-1",
    schedule: null,
    error: null,
  });
});

test("sends typed browser automation execute responses", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  client.sendBrowserAutomationExecuteResponse({
    type: "browser.automation.execute.response",
    payload: {
      requestId: "req-1",
      ok: true,
      result: { command: "list_tabs", tabs: [] },
    },
  });

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "browser.automation.execute.response",
    payload: {
      requestId: "req-1",
      ok: true,
      result: { command: "list_tabs", tabs: [] },
    },
  });
});

test("does not reconnect after close when ensureConnected is called", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;
  expect(client.getConnectionState().status).toBe("connected");

  await client.close();
  expect(client.getConnectionState().status).toBe("disposed");

  client.ensureConnected();
  expect(client.getConnectionState().status).toBe("disposed");
});

test("keeps the transport connected when a session RPC ping times out", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;
  expect(client.getConnectionState().status).toBe("connected");

  await expect(client.ping({ timeoutMs: 1 })).rejects.toThrow("No response to ping after 1ms");

  expect(client.getConnectionState().status).toBe("connected");
});

test("waits for the daemon to acknowledge push token revocation", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_push_revocation",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen({ features: { pushTokenRevocation: true } });
  await connectPromise;

  const revocation = client.unregisterPushToken("ExponentPushToken[test-device]");
  const request = parseSentFrame(mock.sent.at(-1));
  expect(request).toMatchObject({
    type: "push.unregister.request",
    token: "ExponentPushToken[test-device]",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "push.unregister.response",
      payload: { requestId: request.requestId },
    }),
  );

  await revocation;
});

test("registers a push token with or without notification preferences", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_push_preferences",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen({ features: { pushNotificationPreferences: true } });
  await connectPromise;

  client.registerPushToken("ExponentPushToken[legacy-call]");
  expect(parseSentFrame(mock.sent.at(-1))).toEqual({
    type: "register_push_token",
    token: "ExponentPushToken[legacy-call]",
  });

  const preferences = {
    enabled: true,
    events: {
      agentPermission: true,
      agentError: true,
      agentFinished: true,
      terminalNeedsInput: true,
      terminalFinished: false,
    },
    plugins: {
      enabled: true,
      muted: ["review-bot"],
    },
  };
  client.registerPushToken("ExponentPushToken[with-prefs]", preferences);
  expect(parseSentFrame(mock.sent.at(-1))).toEqual({
    type: "register_push_token",
    token: "ExponentPushToken[with-prefs]",
    preferences,
  });
});

test("bounds the wait for push token revocation", async () => {
  useHeartbeatClock();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_push_revocation_timeout",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen({ features: { pushTokenRevocation: true } });
  await connectPromise;

  const revocation = client.unregisterPushToken("ExponentPushToken[test-device]");
  const rejection = expect(revocation).rejects.toThrow(
    "No response to push.unregister.request after 2000ms",
  );
  await vi.advanceTimersByTimeAsync(1_999);
  expect(client.getConnectionState().status).toBe("connected");

  await vi.advanceTimersByTimeAsync(1);
  await rejection;
  expect(client.getConnectionState().status).toBe("connected");
});

test("defaults session RPC waiters to sixty seconds", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.fetchAgent({
    agentId: "agent-1",
    requestId: "req-agent-1",
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agent_request",
    requestId: "req-agent-1",
    agentId: "agent-1",
  });

  await vi.advanceTimersByTimeAsync(59_999);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 60000ms/);
});

test.each([
  [
    "archive_workspace_request",
    (client: DaemonClient) => client.archiveWorkspace("workspace-1"),
    (requestId: string) => ({
      type: "archive_workspace_response" as const,
      payload: {
        requestId,
        workspaceId: "workspace-1",
        archivedAt: "2026-01-01T00:00:00.000Z",
        error: null,
      },
    }),
  ],
  [
    "jagentdesk_worktree_archive_request",
    (client: DaemonClient) => client.archiveJAgentDeskWorktree({ worktreePath: "/repo/worktree" }),
    (requestId: string) => ({
      type: "jagentdesk_worktree_archive_response" as const,
      payload: { requestId, success: true, removedAgents: [], error: null },
    }),
  ],
  [
    "workspace.recovery.restore.request",
    (client: DaemonClient) => client.restoreWorkspace("workspace-1"),
    (requestId: string) => ({
      type: "workspace.recovery.restore.response" as const,
      payload: { requestId, workspaceId: "workspace-1", accepted: true, error: null },
    }),
  ],
  [
    "workspace.archive.undo.request",
    (client: DaemonClient) => client.undoWorkspaceArchive("workspace-1"),
    (requestId: string) => ({
      type: "workspace.archive.undo.response" as const,
      payload: { requestId, workspaceId: "workspace-1", accepted: true, error: null },
    }),
  ],
  [
    "open_project_request",
    (client: DaemonClient) => client.openProject("/repo/worktree"),
    (requestId: string) => ({
      type: "open_project_response" as const,
      payload: { requestId, workspace: null, error: null },
    }),
  ],
  [
    "create_jagentdesk_worktree_request",
    (client: DaemonClient) =>
      client.createJAgentDeskWorktree({ cwd: "/repo", worktreeSlug: "topic" }),
    (requestId: string) => ({
      type: "create_jagentdesk_worktree_response" as const,
      payload: { requestId, workspace: null, error: null, setupTerminalId: null },
    }),
  ],
] as const)(
  "waits on %s across queued and bounded daemon stages until response or disconnect",
  async (_type, run, buildResponse) => {
    useHeartbeatClock();
    const transport = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "worktree-lifecycle-wait-test",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      transportFactory: () => transport.transport,
    });
    clients.push(client);

    const connecting = client.connect();
    transport.triggerOpen();
    await connecting;

    const pending = run(client);
    const sentFrame = JSON.parse(assertStr(transport.sent.at(-1))) as {
      message: { requestId: string };
    };
    let settled = false;
    void pending.then(
      () => {
        settled = true;
        return undefined;
      },
      () => {
        settled = true;
        return undefined;
      },
    );
    await vi.advanceTimersByTimeAsync(200_000);
    await Promise.resolve();
    expect(settled).toBe(false);

    transport.triggerMessage(wrapSessionMessage(buildResponse(sentFrame.message.requestId)));
    await expect(pending).resolves.not.toThrow();

    const disconnected = run(client);
    transport.triggerClose({ code: 1006, reason: "gone" });
    await expect(disconnected).rejects.toMatchObject({ code: "DAEMON_CONNECTION_LOST" });
  },
);

test("honors explicit fetchAgent timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.fetchAgent({
    agentId: "agent-1",
    requestId: "req-agent-1",
    timeout: 5_000,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agent_request",
    requestId: "req-agent-1",
    agentId: "agent-1",
  });

  await vi.advanceTimersByTimeAsync(4_999);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 5000ms/);
});

test("preserves legacy fetchAgent id overload", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.fetchAgent("agent-1", "req-agent-legacy");

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agent_request",
    requestId: "req-agent-legacy",
    agentId: "agent-1",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "fetch_agent_response",
      payload: {
        requestId: "req-agent-legacy",
        agent: null,
        project: null,
        error: "legacy fetch sentinel",
      },
    }),
  );

  await expect(responsePromise).rejects.toThrow("legacy fetch sentinel");
});

test("honors explicit fetchAgentTimeline timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.fetchAgentTimeline("agent-1", {
    requestId: "req-timeline-1",
    direction: "tail",
    limit: 0,
    projection: "projected",
    timeout: 2_000,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agent_timeline_request",
    requestId: "req-timeline-1",
    agentId: "agent-1",
    direction: "tail",
    limit: 0,
    projection: "projected",
  });

  await vi.advanceTimersByTimeAsync(1_999);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 2000ms/);
});

test("lists the full agent prompt index", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.listAgentTimelinePrompts("agent-1", {
    requestId: "req-prompts-1",
  });

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "agent.timeline.list_prompts.request",
    requestId: "req-prompts-1",
    agentId: "agent-1",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent.timeline.list_prompts.response",
      payload: {
        requestId: "req-prompts-1",
        agentId: "agent-1",
        epoch: "epoch-1",
        prompts: [{ seq: 1, timestamp: "2026-01-01T00:00:00.000Z", preview: "First prompt" }],
        error: null,
      },
    }),
  );

  await expect(responsePromise).resolves.toMatchObject({
    epoch: "epoch-1",
    prompts: [{ seq: 1, preview: "First prompt" }],
  });
});

test("honors explicit fetchAgents timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.fetchAgents({
    requestId: "req-agents-1",
    scope: "active",
    timeout: 1_200,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agents_request",
    requestId: "req-agents-1",
    scope: "active",
  });

  await vi.advanceTimersByTimeAsync(1_199);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 1200ms/);
});

test("honors explicit shutdownServer timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.shutdownServer({
    requestId: "req-shutdown-1",
    timeout: 1_500,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "shutdown_server_request",
    requestId: "req-shutdown-1",
  });

  await vi.advanceTimersByTimeAsync(1_499);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 1500ms/);
});

test("honors explicit getDaemonStatus timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.getDaemonStatus({
    requestId: "req-daemon-status-1",
    timeout: 1_500,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "daemon.get_status.request",
    requestId: "req-daemon-status-1",
  });

  await vi.advanceTimersByTimeAsync(1_499);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 1500ms/);
});

test("honors explicit getDaemonPairingOffer timeout below the session RPC default", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.getDaemonPairingOffer({
    requestId: "req-pairing-offer-1",
    timeout: 1_500,
  });
  let settled = false;
  void responsePromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "daemon.get_pairing_offer.request",
    requestId: "req-pairing-offer-1",
  });

  await vi.advanceTimersByTimeAsync(1_499);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(responsePromise).rejects.toThrow(/No response to .+ after 1500ms/);
});

test("gates config reload on the daemon capability", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  await expect(client.reloadDaemonConfig("reload-old-host")).rejects.toThrow(
    "Update the host to reload daemon configuration.",
  );
  expect(mock.sent).toEqual([]);
});

test("sends and parses daemon config reload", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen({ features: { daemonConfigReload: true } });
  await connectPromise;

  const response = client.reloadDaemonConfig("reload-new-host");
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "daemon.config.reload.request",
    requestId: "reload-new-host",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "daemon.config.reload.response",
      payload: {
        requestId: "reload-new-host",
        appliedPaths: ["daemon.browserTools.enabled"],
        restartRequiredPaths: ["daemon.listen"],
        overrideControlledPaths: [],
      },
    }),
  );

  await expect(response).resolves.toEqual({
    requestId: "reload-new-host",
    appliedPaths: ["daemon.browserTools.enabled"],
    restartRequiredPaths: ["daemon.listen"],
    overrideControlledPaths: [],
  });
});

test("gets a structured plugin log snapshot", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen({ features: { pluginLogs: true } });
  await connectPromise;

  const response = client.getPluginLogs("example");
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toMatchObject({ type: "plugin.logs.get.request", pluginId: "example" });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "plugin.logs.get.response",
      payload: {
        requestId: request.requestId,
        pluginId: "example",
        entries: [
          {
            sequence: 3,
            timestamp: "2026-08-16T12:00:00.000Z",
            stream: "stdout",
            message: "ready",
          },
        ],
      },
    }),
  );

  await expect(response).resolves.toEqual([
    {
      sequence: 3,
      timestamp: "2026-08-16T12:00:00.000Z",
      stream: "stdout",
      message: "ready",
    },
  ]);
});

test("keeps a plugin reload pending past the session RPC deadline", async () => {
  useHeartbeatClock();
  try {
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen();
    await connectPromise;

    const reload = client.reloadPlugin("example");
    let settled: "pending" | "resolved" | "rejected" = "pending";
    void reload.then(
      () => {
        settled = "resolved";
        return null;
      },
      () => {
        settled = "rejected";
        return null;
      },
    );

    const request = parseSentFrame(mock.sent[0]);
    expect(request).toEqual({
      type: "plugin.reload.request",
      requestId: expect.any(String),
      pluginId: "example",
    });

    // A daemon that reloads for almost two minutes is still reloading, not a failed request.
    await vi.advanceTimersByTimeAsync(114_034);
    expect(settled).toBe("pending");

    // Another plugin's reload finishing early must not settle this request.
    mock.triggerMessage(
      wrapSessionMessage({
        type: "plugin.reload.response",
        payload: {
          requestId: "req-other-plugin",
          plugin: { id: "other", path: "/plugins/other", enabled: true, status: "running" },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe("pending");

    mock.triggerMessage(
      wrapSessionMessage({
        type: "plugin.reload.response",
        payload: {
          requestId: request.requestId,
          plugin: { id: "example", path: "/plugins/example", enabled: true, status: "running" },
        },
      }),
    );

    await expect(reload).resolves.toEqual({
      id: "example",
      path: "/plugins/example",
      enabled: true,
      status: "running",
    });
  } finally {
    vi.useRealTimers();
  }
});

test("keeps enable and disable inside the session RPC deadline", async () => {
  useHeartbeatClock();
  try {
    for (const action of ["enable", "disable"] as const) {
      const mock = createMockTransport();
      const client = new DaemonClient({
        url: "ws://test",
        clientId: "clsk_unit_test",
        logger: createMockLogger(),
        reconnect: { enabled: false },
        transportFactory: () => mock.transport,
      });
      clients.push(client);

      const connectPromise = client.connect();
      mock.triggerOpen();
      await connectPromise;

      const pending =
        action === "enable" ? client.enablePlugin("example") : client.disablePlugin("example");
      let settled = false;
      void pending.then(
        () => {
          settled = true;
          return null;
        },
        () => {
          settled = true;
          return null;
        },
      );

      expect(parseSentFrame(mock.sent[0])).toEqual({
        type: `plugin.${action}.request`,
        requestId: expect.any(String),
        pluginId: "example",
      });

      await vi.advanceTimersByTimeAsync(59_999);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).rejects.toMatchObject({
        code: "DAEMON_REQUEST_TIMEOUT",
        message: `No response to plugin.${action}.request after 60000ms`,
      });
    }
  } finally {
    vi.useRealTimers();
  }
});

test("reports a plugin reload failure that arrives after the session RPC deadline", async () => {
  useHeartbeatClock();
  try {
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen();
    await connectPromise;

    const reload = client.reloadPlugin("example");
    const request = parseSentFrame(mock.sent[0]);

    await vi.advanceTimersByTimeAsync(114_034);
    mock.triggerMessage(
      wrapSessionMessage({
        type: "rpc_error",
        payload: {
          requestId: request.requestId,
          requestType: "plugin.reload.request",
          error: "Request failed: Plugin failed to start: example",
          code: "handler_error",
        },
      }),
    );

    await expect(reload).rejects.toThrow(
      "Request failed: Plugin failed to start: example requestType=plugin.reload.request code=handler_error",
    );
  } finally {
    vi.useRealTimers();
  }
});

test("rejects a pending plugin reload when the connection closes", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const reload = client.reloadPlugin("example");
  expect(parseSentFrame(mock.sent[0])).toMatchObject({ type: "plugin.reload.request" });

  mock.triggerClose({ code: 1006, reason: "network lost" });

  await expect(reload).rejects.toThrow(/network lost|disconnected|closed/i);

  // Reconnecting must not resend the lost reload: only the caller decides to reload again.
  const reconnecting = client.connect();
  mock.triggerOpen();
  await reconnecting;
  expect(mock.sent).toEqual([]);
});

test("project suggestions accept a slow provider response past the default deadline", async () => {
  useHeartbeatClock();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "slow-projects",
    logger: noopLogger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connected = client.connect();
  mock.triggerOpen();
  await connected;
  const requestId = "slow-source";
  const payload = {
    requestId,
    suggestions: [
      {
        rootPath: "/repo",
        displayName: "repo",
        sessionCount: 1,
        providerIds: ["opencode"],
        lastActivityAt: "2026-11-01T00:00:00Z",
      },
    ],
    providerErrors: [],
  };
  const result = client.listProjectSuggestions({ requestId }).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(65_000);
  mock.triggerMessage(wrapSessionMessage({ type: "project.suggestions.response", payload }));
  expect(await result).toEqual(payload);
});

test("keeps waitForAgentUpsert initial fetch inside the requested deadline", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const waitPromise = client.waitForAgentUpsert("agent-1", () => false, 5_000);
  let settled = false;
  void waitPromise.then(
    () => {
      settled = true;
      return undefined;
    },
    () => {
      settled = true;
      return undefined;
    },
  );

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "fetch_agent_request",
    requestId: expect.any(String),
    agentId: "agent-1",
  });

  await vi.advanceTimersByTimeAsync(4_999);
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  await expect(waitPromise).rejects.toThrow("Timed out waiting for agent agent-1");
});

test("keeps default connect timeout shorter than session RPC waiters", async () => {
  useHeartbeatClock();
  try {
    const logger = createMockLogger();
    const mock = createMockTransport();

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    let settled = false;
    const pendingConnect = client.connect().then(
      () => {
        settled = true;
        return { ok: true as const };
      },
      (error) => {
        settled = true;
        return { ok: false as const, error };
      },
    );

    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).toBe(false);
    expect(client.getConnectionState().status).toBe("connecting");

    await vi.advanceTimersByTimeAsync(1);
    const result = await pendingConnect;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(Error);
      if (result.error instanceof Error) {
        expect(result.error.message).toContain("Connection timed out");
      }
    }
    expect(client.getConnectionState().status).toBe("disconnected");
  } finally {
    vi.useRealTimers();
  }
});

test("stays online through ten minutes of pongs that arrive five seconds late", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("5.5s");

  await session.connect();
  await session.advance(10 * 60 * 1000);

  expect(session.state()).toEqual({ status: "connected" });
  expect(session.teardownCount()).toBe(0);
  expect(session.lastError()).toBeNull();
  expect(session.pingTimestamps().length).toBeGreaterThan(0);
  expect(session.lastLivenessRttMs()).toBe(5500);
});

test("tears down and reports a liveness timeout after the daemon goes silent for two cycles", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonGoesSilent();

  await session.connect();
  await session.advance(51_000);

  expect(session.state()).toEqual({
    status: "disconnected",
    reason: "Liveness check timed out (15000ms)",
  });
  expect(session.teardownCount()).toBe(1);
});

test("survives a single missed pong when answers resume", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonWithholdsNextPongThenAnswersFast();

  await session.connect();
  await session.advance(40_000);

  expect(session.state()).toEqual({ status: "connected" });
  expect(session.teardownCount()).toBe(0);
});

test("keeps the connection proven online from heartbeats alone when no other traffic flows", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("fast");

  await session.connect();
  await session.advance(35_000);

  expect(session.state()).toEqual({ status: "connected" });
  expect(session.pingTimestamps()).toEqual(["10s", "20s", "30s"]);
});

test("starts pinging one interval after connecting and holds the cadence", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("fast");

  await session.connect();
  await session.advance(9_999);
  expect(session.pingTimestamps()).toEqual([]);

  await session.advance(20_001);
  expect(session.pingTimestamps()).toEqual(["10s", "20s", "30s"]);
});

test("a client with the liveness heartbeat off never pings on its own", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession({ livenessHeartbeat: false });
  session.daemonAnswersPingsAfter("fast");

  await session.connect();
  await session.advance(60_000);

  expect(session.state()).toEqual({ status: "connected" });
  expect(session.pingTimestamps()).toEqual([]);
});

test("stops pinging once the connection is gone", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("fast");

  await session.connect();
  await session.advance(10_000);
  session.daemonClosesWith("daemon shutting down");
  await session.advance(30_000);

  expect(session.pingTimestamps()).toEqual(["10s"]);
});

test("sends only one ping while a slow pong is still outstanding", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("15.1s");

  await session.connect();
  await session.advance(20_000);

  expect(session.pingTimestamps()).toEqual(["10s"]);
});

test("reports the round-trip time of the last successful heartbeat", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonAnswersPingsAfter("2.3s");

  await session.connect();
  await session.advance(12_300);

  expect(session.lastLivenessRttMs()).toBe(2300);
});

test("treats a pong just under the timeout as alive and just over as a miss", async () => {
  useHeartbeatClock();
  const alive = new DaemonClientSession();
  alive.daemonAnswersPingsAfter("14.9s");

  await alive.connect();
  await alive.advance(24_900);

  expect(alive.state()).toEqual({ status: "connected" });

  const missed = new DaemonClientSession();
  missed.daemonAnswersPingsAfter("15.1s");

  await missed.connect();
  await missed.advance(25_000);

  expect(missed.state()).toEqual({ status: "connected" });
  expect(missed.lastLivenessRttMs()).toBeNull();
});

test("goes red with the daemon's reason when the connection is closed", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();

  await session.connect();
  session.daemonClosesWith("Control unresponsive");

  expect(session.state()).toEqual({
    status: "disconnected",
    reason: "Control unresponsive",
  });
  expect(session.lastError()).toBe("Control unresponsive");
  expect(session.closesFromClient()).toEqual([]);
});

test("two candidate latency timeouts do not tear down the live connection", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonGoesSilent();

  await session.connect();
  const firstMeasurement = session.measureLatency({ timeoutMs: 1000 });
  const firstMeasurementError = firstMeasurement.then(
    () => null,
    (error) => error,
  );
  await session.advance(1000);

  await expect(firstMeasurementError).resolves.toEqual(
    expect.objectContaining({
      message: "Latency measurement timed out (1000ms)",
    }),
  );

  const secondMeasurement = session.measureLatency({ timeoutMs: 1000 });
  const secondMeasurementError = secondMeasurement.then(
    () => null,
    (error) => error,
  );
  await session.advance(1000);

  await expect(secondMeasurementError).resolves.toEqual(
    expect.objectContaining({
      message: "Latency measurement timed out (1000ms)",
    }),
  );
  expect(session.state()).toEqual({ status: "connected" });
  expect(session.teardownCount()).toBe(0);
  expect(session.pingTimestamps()).toEqual(["0s", "1s"]);
});

test("a candidate measurement that times out under a heartbeat tick does not count toward teardown", async () => {
  useHeartbeatClock();
  const session = new DaemonClientSession();
  session.daemonGoesSilent();

  await session.connect();

  // A candidate measurement is still in flight when the +10s heartbeat tick lands,
  // so the heartbeat shares the in-flight ping. Let the measurement time out.
  await session.advance(9_000);
  const measurement = session.measureLatency({ timeoutMs: 5_000 });
  const measurementError = measurement.then(
    () => null,
    (error) => error,
  );
  await session.advance(5_500);
  await expect(measurementError).resolves.toEqual(
    expect.objectContaining({ message: "Latency measurement timed out (5000ms)" }),
  );

  // The measurement timeout must not have been recorded as a liveness failure: a
  // single genuine heartbeat miss after it must still leave the connection up.
  await session.advance(25_000);

  expect(session.state()).toEqual({ status: "connected" });
  expect(session.teardownCount()).toBe(0);
});

test("file context action RPCs correlate success and error responses", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_context_actions",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createFileEntry({
    cwd: "/tmp/project",
    parentPath: "src",
    name: "new.ts",
    kind: "file",
  });
  const createRequest = parseSentFrame(mock.sent.at(-1));
  expect(createRequest).toEqual({
    type: "fs.entry.create.request",
    cwd: "/tmp/project",
    parentPath: "src",
    name: "new.ts",
    kind: "file",
    requestId: expect.any(String),
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "fs.entry.create.response",
      payload: {
        cwd: "/tmp/project",
        parentPath: "src",
        path: "src/new.ts",
        success: true,
        error: null,
        requestId: createRequest.requestId,
      },
    }),
  );
  await expect(createPromise).resolves.toMatchObject({
    path: "src/new.ts",
    success: true,
    error: null,
  });

  const renamePromise = client.renameFileEntry({
    cwd: "/tmp/project",
    path: "src/new.ts",
    name: "existing.ts",
  });
  const renameRequest = parseSentFrame(mock.sent.at(-1));
  expect(renameRequest).toMatchObject({
    type: "fs.entry.rename.request",
    cwd: "/tmp/project",
    path: "src/new.ts",
    name: "existing.ts",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "fs.entry.rename.response",
      payload: {
        cwd: "/tmp/project",
        path: "src/new.ts",
        renamedPath: null,
        success: false,
        error: '"existing.ts" already exists',
        requestId: renameRequest.requestId,
      },
    }),
  );
  await expect(renamePromise).resolves.toMatchObject({
    renamedPath: null,
    success: false,
    error: '"existing.ts" already exists',
  });

  const duplicatePromise = client.duplicateFileEntry({
    cwd: "/tmp/project",
    path: "src/new.ts",
  });
  const duplicateRequest = parseSentFrame(mock.sent.at(-1));
  expect(duplicateRequest).toMatchObject({
    type: "fs.entry.duplicate.request",
    cwd: "/tmp/project",
    path: "src/new.ts",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "fs.entry.duplicate.response",
      payload: {
        cwd: "/tmp/project",
        path: "src/new.ts",
        duplicatedPath: "src/new copy.ts",
        success: true,
        error: null,
        requestId: duplicateRequest.requestId,
      },
    }),
  );
  await expect(duplicatePromise).resolves.toMatchObject({
    duplicatedPath: "src/new copy.ts",
    success: true,
    error: null,
  });

  const deletePromise = client.deleteFileEntry({ cwd: "/tmp/project", path: "src/new.ts" });
  const deleteRequest = parseSentFrame(mock.sent.at(-1));
  expect(deleteRequest).toMatchObject({
    type: "fs.entry.delete.request",
    cwd: "/tmp/project",
    path: "src/new.ts",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "fs.entry.delete.response",
      payload: {
        cwd: "/tmp/project",
        path: "src/new.ts",
        success: true,
        error: null,
        requestId: deleteRequest.requestId,
      },
    }),
  );
  await expect(deletePromise).resolves.toMatchObject({ success: true, error: null });

  const discardPromise = client.checkoutDiscardChanges("/tmp/project", { paths: ["src"] });
  const discardRequest = parseSentFrame(mock.sent.at(-1));
  expect(discardRequest).toMatchObject({
    type: "checkout.discard_changes.request",
    cwd: "/tmp/project",
    paths: ["src"],
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "checkout.discard_changes.response",
      payload: {
        cwd: "/tmp/project",
        success: false,
        error: { code: "NOT_GIT_REPO", message: "Not a git repository" },
        requestId: discardRequest.requestId,
      },
    }),
  );
  await expect(discardPromise).resolves.toMatchObject({
    success: false,
    error: { code: "NOT_GIT_REPO", message: "Not a git repository" },
  });
});

test("sends plugin source identifiers unchanged for daemon-host resolution", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_plugin_source",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const installPromise = client.installSourcePlugin("owner/repository:plugins/review");
  const request = parseSentFrame(mock.sent.at(-1));
  expect(request).toEqual({
    type: "plugin.source.install.request",
    requestId: expect.any(String),
    source: "owner/repository:plugins/review",
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "plugin.source.install.response",
      payload: {
        requestId: request.requestId,
        plugin: {
          id: "review",
          path: "/plugins/review",
          enabled: true,
          status: "running",
        },
      },
    }),
  );

  await expect(installPromise).resolves.toMatchObject({ id: "review", status: "running" });
});

test("a connection loss rejects an in-flight file context action", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_context_disconnect",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const pending = client.deleteFileEntry({ cwd: "/tmp/project", path: "src/file.ts" });
  mock.triggerClose({ code: 1006, reason: "network lost" });

  await expect(pending).rejects.toThrow(/network lost|disconnected|closed/i);
});

test("listDirectory sends a list file explorer request and returns directory entries", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.listDirectory("/tmp/project", "src", "req-list");

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "file_explorer_request",
      cwd: "/tmp/project",
      path: "src",
      mode: "list",
      requestId: "req-list",
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "file_explorer_response",
      payload: {
        cwd: "/tmp/project",
        path: "src",
        mode: "list",
        directory: {
          path: "src",
          entries: [
            {
              name: "index.ts",
              path: "src/index.ts",
              kind: "file",
              size: 12,
              modifiedAt: "2026-05-02T00:00:00.000Z",
            },
          ],
        },
        file: null,
        error: null,
        requestId: "req-list",
      },
    }),
  );

  await expect(responsePromise).resolves.toEqual({
    path: "src",
    entries: [
      {
        name: "index.ts",
        path: "src/index.ts",
        kind: "file",
        size: 12,
        modifiedAt: "2026-05-02T00:00:00.000Z",
      },
    ],
  });
});

test("readFile hides legacy base64 behind bytes", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.readFile("/tmp/project", "logo.png", "req-file");

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "file_explorer_request",
      cwd: "/tmp/project",
      path: "logo.png",
      mode: "file",
      acceptBinary: true,
      requestId: "req-file",
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "file_explorer_response",
      payload: {
        cwd: "/tmp/project",
        path: "logo.png",
        mode: "file",
        directory: null,
        file: {
          path: "logo.png",
          kind: "image",
          encoding: "base64",
          content: "aGVsbG8=",
          mimeType: "image/png",
          size: 5,
          modifiedAt: "2026-05-02T00:00:00.000Z",
        },
        error: null,
        requestId: "req-file",
      },
    }),
  );

  const result = await responsePromise;
  expect(result).toMatchObject({
    mime: "image/png",
    size: 5,
    path: "logo.png",
    kind: "image",
    modifiedAt: "2026-05-02T00:00:00.000Z",
  });
  expect(new TextDecoder().decode(result.bytes)).toBe("hello");
});

test("readFile resolves from binary file frames when the daemon supports them", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.readFile("/tmp/project", "logo.png", "req-binary");

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "file_explorer_request",
      cwd: "/tmp/project",
      path: "logo.png",
      mode: "file",
      acceptBinary: true,
      requestId: "req-binary",
    },
  });

  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileBegin,
      requestId: "req-binary",
      metadata: {
        mime: "image/png",
        size: 5,
        encoding: "binary",
        modifiedAt: "2026-05-02T00:00:00.000Z",
      },
    }),
  );
  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileChunk,
      requestId: "req-binary",
      payload: new TextEncoder().encode("hello"),
    }),
  );
  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileEnd,
      requestId: "req-binary",
    }),
  );

  const result = await responsePromise;
  expect(result).toMatchObject({
    mime: "image/png",
    size: 5,
    path: "logo.png",
    kind: "image",
    modifiedAt: "2026-05-02T00:00:00.000Z",
  });
  expect(new TextDecoder().decode(result.bytes)).toBe("hello");
});

test("readFile drops an old daemon's over-budget binary chunks and reports the refusal", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_file_budget_compat",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.readFile("/tmp/project", "large.txt", "req-budget", 10);
  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "file_explorer_request",
      cwd: "/tmp/project",
      path: "large.txt",
      mode: "file",
      acceptBinary: true,
      maxBytes: 10,
      requestId: "req-budget",
    },
  });

  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileBegin,
      requestId: "req-budget",
      metadata: {
        mime: "text/plain",
        size: 100,
        encoding: "utf-8",
        modifiedAt: "2026-05-02T00:00:00.000Z",
      },
    }),
  );
  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileChunk,
      requestId: "req-budget",
      payload: new Uint8Array(100),
    }),
  );
  mock.triggerMessage(
    encodeFileTransferFrame({ opcode: FileTransferOpcode.FileEnd, requestId: "req-budget" }),
  );

  await expect(responsePromise).rejects.toThrow("File is too large to display");
});

async function connectFileClient(clientId: string) {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId,
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;
  return { mock, client };
}

function sendBinaryFile(
  mock: ReturnType<typeof createMockTransport>,
  requestId: string,
  announcedSize: number,
  chunks: string[],
) {
  mock.triggerMessage(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileBegin,
      requestId,
      metadata: {
        mime: "application/octet-stream",
        size: announcedSize,
        encoding: "binary",
        modifiedAt: "2026-05-02T00:00:00.000Z",
      },
    }),
  );
  for (const chunk of chunks) {
    mock.triggerMessage(
      encodeFileTransferFrame({
        opcode: FileTransferOpcode.FileChunk,
        requestId,
        payload: new TextEncoder().encode(chunk),
      }),
    );
  }
}

test("readFile with timeout 0 outlives the default request timeout", async () => {
  useHeartbeatClock();
  const { mock, client } = await connectFileClient("clsk_file_no_timeout");

  const responsePromise = client.readFile("/tmp/project", "slow.bin", "req-slow", undefined, 0);
  await vi.advanceTimersByTimeAsync(60_001);

  sendBinaryFile(mock, "req-slow", 5, ["hello"]);
  mock.triggerMessage(
    encodeFileTransferFrame({ opcode: FileTransferOpcode.FileEnd, requestId: "req-slow" }),
  );

  const result = await responsePromise;
  expect(result.size).toBe(5);
  expect(new TextDecoder().decode(result.bytes)).toBe("hello");
});

test("readFile rejects a binary transfer that ends before the announced size", async () => {
  const { mock, client } = await connectFileClient("clsk_file_short");

  const responsePromise = client.readFile("/tmp/project", "short.bin", "req-short");
  sendBinaryFile(mock, "req-short", 10, ["hello"]);
  mock.triggerMessage(
    encodeFileTransferFrame({ opcode: FileTransferOpcode.FileEnd, requestId: "req-short" }),
  );

  await expect(responsePromise).rejects.toThrow(
    "File transfer incomplete: expected 10 bytes, received 5.",
  );
});

test("readFile rejects a binary transfer that exceeds the announced size", async () => {
  const { mock, client } = await connectFileClient("clsk_file_long");

  const responsePromise = client.readFile("/tmp/project", "long.bin", "req-long");
  const settled = responsePromise.then(
    () => null,
    (error: unknown) => error,
  );
  sendBinaryFile(mock, "req-long", 4, ["hello!"]);

  expect(() =>
    mock.triggerMessage(
      encodeFileTransferFrame({ opcode: FileTransferOpcode.FileEnd, requestId: "req-long" }),
    ),
  ).not.toThrow();
  expect(await settled).toMatchObject({
    message: "File transfer exceeds its byte limit",
  });
});

test("readFile enforces the caller's byte budget before accumulating a legacy peer's frames", async () => {
  const { mock, client } = await connectFileClient("file-budget");
  const result = client.readFile("/tmp/project", "large.bin", "req-budget", 4);
  const rejected = expect(result).rejects.toThrow("File is too large to display");
  sendBinaryFile(mock, "req-budget", 10, ["more than four bytes"]);
  await rejected;
});

test("uploadFile sends metadata request and file bytes as binary chunks", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.uploadFile({
    fileName: "notes.txt",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode("hello world"),
    modifiedAt: "2026-05-02T00:00:00.000Z",
    requestId: "req-upload",
    chunkSize: 5,
  });

  // Other tasks must run before a multi-chunk upload has queued all its bytes.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const framesDuringUpload = mock.sent.slice(1).map(assertUint8Array).map(decodeFileTransferFrame);
  expect(framesDuringUpload.some((frame) => frame.opcode === FileTransferOpcode.FileEnd)).toBe(
    false,
  );
  await vi.waitFor(() => {
    const frames = mock.sent.slice(1).map(assertUint8Array).map(decodeFileTransferFrame);
    expect(frames.at(-1)?.opcode).toBe(FileTransferOpcode.FileEnd);
  });

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-upload",
    },
  });
  expect(mock.sent.slice(1).map(assertUint8Array).map(decodeFileTransferFrame)).toEqual([
    {
      opcode: FileTransferOpcode.FileBegin,
      requestId: "req-upload",
      metadata: {
        mime: "text/plain",
        size: 11,
        encoding: "binary",
        modifiedAt: "2026-05-02T00:00:00.000Z",
        fileName: "notes.txt",
      },
      payload: new Uint8Array(),
    },
    {
      opcode: FileTransferOpcode.FileChunk,
      requestId: "req-upload",
      payload: new TextEncoder().encode("hello"),
    },
    {
      opcode: FileTransferOpcode.FileChunk,
      requestId: "req-upload",
      payload: new TextEncoder().encode(" worl"),
    },
    {
      opcode: FileTransferOpcode.FileChunk,
      requestId: "req-upload",
      payload: new TextEncoder().encode("d"),
    },
    {
      opcode: FileTransferOpcode.FileEnd,
      requestId: "req-upload",
      payload: new Uint8Array(),
    },
  ]);

  mock.triggerMessage(
    wrapSessionMessage({
      type: "file.upload.response",
      payload: {
        requestId: "req-upload",
        file: {
          type: "uploaded_file",
          id: "upload_req-upload",
          fileName: "notes.txt",
          mimeType: "text/plain",
          size: 11,
          path: "/tmp/jagentdesk-uploads/upload_req-upload/notes.txt",
        },
        error: null,
      },
    }),
  );

  await expect(responsePromise).resolves.toEqual({
    requestId: "req-upload",
    file: {
      type: "uploaded_file",
      id: "upload_req-upload",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      path: "/tmp/jagentdesk-uploads/upload_req-upload/notes.txt",
    },
    error: null,
  });
});

test("normalizes workspace_setup_progress into a workspace-scoped daemon event", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const events: Array<Parameters<Parameters<typeof client.subscribe>[0]>[0]> = [];
  client.subscribe((event) => {
    events.push(event);
  });

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  mock.triggerMessage(
    wrapSessionMessage({
      type: "workspace_setup_progress",
      payload: {
        workspaceId: "ws-feature-a",
        status: "running",
        detail: {
          type: "worktree_setup",
          worktreePath: "/tmp/project/.jagentdesk/worktrees/feature-a",
          branchName: "feature-a",
          log: "phase-one\n",
          commands: [
            {
              index: 1,
              command: "npm install",
              cwd: "/tmp/project/.jagentdesk/worktrees/feature-a",
              log: "phase-one\n",
              status: "running",
              exitCode: null,
            },
          ],
        },
        error: null,
      },
    }),
  );

  expect(events).toContainEqual({
    type: "workspace_setup_progress",
    workspaceId: "ws-feature-a",
    payload: {
      workspaceId: "ws-feature-a",
      status: "running",
      detail: {
        type: "worktree_setup",
        worktreePath: "/tmp/project/.jagentdesk/worktrees/feature-a",
        branchName: "feature-a",
        log: "phase-one\n",
        commands: [
          {
            index: 1,
            command: "npm install",
            cwd: "/tmp/project/.jagentdesk/worktrees/feature-a",
            log: "phase-one\n",
            status: "running",
            exitCode: null,
          },
        ],
      },
      error: null,
    },
  });
});

test("sends create_agent_request with workspace and caller identity", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createAgent({
    provider: "codex",
    cwd: "/tmp/project/.jagentdesk/worktrees/feature-a",
    workspaceId: "ws-feature-a",
    callerAgentId: "parent-agent",
    title: "Compat agent",
    modeId: "default",
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual(
    expect.objectContaining({
      type: "create_agent_request",
      workspaceId: "ws-feature-a",
      callerAgentId: "parent-agent",
    }),
  );

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "agent_create_failed",
        requestId: request.requestId,
        error: "compat test sentinel",
      },
    }),
  );

  await expect(createPromise).rejects.toThrow("compat test sentinel");
});

test("sends worktree target and autoArchive in create_agent_request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createAgent({
    provider: "codex",
    cwd: "/tmp/project",
    worktree: {
      mode: "branch-off",
      newBranch: "agent-lifecycle-dispatch",
      base: "main",
    },
    autoArchive: true,
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual(
    expect.objectContaining({
      type: "create_agent_request",
      worktree: {
        mode: "branch-off",
        newBranch: "agent-lifecycle-dispatch",
        base: "main",
      },
      autoArchive: true,
    }),
  );

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "agent_create_failed",
        requestId: request.requestId,
        error: "worktree auto archive sentinel",
      },
    }),
  );

  await expect(createPromise).rejects.toThrow("worktree auto archive sentinel");
});

test("sends structured attachments with create_agent_request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createAgent({
    provider: "codex",
    cwd: "/tmp/project",
    initialPrompt: "Review this PR",
    attachments: [
      {
        type: "github_pr",
        mimeType: "application/github-pr",
        number: 123,
        title: "Fix race in worktree setup",
        url: "https://github.com/jagentdesk/jagentdesk/pull/123",
        baseRefName: "main",
        headRefName: "fix/worktree-race",
      },
    ],
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.attachments).toEqual([
    {
      type: "github_pr",
      mimeType: "application/github-pr",
      number: 123,
      title: "Fix race in worktree setup",
      url: "https://github.com/jagentdesk/jagentdesk/pull/123",
      baseRefName: "main",
      headRefName: "fix/worktree-race",
    },
  ]);

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "agent_create_failed",
        requestId: request.requestId,
        error: "attachment test sentinel",
      },
    }),
  );

  await expect(createPromise).rejects.toThrow("attachment test sentinel");
});

test.each([
  {
    label: "sends worktree base-ref fields through workspace creation source",
    key: "req-agent-ref",
    source: {
      kind: "worktree" as const,
      cwd: "/tmp/project",
      worktreeSlug: "review-pr-123",
      refName: "feature/worktree-base-ref",
      action: "checkout" as const,
      githubPrNumber: 123,
    },
  },
  {
    label: "omitting optional worktree base-ref fields preserves workspace wire shape",
    key: "req-agent-legacy",
    source: { kind: "worktree" as const, cwd: "/tmp/project", worktreeSlug: "feature-a" },
  },
])("$label", async ({ key, source }) => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connected = client.connect();
  mock.triggerOpen({ features: { creationLifecycle: true } });
  await connected;
  const created = client.createWorkspace({
    source,
    agent: { config: { provider: "codex", cwd: "/tmp/project" } },
    requestId: key,
    idempotencyKey: key,
  });
  void created.catch(() => undefined);
  expect(mock.sent).toHaveLength(1);
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "workspace.create.request",
    source,
    agent: { config: { provider: "codex", cwd: "/tmp/project" }, labels: {} },
    requestId: key,
    idempotencyKey: key,
    subscribe: true,
  });
  mock.triggerMessage(
    wrapSessionMessage({
      type: "workspace.create.response",
      payload: {
        requestId: key,
        workspace: null,
        setupTerminalId: null,
        error: "git ref fields sentinel",
      },
    }),
  );
  await expect(created).resolves.toMatchObject({ error: "git ref fields sentinel" });
});

test("sends structured first-agent context attachments with create_jagentdesk_worktree_request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createJAgentDeskWorktree({
    cwd: "/tmp/project",
    worktreeSlug: "review-pr-123",
    firstAgentContext: {
      attachments: [
        {
          type: "github_pr",
          mimeType: "application/github-pr",
          number: 123,
          title: "Fix race in worktree setup",
          url: "https://github.com/jagentdesk/jagentdesk/pull/123",
        },
      ],
    },
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  const firstAgentContext = z
    .object({ attachments: z.array(z.unknown()) })
    .parse(request.firstAgentContext);
  expect(firstAgentContext.attachments).toEqual([
    {
      type: "github_pr",
      mimeType: "application/github-pr",
      number: 123,
      title: "Fix race in worktree setup",
      url: "https://github.com/jagentdesk/jagentdesk/pull/123",
    },
  ]);

  mock.triggerMessage(
    wrapSessionMessage({
      type: "create_jagentdesk_worktree_response",
      payload: {
        requestId: request.requestId,
        workspace: null,
        error: "worktree attachment sentinel",
        setupTerminalId: null,
      },
    }),
  );

  await expect(createPromise).resolves.toEqual({
    requestId: request.requestId,
    workspace: null,
    error: "worktree attachment sentinel",
    setupTerminalId: null,
  });
});

test("sends project.add.request without creating a workspace", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const addPromise = client.addProject("/tmp/project", "req-add-project");

  expect(mock.sent).toHaveLength(1);
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "project.add.request",
    requestId: "req-add-project",
    cwd: "/tmp/project",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "project.add.response",
      payload: {
        requestId: "req-add-project",
        project: {
          projectId: "/tmp/project",
          projectDisplayName: "project",
          projectCustomName: null,
          projectRootPath: "/tmp/project",
          projectKind: "git",
        },
        error: null,
      },
    }),
  );

  await expect(addPromise).resolves.toEqual({
    requestId: "req-add-project",
    project: {
      projectId: "/tmp/project",
      projectDisplayName: "project",
      projectCustomName: null,
      projectRootPath: "/tmp/project",
      projectKind: "git",
    },
    error: null,
  });
});

test("searches GitHub repositories through the dotted RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const searchPromise = client.searchGithubRepositories(
    { query: "jagentdesk", limit: 10 },
    "req-repositories",
  );
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "workspace.github.search_repositories.request",
    query: "jagentdesk",
    limit: 10,
    requestId: "req-repositories",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "workspace.github.search_repositories.response",
      payload: {
        status: "success",
        requestId: "req-repositories",
        repositories: [
          {
            id: "R_jagentdesk",
            name: "jagentdesk",
            nameWithOwner: "jagentdesk/jagentdesk",
            description: "Development environment in your pocket",
            visibility: "public",
            updatedAt: "2026-07-15T10:00:00Z",
            cloneUrl: "git@github.com:jagentdesk/jagentdesk.git",
          },
        ],
        available: true,
        error: null,
      },
    }),
  );

  await expect(searchPromise).resolves.toEqual({
    status: "success",
    requestId: "req-repositories",
    repositories: [
      {
        id: "R_jagentdesk",
        name: "jagentdesk",
        nameWithOwner: "jagentdesk/jagentdesk",
        description: "Development environment in your pocket",
        visibility: "public",
        updatedAt: "2026-07-15T10:00:00Z",
        cloneUrl: "git@github.com:jagentdesk/jagentdesk.git",
      },
    ],
    available: true,
    error: null,
  });
});

test("creates and registers a project directory through the dotted RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createProjectDirectory(
    { parentPath: "/tmp/projects", name: "new-project" },
    "req-create-project-directory",
  );
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "project.create_directory.request",
    parentPath: "/tmp/projects",
    name: "new-project",
    requestId: "req-create-project-directory",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "project.create_directory.response",
      payload: {
        requestId: "req-create-project-directory",
        directoryPath: "/tmp/projects/new-project",
        project: {
          projectId: "directory:/tmp/projects/new-project",
          projectDisplayName: "new-project",
          projectCustomName: null,
          projectRootPath: "/tmp/projects/new-project",
          projectKind: "non_git",
        },
        error: null,
        errorCode: null,
      },
    }),
  );

  await expect(createPromise).resolves.toEqual({
    requestId: "req-create-project-directory",
    directoryPath: "/tmp/projects/new-project",
    project: {
      projectId: "directory:/tmp/projects/new-project",
      projectDisplayName: "new-project",
      projectCustomName: null,
      projectRootPath: "/tmp/projects/new-project",
      projectKind: "non_git",
    },
    error: null,
    errorCode: null,
  });
});

test("sends first-agent prompt context with workspace.create.request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createWorkspace(
    {
      source: {
        kind: "directory",
        path: "/tmp/project",
        projectId: "local:/tmp/project",
      },
      firstAgentContext: {
        prompt: "Fix login bug",
        attachments: [],
      },
    },
    "req-local-title",
  );

  expect(mock.sent).toHaveLength(1);
  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "workspace.create.request",
    requestId: "req-local-title",
    source: {
      kind: "directory",
      path: "/tmp/project",
      projectId: "local:/tmp/project",
    },
    firstAgentContext: {
      prompt: "Fix login bug",
      attachments: [],
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "workspace.create.response",
      payload: {
        requestId: "req-local-title",
        workspace: null,
        error: "local title sentinel",
        setupTerminalId: null,
      },
    }),
  );

  await expect(createPromise).resolves.toEqual({
    requestId: "req-local-title",
    workspace: null,
    error: "local title sentinel",
    setupTerminalId: null,
  });
});

test("sends project.remove.request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const removePromise = client.removeProject("remote:github.com/acme/app", "req-remove-project");

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "project.remove.request",
    requestId: "req-remove-project",
    projectId: "remote:github.com/acme/app",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "project.remove.response",
      payload: {
        requestId: "req-remove-project",
        projectId: "remote:github.com/acme/app",
        accepted: true,
        removedWorkspaceIds: ["ws-main"],
        error: null,
      },
    }),
  );

  await expect(removePromise).resolves.toEqual({ removedWorkspaceIds: ["ws-main"] });
});

test("sends worktree base-ref fields in create_jagentdesk_worktree_request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createJAgentDeskWorktree(
    {
      cwd: "/tmp/project",
      projectId: "remote:github.com/acme/project",
      worktreeSlug: "review-pr-123",
      refName: "feature/worktree-base-ref",
      action: "checkout",
      githubPrNumber: 123,
    },
    "req-worktree-ref",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "create_jagentdesk_worktree_request",
    cwd: "/tmp/project",
    projectId: "remote:github.com/acme/project",
    worktreeSlug: "review-pr-123",
    refName: "feature/worktree-base-ref",
    action: "checkout",
    githubPrNumber: 123,
    requestId: "req-worktree-ref",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "create_jagentdesk_worktree_response",
      payload: {
        requestId: request.requestId,
        workspace: null,
        error: "worktree ref fields sentinel",
        setupTerminalId: null,
      },
    }),
  );

  await expect(createPromise).resolves.toEqual({
    requestId: request.requestId,
    workspace: null,
    error: "worktree ref fields sentinel",
    setupTerminalId: null,
  });
});

test("omitting create_jagentdesk_worktree_request worktree base-ref fields preserves legacy wire shape", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const createPromise = client.createJAgentDeskWorktree(
    {
      cwd: "/tmp/project",
      worktreeSlug: "feature-a",
    },
    "req-worktree-legacy",
  );

  expect(assertStr(mock.sent[0])).toBe(
    JSON.stringify({
      type: "session",
      message: {
        type: "create_jagentdesk_worktree_request",
        cwd: "/tmp/project",
        worktreeSlug: "feature-a",
        requestId: "req-worktree-legacy",
      },
    }),
  );

  mock.triggerMessage(
    wrapSessionMessage({
      type: "create_jagentdesk_worktree_response",
      payload: {
        requestId: "req-worktree-legacy",
        workspace: null,
        error: "legacy worktree shape sentinel",
        setupTerminalId: null,
      },
    }),
  );

  await expect(createPromise).resolves.toEqual({
    requestId: "req-worktree-legacy",
    workspace: null,
    error: "legacy worktree shape sentinel",
    setupTerminalId: null,
  });
});

test("sends explicit shutdown_server_request via shutdownServer", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  expect(typeof client.shutdownServer).toBe("function");
  const promise = client.shutdownServer({ requestId: "req-shutdown-1" });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "shutdown_server_request",
    requestId: "req-shutdown-1",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "shutdown_requested",
        clientId: "clsk_unit_test",
        requestId: "req-shutdown-1",
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    status: "shutdown_requested",
    clientId: "clsk_unit_test",
    requestId: "req-shutdown-1",
  });
});

test("restartServer remains restart-only and sends restart_server_request", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.restartServer("settings_update", "req-restart-1");

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "restart_server_request",
    reason: "settings_update",
    requestId: "req-restart-1",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "restart_requested",
        clientId: "clsk_unit_test",
        reason: "settings_update",
        requestId: "req-restart-1",
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    status: "restart_requested",
    clientId: "clsk_unit_test",
    reason: "settings_update",
    requestId: "req-restart-1",
  });
});

test("transitions out of connecting when connect timeout elapses", async () => {
  useHeartbeatClock();
  try {
    const logger = createMockLogger();
    const mock = createMockTransport();

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      connectTimeoutMs: 100,
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const pendingConnect = client.connect().then(
      () => ({ ok: true as const }),
      (error) => ({ ok: false as const, error }),
    );
    expect(client.getConnectionState().status).toBe("connecting");

    await vi.advanceTimersByTimeAsync(120);
    const result = await pendingConnect;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(Error);
      if (result.error instanceof Error) {
        expect(result.error.message).toContain("Connection timed out");
      }
    }
    expect(client.getConnectionState().status).toBe("disconnected");
  } finally {
    vi.useRealTimers();
  }
});

test("reconnects after WebSocket close with replaced-by-new-connection reason", async () => {
  useHeartbeatClock();
  try {
    const logger = createMockLogger();
    const first = createMockTransport();
    const second = createMockTransport();
    const transports = [first, second];
    let transportIndex = 0;

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_test",
      logger,
      reconnect: {
        enabled: true,
        baseDelayMs: 5,
        maxDelayMs: 5,
      },
      transportFactory: () => {
        const next = transports[Math.min(transportIndex, transports.length - 1)];
        transportIndex += 1;
        return next.transport;
      },
    });
    clients.push(client);

    const connectPromise = client.connect();
    first.triggerOpen();
    await connectPromise;
    expect(client.getConnectionState().status).toBe("connected");

    first.triggerClose({ code: 1008, reason: "Replaced by new connection" });
    expect(client.getConnectionState().status).toBe("disconnected");

    await vi.advanceTimersByTimeAsync(10);
    expect(client.getConnectionState().status).toBe("connecting");

    second.triggerOpen();
    expect(client.getConnectionState().status).toBe("connected");
  } finally {
    vi.useRealTimers();
  }
});

test("requires non-empty clientId", () => {
  expect(() => {
    const _client = new DaemonClient({
      url: "ws://relay.test/ws?role=client&serverId=srv_test&v=2",
      clientId: "",
      reconnect: { enabled: false },
    });
    void _client;
  }).toThrow("Daemon client requires a non-empty clientId");
});

test("requires non-empty clientId for direct connections", () => {
  expect(() => {
    const _client = new DaemonClient({
      url: "ws://127.0.0.1:6767/ws",
      clientId: "   ",
      reconnect: { enabled: false },
    });
    void _client;
  }).toThrow("Daemon client requires a non-empty clientId");
});

test("logs configured runtime generation in connection transition events", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    runtimeGeneration: 7,
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const transitionPayloads = logger.debug.mock.calls.filter(
    ([, message]) => message === "DaemonClientTransition",
  );
  expect(transitionPayloads.length).toBeGreaterThan(0);
  for (const [payload] of transitionPayloads) {
    expect(
      z.object({ generation: z.number().nullable().optional() }).parse(payload).generation,
    ).toBe(7);
  }
});

test("subscribes to checkout diff updates via RPC handshake", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.subscribeCheckoutDiff(
    "/tmp/project",
    { mode: "uncommitted" },
    { subscriptionId: "checkout-sub-1" },
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("subscribe_checkout_diff_request");
  expect(request.subscriptionId).toBe("checkout-sub-1");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.compare).toEqual({ mode: "uncommitted" });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "subscribe_checkout_diff_response",
        payload: {
          subscriptionId: "checkout-sub-1",
          cwd: "/tmp/project",
          files: [],
          error: null,
          requestId: request.requestId,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    subscriptionId: "checkout-sub-1",
    cwd: "/tmp/project",
    files: [],
    error: null,
    requestId: request.requestId,
  });
});

test("getCheckoutDiff uses one-shot subscription protocol", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.getCheckoutDiff("/tmp/project", { mode: "base", baseRef: "main" });

  expect(mock.sent).toHaveLength(1);
  const subscribeRequest = parseSentFrame(mock.sent[0]);
  expect(subscribeRequest.type).toBe("subscribe_checkout_diff_request");
  expect(subscribeRequest.cwd).toBe("/tmp/project");
  expect(subscribeRequest.compare).toEqual({
    mode: "base",
    baseRef: "main",
  });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "subscribe_checkout_diff_response",
        payload: {
          subscriptionId: subscribeRequest.subscriptionId,
          cwd: "/tmp/project",
          files: [],
          error: null,
          requestId: subscribeRequest.requestId,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    files: [],
    error: null,
    requestId: subscribeRequest.requestId,
  });

  expect(mock.sent).toHaveLength(2);
  const unsubscribeRequest = parseSentFrame(mock.sent[1]);
  expect(unsubscribeRequest.type).toBe("unsubscribe_checkout_diff_request");
  expect(unsubscribeRequest.subscriptionId).toBe(subscribeRequest.subscriptionId);
});

test("requests branch suggestions via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.getBranchSuggestions(
    { cwd: "/tmp/project", query: "mai", limit: 5 },
    "req-branches",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("branch_suggestions_request");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.query).toBe("mai");
  expect(request.limit).toBe(5);
  expect(request.requestId).toBe("req-branches");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "branch_suggestions_response",
        payload: {
          branches: ["main"],
          error: null,
          requestId: "req-branches",
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    branches: ["main"],
    error: null,
    requestId: "req-branches",
  });
});

test("reads project config via correlated RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.readProjectConfig("/repo/app", "read-project-config-1");

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "read_project_config_request",
    requestId: "read-project-config-1",
    repoRoot: "/repo/app",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "read_project_config_response",
      payload: {
        requestId: "read-project-config-1",
        repoRoot: "/repo/app",
        ok: true,
        config: { worktree: { setup: "npm install" } },
        revision: { mtimeMs: 10, size: 20 },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: "read-project-config-1",
    repoRoot: "/repo/app",
    ok: true,
    config: { worktree: { setup: "npm install" } },
    revision: { mtimeMs: 10, size: 20 },
  });
});

test("writes project config via correlated RPC and returns inline failures", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.writeProjectConfig({
    requestId: "write-project-config-1",
    repoRoot: "/repo/app",
    config: { worktree: { setup: ["npm install"] } },
    expectedRevision: { mtimeMs: 10, size: 20 },
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toEqual({
    type: "write_project_config_request",
    requestId: "write-project-config-1",
    repoRoot: "/repo/app",
    config: { worktree: { setup: ["npm install"] } },
    expectedRevision: { mtimeMs: 10, size: 20 },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "write_project_config_response",
      payload: {
        requestId: "write-project-config-1",
        repoRoot: "/repo/app",
        ok: false,
        error: {
          code: "stale_project_config",
          currentRevision: { mtimeMs: 11, size: 21 },
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: "write-project-config-1",
    repoRoot: "/repo/app",
    ok: false,
    error: {
      code: "stale_project_config",
      currentRevision: { mtimeMs: 11, size: 21 },
    },
  });
});

test("requests directory suggestions via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.getDirectorySuggestions(
    {
      query: "proj",
      limit: 10,
      cwd: "/tmp/project",
      includeFiles: true,
      includeDirectories: true,
      matchMode: "suffix",
    },
    "req-directories",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("directory_suggestions_request");
  expect(request.query).toBe("proj");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.includeFiles).toBe(true);
  expect(request.includeDirectories).toBe(true);
  expect(request.matchMode).toBe("suffix");
  expect(request.limit).toBe(10);
  expect(request.requestId).toBe("req-directories");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "directory_suggestions_response",
        payload: {
          directories: ["/Users/test/projects/jagentdesk"],
          entries: [{ path: "README.md", kind: "file" }],
          error: null,
          requestId: "req-directories",
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    directories: ["/Users/test/projects/jagentdesk"],
    entries: [{ path: "README.md", kind: "file" }],
    error: null,
    requestId: "req-directories",
  });
});

test("requests checkout merge from base via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.checkoutMergeFromBase(
    "/tmp/project",
    { baseRef: "main", requireCleanTarget: true },
    "req-merge-from-base",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("checkout_merge_from_base_request");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.baseRef).toBe("main");
  expect(request.requireCleanTarget).toBe(true);
  expect(request.requestId).toBe("req-merge-from-base");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout_merge_from_base_response",
        payload: {
          cwd: "/tmp/project",
          requestId: "req-merge-from-base",
          success: true,
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    requestId: "req-merge-from-base",
    success: true,
    error: null,
  });
});

test("requests GitHub auto-merge enable via namespaced RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.checkoutGithubSetAutoMerge(
    "/tmp/project",
    { enabled: true, method: "squash" },
    "req-enable-auto-merge",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("checkout.github.set_auto_merge.request");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.enabled).toBe(true);
  expect(request.mergeMethod).toBe("squash");
  expect(request.requestId).toBe("req-enable-auto-merge");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout.github.set_auto_merge.response",
        payload: {
          cwd: "/tmp/project",
          enabled: true,
          requestId: "req-enable-auto-merge",
          success: true,
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    enabled: true,
    requestId: "req-enable-auto-merge",
    success: true,
    error: null,
  });
});

test("requests GitHub auto-merge disable via namespaced RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.checkoutGithubSetAutoMerge(
    "/tmp/project",
    { enabled: false },
    "req-disable-auto-merge",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("checkout.github.set_auto_merge.request");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.enabled).toBe(false);
  expect(request.mergeMethod).toBeUndefined();
  expect(request.requestId).toBe("req-disable-auto-merge");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout.github.set_auto_merge.response",
        payload: {
          cwd: "/tmp/project",
          enabled: false,
          requestId: "req-disable-auto-merge",
          success: true,
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    enabled: false,
    requestId: "req-disable-auto-merge",
    success: true,
    error: null,
  });
});

test("requests GitHub check details via namespaced RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.checkoutGithubGetCheckDetails(
    {
      cwd: "/tmp/project",
      repoOwner: "jagentdesk",
      repoName: "jagentdesk",
      checkRunId: 12345,
      workflowRunId: 456,
    },
    "req-check-details",
  );

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toMatchObject({
    type: "checkout.github.get_check_details.request",
    cwd: "/tmp/project",
    repoOwner: "jagentdesk",
    repoName: "jagentdesk",
    checkRunId: 12345,
    workflowRunId: 456,
    requestId: "req-check-details",
  });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout.github.get_check_details.response",
        payload: {
          cwd: "/tmp/project",
          requestId: "req-check-details",
          success: true,
          details: {
            checkRunId: 12345,
            workflowRunId: 456,
            name: "server-tests",
            status: "completed",
            conclusion: "failure",
            annotations: [],
            failedJobs: [],
            truncated: false,
          },
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    requestId: "req-check-details",
    success: true,
    details: {
      checkRunId: 12345,
      workflowRunId: 456,
      name: "server-tests",
      status: "completed",
      conclusion: "failure",
      annotations: [],
      failedJobs: [],
      truncated: false,
    },
    error: null,
  });
});

test("requests checkout pull via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.checkoutPull("/tmp/project", "req-pull");

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("checkout_pull_request");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.requestId).toBe("req-pull");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout_pull_response",
        payload: {
          cwd: "/tmp/project",
          requestId: "req-pull",
          success: true,
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    cwd: "/tmp/project",
    requestId: "req-pull",
    success: true,
    error: null,
  });
});

test("renames a branch via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.renameBranch({
    cwd: "/tmp/project",
    branch: "feature/new-name",
    requestId: "req-rename-branch",
  });

  expect(mock.sent).toHaveLength(1);
  const request = JSON.parse(mock.sent[0]) as {
    type: "session";
    message: {
      type: "checkout.rename_branch.request";
      cwd: string;
      branch: string;
      requestId: string;
    };
  };
  expect(request.message.type).toBe("checkout.rename_branch.request");
  expect(request.message.cwd).toBe("/tmp/project");
  expect(request.message.branch).toBe("feature/new-name");
  expect(request.message.requestId).toBe("req-rename-branch");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout.rename_branch.response",
        payload: {
          requestId: "req-rename-branch",
          success: true,
          cwd: "/tmp/project",
          currentBranch: "feature/new-name",
          error: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: "req-rename-branch",
    success: true,
    cwd: "/tmp/project",
    currentBranch: "feature/new-name",
    error: null,
  });
});

test("returns renameBranch business failures", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.renameBranch({
    cwd: "/tmp/project",
    branch: "already-exists",
    requestId: "req-rename-branch-fail",
  });

  expect(mock.sent).toHaveLength(1);

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "checkout.rename_branch.response",
        payload: {
          requestId: "req-rename-branch-fail",
          success: false,
          cwd: "/tmp/project",
          currentBranch: null,
          error: { code: "NOT_ALLOWED", message: "Branch already exists" },
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: "req-rename-branch-fail",
    success: false,
    cwd: "/tmp/project",
    currentBranch: null,
    error: { code: "NOT_ALLOWED", message: "Branch already exists" },
  });
});

test("resubscribes checkout diff streams after reconnect", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const internal = client as unknown as {
    checkoutDiffSubscriptions: Map<
      string,
      { cwd: string; compare: { mode: "uncommitted" | "base"; baseRef?: string } }
    >;
  };
  internal.checkoutDiffSubscriptions.set("checkout-sub-1", {
    cwd: "/tmp/project",
    compare: { mode: "base", baseRef: "main" },
  });

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("subscribe_checkout_diff_request");
  expect(request.subscriptionId).toBe("checkout-sub-1");
  expect(request.cwd).toBe("/tmp/project");
  expect(request.compare).toEqual({ mode: "base", baseRef: "main" });
  expect(typeof request.requestId).toBe("string");
  expect(z.string().parse(request.requestId).length).toBeGreaterThan(0);
});

test("fetches agents via RPC with filters, sort, and pagination", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.fetchAgents({
    filter: { labels: { surface: "workspace" } },
    sort: [
      { key: "status_priority", direction: "asc" },
      { key: "created_at", direction: "desc" },
    ],
    page: { limit: 25, cursor: "cursor-1" },
    subscribe: { subscriptionId: "sub-1" },
  });

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("fetch_agents_request");
  expect(request.sort).toEqual([
    { key: "status_priority", direction: "asc" },
    { key: "created_at", direction: "desc" },
  ]);
  expect(request.page).toEqual({ limit: 25, cursor: "cursor-1" });
  expect(request.subscribe).toEqual({ subscriptionId: "sub-1" });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "fetch_agents_response",
        payload: {
          requestId: request.requestId,
          subscriptionId: "sub-1",
          entries: [],
          pageInfo: {
            nextCursor: null,
            prevCursor: "cursor-1",
            hasMore: false,
          },
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: request.requestId,
    subscriptionId: "sub-1",
    entries: [],
    pageInfo: {
      nextCursor: null,
      prevCursor: "cursor-1",
      hasMore: false,
    },
  });
});

test("detaches an agent through the namespaced detach RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.detachAgent("child-agent");

  expect(mock.sent).toHaveLength(1);
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toMatchObject({
    type: "agent.detach.request",
    agentId: "child-agent",
  });
  expect(typeof request.requestId).toBe("string");

  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent.detach.response",
      payload: {
        requestId: request.requestId,
        agentId: "child-agent",
        accepted: true,
        error: null,
      },
    }),
  );

  await expect(promise).resolves.toBeUndefined();
});

test.each([undefined, false, true])(
  "sends active-scoped fetch_agents_request with includeBackground=%s",
  async (includeBackground) => {
    const logger = createMockLogger();
    const mock = createMockTransport();

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen();
    await connectPromise;

    const promise = client.fetchAgents({
      scope: "active",
      includeBackground,
      page: { limit: 50 },
    });

    expect(mock.sent).toHaveLength(1);
    const request = parseSentFrame(mock.sent[0]);
    expect(request).toMatchObject({
      type: "fetch_agents_request",
      scope: "active",
    });
    expect(request.includeBackground).toBe(includeBackground);

    mock.triggerMessage(
      JSON.stringify({
        type: "session",
        message: {
          type: "fetch_agents_response",
          payload: {
            requestId: request.requestId,
            entries: [],
            pageInfo: {
              nextCursor: null,
              prevCursor: null,
              hasMore: false,
            },
          },
        },
      }),
    );

    await expect(promise).resolves.toMatchObject({
      requestId: request.requestId,
      entries: [],
    });
  },
);

test.each([undefined, false, true])(
  "fetches paginated agent history with includeBackground=%s",
  async (includeBackground) => {
    const logger = createMockLogger();
    const mock = createMockTransport();

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen();
    await connectPromise;

    const promise = client.fetchAgentHistory({
      includeBackground,
      page: { limit: 25, cursor: "cursor-1" },
      sort: [{ key: "updated_at", direction: "desc" }],
    });

    expect(mock.sent).toHaveLength(1);
    const request = parseSentFrame(mock.sent[0]);
    expect(request.type).toBe("fetch_agent_history_request");
    expect(request.includeBackground).toBe(includeBackground);
    expect(request.page).toEqual({ limit: 25, cursor: "cursor-1" });

    mock.triggerMessage(
      JSON.stringify({
        type: "session",
        message: {
          type: "fetch_agent_history_response",
          payload: {
            requestId: request.requestId,
            entries: [],
            pageInfo: {
              nextCursor: null,
              prevCursor: "cursor-1",
              hasMore: false,
            },
          },
        },
      }),
    );

    await expect(promise).resolves.toEqual({
      requestId: request.requestId,
      entries: [],
      pageInfo: {
        nextCursor: null,
        prevCursor: "cursor-1",
        hasMore: false,
      },
    });
  },
);

test("fetches scoped recent provider sessions", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.fetchRecentProviderSessions({
    cwd: "/tmp/repo",
    providers: ["my-claude"],
    since: "2026-04-30T00:00:00.000Z",
    limit: 25,
    query: "invoice",
  });

  expect(mock.sent).toHaveLength(1);
  const request = JSON.parse(String(mock.sent[0])) as {
    type: "session";
    message: {
      type: "fetch_recent_provider_sessions_request";
      requestId: string;
      cwd?: string;
      providers?: string[];
      since?: string;
      limit?: number;
      query?: string;
    };
  };
  expect(request.message).toMatchObject({
    type: "fetch_recent_provider_sessions_request",
    cwd: "/tmp/repo",
    providers: ["my-claude"],
    since: "2026-04-30T00:00:00.000Z",
    limit: 25,
    query: "invoice",
  });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "fetch_recent_provider_sessions_response",
        payload: {
          requestId: request.message.requestId,
          entries: [
            {
              providerId: "codex",
              providerLabel: "Codex",
              providerHandleId: "thread-1",
              cwd: "/tmp/repo",
              title: "Import me",
              firstPromptPreview: "first prompt",
              lastPromptPreview: "last prompt",
              lastActivityAt: "2026-04-30T12:34:56.000Z",
            },
          ],
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    requestId: request.message.requestId,
    entries: [
      {
        providerId: "codex",
        providerLabel: "Codex",
        providerHandleId: "thread-1",
        cwd: "/tmp/repo",
        title: "Import me",
        firstPromptPreview: "first prompt",
        lastPromptPreview: "last prompt",
        lastActivityAt: "2026-04-30T12:34:56.000Z",
      },
    ],
  });
});

test.each([
  {
    scenario: "successful rows after the default RPC deadline",
    delayMs: 61_000,
    payload: {
      requestId: "recent-listing-deadline",
      entries: [
        {
          providerId: "slow-acp",
          providerLabel: "Slow ACP",
          providerHandleId: "slow-session",
          cwd: "/tmp/import-listing",
          title: "Slow provider session",
          firstPromptPreview: null,
          lastPromptPreview: null,
          lastActivityAt: "2026-04-30T12:34:56.000Z",
        },
      ],
    },
  },
  {
    scenario: "the server's provider timeout after ninety seconds",
    delayMs: 90_001,
    payload: {
      requestId: "recent-listing-deadline",
      entries: [],
      providerErrors: [
        {
          provider: "slow-acp",
          message: "Timed out listing importable sessions for provider 'slow-acp' after 90000ms",
        },
      ],
    },
  },
])("recent provider listing receives $scenario", async ({ delayMs, payload }) => {
  useHeartbeatClock();
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_import_listing_deadline",
    reconnect: { enabled: false },
    transportFactory: () => transport.transport,
  });
  clients.push(client);
  const connected = client.connect();
  transport.triggerOpen();
  await connected;

  const outcome = client
    .fetchRecentProviderSessions({
      requestId: "recent-listing-deadline",
      providers: ["slow-acp"],
      limit: 1,
    })
    .then(
      (response) => ({ status: "success", response }),
      (error: unknown) => ({ status: "error", error }),
    );

  await vi.advanceTimersByTimeAsync(delayMs);
  transport.triggerMessage(
    wrapSessionMessage({ type: "fetch_recent_provider_sessions_response", payload }),
  );

  expect(await outcome).toEqual({ status: "success", response: payload });
  expect(client.isConnected).toBe(true);
});

test("recent provider listing still expires when the daemon never answers", async () => {
  useHeartbeatClock();
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_import_listing_no_response",
    reconnect: { enabled: false },
    transportFactory: () => transport.transport,
  });
  clients.push(client);
  const connected = client.connect();
  transport.triggerOpen();
  await connected;

  const errors: unknown[] = [];
  const listing = client
    .fetchRecentProviderSessions({ providers: ["slow-acp"] })
    .catch((error: unknown) => {
      errors.push(error);
    });

  await vi.advanceTimersByTimeAsync(90_001);
  expect(errors).toEqual([]);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(errors).toEqual([
    expect.objectContaining({
      name: "DaemonConnectionError",
      code: "DAEMON_REQUEST_TIMEOUT",
    }),
  ]);
  await listing;
  expect(client.isConnected).toBe(true);
});

test("imports an agent by provider handle id", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.importAgent({
    providerId: "custom-codex",
    providerHandleId: "thread-1",
    cwd: "/tmp/repo",
  });

  expect(mock.sent).toHaveLength(1);
  const request = JSON.parse(String(mock.sent[0])) as {
    type: "session";
    message: {
      type: "import_agent_request";
      requestId: string;
      providerId?: string;
      providerHandleId?: string;
      sessionId?: string;
      cwd?: string;
    };
  };
  expect(request.message).toMatchObject({
    type: "import_agent_request",
    providerId: "custom-codex",
    providerHandleId: "thread-1",
    cwd: "/tmp/repo",
  });
  expect(request.message).not.toHaveProperty("sessionId");

  mock.triggerMessage(
    wrapSessionMessage({
      type: "status",
      payload: {
        status: "agent_resumed",
        requestId: request.message.requestId,
        agentId: "agent-1",
        timelineSize: 0,
        agent: {
          id: "agent-1",
          provider: "custom-codex",
          cwd: "/tmp/repo",
          model: null,
          features: [],
          thinkingOptionId: null,
          effectiveThinkingOptionId: null,
          createdAt: "2026-04-30T00:00:00.000Z",
          updatedAt: "2026-04-30T00:00:00.000Z",
          lastUserMessageAt: null,
          status: "idle",
          capabilities: {
            supportsStreaming: false,
            supportsSessionPersistence: false,
            supportsDynamicModes: false,
            supportsMcpServers: false,
            supportsReasoningStream: false,
            supportsToolInvocations: false,
          },
          currentModeId: null,
          availableModes: [],
          pendingPermissions: [],
          persistence: {
            provider: "custom-codex",
            sessionId: "thread-1",
            nativeHandle: "thread-1",
          },
          title: null,
          labels: {},
          requiresAttention: false,
          attentionReason: null,
        },
      },
    }),
  );

  await expect(promise).resolves.toMatchObject({
    id: "agent-1",
    provider: "custom-codex",
  });
});

test("uses server-provided dictation finish timeout budget", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const finishPromise = client.finishDictationStream("dict-1", 0);
  const finishError = finishPromise.then(
    () => null,
    (error) => error,
  );

  expect(mock.sent).toHaveLength(1);
  mock.triggerMessage(
    wrapSessionMessage({
      type: "dictation_stream_finish_accepted",
      payload: {
        dictationId: "dict-1",
        timeoutMs: 100,
      },
    }),
  );

  await vi.advanceTimersByTimeAsync(5_101);
  const error = await finishError;
  expect(error).toBeInstanceOf(Error);
  if (error instanceof Error) {
    expect(error.message).toContain("Timeout waiting for dictation finalization (5100ms)");
  }

  vi.useRealTimers();
});

test("resolves dictation finish when final arrives after finish accepted", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const finishPromise = client.finishDictationStream("dict-2", 1);
  expect(mock.sent).toHaveLength(1);

  mock.triggerMessage(
    wrapSessionMessage({
      type: "dictation_stream_finish_accepted",
      payload: {
        dictationId: "dict-2",
        timeoutMs: 1000,
      },
    }),
  );
  mock.triggerMessage(
    wrapSessionMessage({
      type: "dictation_stream_final",
      payload: {
        dictationId: "dict-2",
        text: "hello",
      },
    }),
  );

  await expect(finishPromise).resolves.toEqual({
    dictationId: "dict-2",
    text: "hello",
  });
});

test("cancels waiters when send fails (no leaked timeouts)", async () => {
  useHeartbeatClock();
  const logger = createMockLogger();
  const mock = createMockTransport();
  let sendCount = 0;

  const transportFactory = () => ({
    ...mock.transport,
    send: () => {
      sendCount += 1;
      if (sendCount > 1) {
        throw new Error("boom");
      }
    },
  });

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.getCheckoutStatus("/tmp/project");
  await expect(promise).rejects.toThrow("boom");

  // Ensure we didn't leave a waiter behind that will reject later.
  const internal = client as unknown as { waiters: Set<unknown> };
  expect(internal.waiters.size).toBe(0);

  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

test("lists available providers via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.listAvailableProviders();
  expect(mock.sent).toHaveLength(1);

  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("list_available_providers_request");

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "list_available_providers_response",
        payload: {
          providers: [
            { provider: "claude", available: true, error: null },
            { provider: "codex", available: false, error: "Missing binary" },
          ],
          error: null,
          fetchedAt: "2026-02-12T00:00:00.000Z",
          requestId: request.requestId,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    providers: [
      { provider: "claude", available: true, error: null },
      { provider: "codex", available: false, error: "Missing binary" },
    ],
    error: null,
    fetchedAt: "2026-02-12T00:00:00.000Z",
    requestId: request.requestId,
  });
});

test("requests provider snapshots conditionally and expands the compact response", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_provider_snapshot_test",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.getProvidersSnapshot({ cwd: "/repo", ifNoneMatch: "previous-hash" });
  const request = parseSentFrame(mock.sent[0]);
  expect(request).toMatchObject({
    type: "get_providers_snapshot_request",
    cwd: "/repo",
    ifNoneMatch: "previous-hash",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "get_providers_snapshot_response",
      payload: {
        entries: [],
        compactSnapshot: {
          entries: [
            {
              provider: "pi",
              status: "ready",
              enabled: true,
              models: [
                { id: "model-a", label: "Model A", thinkingSet: 0 },
                { id: "model-b", label: "Model B", thinkingSet: 0 },
              ],
            },
          ],
          thinkingSets: [
            {
              options: [{ id: "high", label: "High", isDefault: true }],
              defaultOptionId: "high",
            },
          ],
        },
        snapshotHash: "next-hash",
        generatedAt: "2026-08-04T00:00:00.000Z",
        requestId: request.requestId,
      },
    }),
  );

  const response = await promise;
  expect(response.entries[0]?.models).toEqual([
    {
      provider: "pi",
      id: "model-a",
      label: "Model A",
      thinkingOptions: [{ id: "high", label: "High", isDefault: true }],
      defaultThinkingOptionId: "high",
    },
    {
      provider: "pi",
      id: "model-b",
      label: "Model B",
      thinkingOptions: [{ id: "high", label: "High", isDefault: true }],
      defaultThinkingOptionId: "high",
    },
  ]);
  expect(response.entries[0]?.models?.[0]?.thinkingOptions).toBe(
    response.entries[0]?.models?.[1]?.thinkingOptions,
  );
});

test("lists commands with draft config via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.listCommands({
    agentId: "__new_agent__",
    draftConfig: {
      provider: "codex",
      cwd: "/tmp/project",
      modeId: "bypassPermissions",
      model: "gpt-5",
      thinkingOptionId: "off",
    },
  });
  expect(mock.sent).toHaveLength(1);

  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("list_commands_request");
  expect(request.agentId).toBe("__new_agent__");
  expect(request.draftConfig).toEqual({
    provider: "codex",
    cwd: "/tmp/project",
    modeId: "bypassPermissions",
    model: "gpt-5",
    thinkingOptionId: "off",
  });

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "list_commands_response",
        payload: {
          agentId: "__new_agent__",
          commands: [{ name: "help", description: "Show help", argumentHint: "" }],
          error: null,
          requestId: request.requestId,
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    agentId: "__new_agent__",
    commands: [{ name: "help", description: "Show help", argumentHint: "" }],
    error: null,
    requestId: request.requestId,
  });
});

test("lists commands with explicit requestId via RPC", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.listCommands({
    agentId: "agent-1",
    requestId: "req-commands",
  });
  expect(mock.sent).toHaveLength(1);

  const request = parseSentFrame(mock.sent[0]);
  expect(request.type).toBe("list_commands_request");
  expect(request.agentId).toBe("agent-1");
  expect(request.requestId).toBe("req-commands");
  expect(request.draftConfig).toBeUndefined();

  mock.triggerMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "list_commands_response",
        payload: {
          agentId: "agent-1",
          commands: [],
          error: null,
          requestId: "req-commands",
        },
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    agentId: "agent-1",
    commands: [],
    error: null,
    requestId: "req-commands",
  });
});

test("preserves legacy listCommands id overload", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.listCommands("agent-1", "req-commands-legacy");

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "list_commands_request",
    requestId: "req-commands-legacy",
    agentId: "agent-1",
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "list_commands_response",
      payload: {
        agentId: "agent-1",
        commands: [],
        error: null,
        requestId: "req-commands-legacy",
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    agentId: "agent-1",
    commands: [],
    error: null,
    requestId: "req-commands-legacy",
  });
});

test("preserves legacy listCommands options overload", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const promise = client.listCommands("__new_agent__", {
    requestId: "req-commands-draft-legacy",
    draftConfig: {
      provider: "codex",
      cwd: "/tmp/project",
      modeId: "bypassPermissions",
      model: "gpt-5",
      thinkingOptionId: "off",
    },
  });

  expect(parseSentFrame(mock.sent[0])).toEqual({
    type: "list_commands_request",
    requestId: "req-commands-draft-legacy",
    agentId: "__new_agent__",
    draftConfig: {
      provider: "codex",
      cwd: "/tmp/project",
      modeId: "bypassPermissions",
      model: "gpt-5",
      thinkingOptionId: "off",
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "list_commands_response",
      payload: {
        agentId: "__new_agent__",
        commands: [{ name: "help", description: "Show help", argumentHint: "" }],
        error: null,
        requestId: "req-commands-draft-legacy",
      },
    }),
  );

  await expect(promise).resolves.toEqual({
    agentId: "__new_agent__",
    commands: [{ name: "help", description: "Show help", argumentHint: "" }],
    error: null,
    requestId: "req-commands-draft-legacy",
  });
});

test("emits output events for the active terminal stream", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const seen: string[] = [];
  const unsubscribe = client.onTerminalStreamEvent((event) => {
    if (event.type !== "output") {
      return;
    }
    seen.push(new TextDecoder().decode(event.data));
  });

  const subscribePromise = client.subscribeTerminal("term-1", "sub-1");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-1",
        slot: 11,
        error: null,
        requestId: "sub-1",
      },
    }),
  );
  await subscribePromise;
  expect(parseSentFrame(mock.sent.at(-1)).restore).toEqual({ mode: "full-snapshot" });

  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      slot: 11,
      payload: new TextEncoder().encode("hello"),
    }),
  );

  expect(seen).toEqual(["hello"]);
  expect(mock.sent).toHaveLength(1);
  unsubscribe();
});

test("ignores retired JSON snapshot frames for the subscribed terminal stream", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const snapshots: unknown[] = [];
  client.onTerminalStreamEvent((event) => {
    snapshots.push(event);
  });

  const subscribePromise = client.subscribeTerminal("term-1", "sub-2");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-1",
        slot: 12,
        error: null,
        requestId: "sub-2",
      },
    }),
  );
  await subscribePromise;

  const state = {
    rows: 1,
    cols: 5,
    grid: [[{ char: "h" }, { char: "e" }, { char: "l" }, { char: "l" }, { char: "o" }]],
    scrollback: [],
    cursor: { row: 0, col: 5 },
  };
  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Snapshot,
      slot: 12,
      payload: encodeTerminalSnapshotPayload(state),
    }),
  );

  expect(snapshots).toEqual([]);
});

test("sends input and resize frames for the subscribed terminal slot", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const subscribePromise = client.subscribeTerminal("term-1", "sub-3");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-1",
        slot: 13,
        error: null,
        requestId: "sub-3",
      },
    }),
  );
  await subscribePromise;
  mock.sent.length = 0;

  client.sendTerminalInput("term-1", {
    type: "input",
    data: "echo hello\r",
  });
  client.sendTerminalInput("term-1", {
    type: "resize",
    rows: 24,
    cols: 80,
    intent: "update",
  });

  const inputFrame = decodeTerminalStreamFrame(asUint8Array(mock.sent[0])!);
  const resizeFrame = decodeTerminalStreamFrame(asUint8Array(mock.sent[1])!);

  expect(inputFrame?.opcode).toBe(TerminalStreamOpcode.Input);
  expect(inputFrame?.slot).toBe(13);
  expect(new TextDecoder().decode(inputFrame?.payload ?? new Uint8Array())).toBe("echo hello\r");
  expect(resizeFrame?.opcode).toBe(TerminalStreamOpcode.Resize);
  expect(resizeFrame?.slot).toBe(13);
  expect(decodeTerminalResizePayload(resizeFrame?.payload ?? new Uint8Array())).toEqual({
    rows: 24,
    cols: 80,
    intent: "update",
  });
});

test("routes concurrent terminal stream frames by slot", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const seen: string[] = [];
  client.onTerminalStreamEvent((event) => {
    if (event.type !== "output") {
      return;
    }
    seen.push(`${event.terminalId}:${new TextDecoder().decode(event.data)}`);
  });

  const subscribeFirstPromise = client.subscribeTerminal("term-1", "sub-multi-1");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-1",
        slot: 21,
        error: null,
        requestId: "sub-multi-1",
      },
    }),
  );
  await subscribeFirstPromise;

  const subscribeSecondPromise = client.subscribeTerminal("term-2", "sub-multi-2");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-2",
        slot: 22,
        error: null,
        requestId: "sub-multi-2",
      },
    }),
  );
  await subscribeSecondPromise;
  mock.sent.length = 0;

  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      slot: 22,
      payload: new TextEncoder().encode("beta"),
    }),
  );
  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      slot: 21,
      payload: new TextEncoder().encode("alpha"),
    }),
  );

  client.sendTerminalInput("term-2", {
    type: "input",
    data: "echo beta\r",
  });
  client.sendTerminalInput("term-1", {
    type: "resize",
    rows: 10,
    cols: 20,
  });

  const inputFrame = decodeTerminalStreamFrame(asUint8Array(mock.sent[0])!);
  const resizeFrame = decodeTerminalStreamFrame(asUint8Array(mock.sent[1])!);

  expect(seen).toEqual(["term-2:beta", "term-1:alpha"]);
  expect(inputFrame?.opcode).toBe(TerminalStreamOpcode.Input);
  expect(inputFrame?.slot).toBe(22);
  expect(resizeFrame?.opcode).toBe(TerminalStreamOpcode.Resize);
  expect(resizeFrame?.slot).toBe(21);
});

test("ignores terminal stream frames after terminal_stream_exit", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const seen: string[] = [];
  const unsubscribe = client.onTerminalStreamEvent((event) => {
    if (event.type !== "output") {
      return;
    }
    seen.push(new TextDecoder().decode(event.data));
  });

  const subscribePromise = client.subscribeTerminal("term-1", "sub-4");
  mock.triggerMessage(
    wrapSessionMessage({
      type: "subscribe_terminal_response",
      payload: {
        terminalId: "term-1",
        slot: 14,
        error: null,
        requestId: "sub-4",
      },
    }),
  );
  await subscribePromise;

  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      slot: 14,
      payload: new TextEncoder().encode("before-exit"),
    }),
  );
  expect(seen).toEqual(["before-exit"]);

  mock.triggerMessage(
    wrapSessionMessage({
      type: "terminal_stream_exit",
      payload: {
        terminalId: "term-1",
      },
    }),
  );

  mock.triggerMessage(
    encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      slot: 14,
      payload: new TextEncoder().encode("after-exit"),
    }),
  );

  expect(seen).toEqual(["before-exit"]);
  unsubscribe();
});

test("parses canonical agent_stream tool_call payloads without crashing", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const received: unknown[] = [];
  const unsubscribe = client.on("agent_stream", (msg) => {
    received.push(msg);
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent_stream",
      payload: {
        agentId: "agent_cli",
        timestamp: "2026-02-08T20:20:00.000Z",
        event: {
          type: "timeline",
          provider: "codex",
          item: {
            type: "tool_call",
            callId: "call_cli_stream",
            name: "shell",
            status: "running",
            detail: {
              type: "shell",
              command: "pwd",
            },
            error: null,
          },
        },
      },
    }),
  );

  unsubscribe();

  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({
    payload: {
      event: {
        item: {
          status: "running",
          error: null,
          detail: { type: "shell" },
        },
      },
    },
  });
  expect(logger.warn).not.toHaveBeenCalled();
});

test("drops legacy agent_stream tool_call payloads and logs validation warning", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const received: unknown[] = [];
  const unsubscribe = client.on("agent_stream", (msg) => {
    received.push(msg);
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent_stream",
      payload: {
        agentId: "agent_cli",
        timestamp: "2026-02-08T20:20:00.000Z",
        event: {
          type: "timeline",
          provider: "codex",
          item: {
            type: "tool_call",
            callId: "call_cli_stream_legacy",
            name: "shell",
            status: "inProgress",
            detail: {
              type: "unknown",
              input: { command: "pwd" },
              output: null,
            },
          },
        },
      },
    }),
  );

  unsubscribe();

  expect(received).toHaveLength(0);
  expect(logger.warn).toHaveBeenCalled();
});

test("parses canonical fetch_agent_timeline_response payloads without crashing", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const received: unknown[] = [];
  const unsubscribe = client.on("fetch_agent_timeline_response", (msg) => {
    received.push(msg);
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "fetch_agent_timeline_response",
      payload: {
        requestId: "req-1",
        agentId: "agent_cli",
        agent: null,
        direction: "tail",
        projection: "projected",
        epoch: "epoch-1",
        reset: false,
        staleCursor: false,
        gap: false,
        window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
        startCursor: { epoch: "epoch-1", seq: 1 },
        endCursor: { epoch: "epoch-1", seq: 1 },
        hasOlder: false,
        hasNewer: false,
        entries: [
          {
            timestamp: "2026-02-08T20:20:00.000Z",
            provider: "codex",
            seqStart: 1,
            seqEnd: 1,
            sourceSeqRanges: [{ startSeq: 1, endSeq: 1 }],
            collapsed: [],
            item: {
              type: "tool_call",
              callId: "call_cli_snapshot",
              name: "shell",
              status: "running",
              detail: {
                type: "shell",
                command: "pwd",
              },
              error: null,
            },
          },
        ],
        error: null,
      },
    }),
  );

  unsubscribe();

  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({
    payload: {
      entries: [
        {
          item: {
            type: "tool_call",
            status: "running",
            error: null,
            detail: { type: "shell" },
          },
        },
      ],
    },
  });
  expect(logger.warn).not.toHaveBeenCalled();
});

test("rejects and logs a correlated response that violates the protocol schema", async () => {
  const mock = createMockTransport();
  const warnings: string[] = [];
  const logger: Logger = {
    ...noopLogger,
    warn: (_fields, message) => warnings.push(message ?? ""),
  };

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const response = client.fetchAgentTimeline("agent_cli", {
    requestId: "req-invalid",
    timeout: 1,
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "fetch_agent_timeline_response",
      payload: {
        requestId: "req-invalid",
        agentId: "agent_cli",
        agent: null,
        direction: "tail",
        projection: "projected",
        epoch: "epoch-1",
        reset: false,
        staleCursor: false,
        gap: false,
        window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
        startCursor: { epoch: "epoch-1", seq: 1 },
        endCursor: { epoch: "epoch-1", seq: 1 },
        hasOlder: false,
        hasNewer: false,
        entries: [
          {
            timestamp: "2026-02-08T20:20:00.000Z",
            provider: "codex",
            seqStart: 1,
            seqEnd: 1,
            sourceSeqRanges: [{ startSeq: 1, endSeq: 1 }],
            collapsed: [],
            // A known item type missing its required text is a producer bug, not a newer variant.
            item: { type: "assistant_message" },
          },
        ],
        error: null,
      },
    }),
  );

  await expect(response).rejects.toMatchObject({
    requestId: "req-invalid",
    message: expect.stringMatching(/validation/i),
  });
  expect(warnings).toEqual(["Message validation failed"]);
});

test("resolves a timeline page from a newer daemon without the entries it does not recognize", async () => {
  const mock = createMockTransport();
  const warnings: Array<{ fields: unknown; message: string }> = [];
  const logger: Logger = {
    ...noopLogger,
    warn: (fields, message) => warnings.push({ fields, message: message ?? "" }),
  };
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const entry = (seq: number, item: Record<string, unknown>) => ({
    timestamp: "2026-11-29T00:00:00.000Z",
    provider: "codex",
    seqStart: seq,
    seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }],
    collapsed: [],
    item,
  });
  const response = client.fetchAgentTimeline("agent_cli", { requestId: "req-newer" });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "fetch_agent_timeline_response",
      payload: {
        requestId: "req-newer",
        agentId: "agent_cli",
        agent: null,
        direction: "tail",
        projection: "projected",
        epoch: "epoch-1",
        reset: false,
        staleCursor: false,
        gap: false,
        window: { minSeq: 1, maxSeq: 3, nextSeq: 4 },
        startCursor: { epoch: "epoch-1", seq: 1 },
        endCursor: { epoch: "epoch-1", seq: 3 },
        hasOlder: false,
        hasNewer: false,
        entries: [
          entry(1, { type: "assistant_message", text: "Before" }),
          entry(2, { type: "hologram", frames: 3 }),
          entry(3, {
            type: "tool_call",
            callId: "call-1",
            name: "shell",
            status: "inProgress",
            error: null,
            detail: { type: "shell", command: "pwd" },
          }),
        ],
        error: null,
        cacheHint: "from a newer daemon",
      },
    }),
  );

  await expect(response).resolves.toMatchObject({
    entries: [{ seqStart: 1, item: { type: "assistant_message", text: "Before" } }],
  });
  expect((await response).entries).toHaveLength(1);
  expect(warnings).toEqual([
    {
      fields: {
        msgType: "fetch_agent_timeline_response",
        skipped: ["message.payload.entries.1", "message.payload.entries.2"],
      },
      message: "Skipped message elements this client does not recognize",
    },
  ]);
});

test("does not reject a request for an invalid correlated progress event", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger: noopLogger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const response = client.updateDaemon("req-update");

  mock.triggerMessage(
    wrapSessionMessage({
      type: "daemon.update.progress",
      payload: {
        requestId: "req-update",
        phase: "verifying",
      },
    }),
  );
  mock.triggerMessage(
    wrapSessionMessage({
      type: "daemon.update.response",
      payload: {
        requestId: "req-update",
        success: true,
        error: null,
        previousVersion: "0.1.106",
        newVersion: "0.1.107",
      },
    }),
  );

  await expect(response).resolves.toMatchObject({
    requestId: "req-update",
    success: true,
  });
});

test("sends subscribe/unsubscribe terminals messages", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  client.subscribeTerminals({ cwd: "/tmp/project" });
  client.unsubscribeTerminals({ cwd: "/tmp/project" });

  expect(mock.sent).toHaveLength(2);
  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "subscribe_terminals_request",
      cwd: "/tmp/project",
    },
  });
  expect(JSON.parse(assertStr(mock.sent[1]))).toEqual({
    type: "session",
    message: {
      type: "unsubscribe_terminals_request",
      cwd: "/tmp/project",
    },
  });
});

test("dispatches terminals_changed events to typed listeners", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const received: Array<{ cwd: string; names: string[] }> = [];
  const unsubscribe = client.on("terminals_changed", (message) => {
    received.push({
      cwd: message.payload.cwd,
      names: message.payload.terminals.map((terminal) => terminal.name),
    });
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "terminals_changed",
      payload: {
        cwd: "/tmp/project",
        terminals: [
          {
            id: "term-1",
            name: "Dev Server",
          },
        ],
      },
    }),
  );

  unsubscribe();

  expect(received).toEqual([
    {
      cwd: "/tmp/project",
      names: ["Dev Server"],
    },
  ]);
});

test("sends provider.usage.list.request and resolves provider.usage.list.response", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const usagePromise = client.listProviderUsage({ requestId: "usage-1" });

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "provider.usage.list.request",
      requestId: "usage-1",
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "provider.usage.list.response",
      payload: {
        requestId: "usage-1",
        fetchedAt: "2026-06-19T00:00:00.000Z",
        providers: [
          {
            providerId: "glm",
            displayName: "GLM coding plan",
            status: "available",
            planLabel: "GLM coding plan",
            windows: [
              {
                id: "biweekly",
                label: "Biweekly",
                usedPct: 23,
                remainingPct: 77,
              },
            ],
          },
        ],
      },
    }),
  );

  await expect(usagePromise).resolves.toEqual({
    requestId: "usage-1",
    fetchedAt: "2026-06-19T00:00:00.000Z",
    providers: [
      {
        providerId: "glm",
        displayName: "GLM coding plan",
        status: "available",
        planLabel: "GLM coding plan",
        windows: [
          {
            id: "biweekly",
            label: "Biweekly",
            usedPct: 23,
            remainingPct: 77,
          },
        ],
      },
    ],
  });
});

test("sends close_items_request and resolves close_items_response", async () => {
  const logger = createMockLogger();
  const mock = createMockTransport();

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_unit_test",
    logger,
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);

  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const responsePromise = client.closeItems(
    {
      agentIds: ["agent-1"],
      terminalIds: ["term-1"],
    },
    "req-close-items",
  );

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: {
      type: "close_items_request",
      agentIds: ["agent-1"],
      terminalIds: ["term-1"],
      requestId: "req-close-items",
    },
  });

  mock.triggerMessage(
    wrapSessionMessage({
      type: "close_items_response",
      payload: {
        agents: [{ agentId: "agent-1", archivedAt: "2026-04-01T00:00:00.000Z" }],
        terminals: [{ terminalId: "term-1", success: true }],
        requestId: "req-close-items",
      },
    }),
  );

  await expect(responsePromise).resolves.toEqual({
    agents: [{ agentId: "agent-1", archivedAt: "2026-04-01T00:00:00.000Z" }],
    terminals: [{ terminalId: "term-1", success: true }],
    requestId: "req-close-items",
  });
});

test("waitForFinish with timeout=0 omits timeoutMs and has no client deadline", async () => {
  useHeartbeatClock();
  try {
    const logger = createMockLogger();
    const mock = createMockTransport();

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen();
    await connectPromise;

    const waitPromise = client.waitForFinish("agent-wait-zero-timeout", 0);

    expect(mock.sent).toHaveLength(1);
    const request = parseSentFrame(mock.sent[0]);
    expect(request.type).toBe("wait_for_finish_request");
    expect(request.agentId).toBe("agent-wait-zero-timeout");
    expect(request).not.toHaveProperty("timeoutMs");

    let settled: "pending" | "resolved" | "rejected" = "pending";
    void waitPromise.then(
      () => {
        settled = "resolved";
        return null;
      },
      () => {
        settled = "rejected";
        return null;
      },
    );

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(settled).toBe("pending");

    mock.triggerMessage(
      wrapSessionMessage({
        type: "wait_for_finish_response",
        payload: {
          requestId: request.requestId,
          status: "idle",
          final: null,
          error: null,
          lastMessage: null,
        },
      }),
    );

    await expect(waitPromise).resolves.toEqual({
      status: "idle",
      final: null,
      error: null,
      lastMessage: null,
    });
  } finally {
    vi.useRealTimers();
  }
});

test("creation lifecycle sends the keyed agent and initial prompt as one intent", async () => {
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "creation-contract",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connected = client.connect();
  transport.triggerOpen({ features: { creationLifecycle: true, agentRequestReceipts: true } });
  await connected;
  const creation = client.createAgent({
    idempotencyKey: "draft-one",
    provider: "codex",
    cwd: "/project",
    workspaceId: "wks_0123456789abcdef",
    initialPrompt: "Start once",
    clientMessageId: "first-message",
  });
  void creation.catch(() => undefined);
  const request = parseSentFrame(transport.sent[0]);
  expect(request).toMatchObject({
    type: "agent.create.request",
    idempotencyKey: "draft-one",
    initialPrompt: "Start once",
    clientMessageId: "first-message",
  });
  transport.triggerMessage(
    wrapSessionMessage({
      type: "agent.create.response",
      payload: { requestId: request.requestId, agent: null, error: "provider unavailable" },
    }),
  );
  await expect(creation).rejects.toThrow("provider unavailable");
  expect(transport.sent).toHaveLength(1);
});

test("creation lifecycle acknowledgement reaches the observer before the final response", async () => {
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "creation-progress",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connected = client.connect();
  transport.triggerOpen({ features: { creationLifecycle: true } });
  await connected;
  const phases: string[] = [];
  const creation = client.createAgent({
    provider: "codex",
    cwd: "/project",
    idempotencyKey: "observe-one",
    onEvent: (snapshot) => phases.push(snapshot.phase),
  });
  void creation.catch(() => undefined);
  const request = parseSentFrame(transport.sent[0]);
  transport.triggerMessage(
    wrapSessionMessage({
      type: "agent.create.update",
      payload: {
        kind: "agent",
        idempotencyKey: "observe-one",
        revision: 0,
        phase: "accepted",
        workspaceId: null,
        agentId: "00000000-0000-4000-8000-000000000001",
        error: null,
      },
    }),
  );
  expect(phases).toEqual(["accepted"]);
  transport.triggerMessage(
    wrapSessionMessage({
      type: "agent.create.response",
      payload: { requestId: request.requestId, agent: null, error: "provider unavailable" },
    }),
  );
  await expect(creation).rejects.toThrow("provider unavailable");
});

test("creation reconnect observation uses connection-owned subscriptions and releases on completion", async () => {
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "creation-reconnect",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const features = { creationLifecycle: true, ownedSubscriptions: true };
  const connect = client.connect();
  transport.triggerOpen({ features });
  await connect;
  const phases: string[] = [];
  const creation = client.createWorkspace({
    idempotencyKey: "reconnect-one",
    source: { kind: "directory", path: "/project" },
    onEvent: (snapshot) => phases.push(snapshot.phase),
  });
  void creation.catch(() => undefined);
  const snapshot = {
    kind: "workspace",
    idempotencyKey: "reconnect-one",
    phase: "accepted",
    revision: 0,
    workspaceId: "wks_0123456789abcdef",
    agentId: null,
    error: null,
  };
  for (const subscriptionId of ["first-connection", "second-connection"]) {
    transport.triggerClose();
    const reconnected = client.connect();
    transport.triggerOpen({ features });
    await reconnected;
    await expect.poll(() => transport.sent.length).toBe(1);
    const request = parseSentFrame(transport.sent[0]);
    expect(request).toMatchObject({
      type: "creation.subscribe.request",
      idempotencyKey: "reconnect-one",
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "creation.subscribe.response",
        payload: {
          requestId: request.requestId,
          subscriptionId,
          snapshot,
          error: null,
        },
      }),
    );
  }
  transport.triggerMessage(
    wrapSessionMessage({
      type: "workspace.create.update",
      payload: {
        ...snapshot,
        subscriptionId: "second-connection",
        revision: 1,
        phase: "failed",
        error: "Provisioning failed",
      },
    }),
  );
  expect(await creation).toMatchObject({ error: "Provisioning failed" });
  await expect.poll(() => transport.sent.length).toBe(2);
  const release = parseSentFrame(transport.sent.at(-1));
  expect(release).toMatchObject({
    type: "subscription.release.request",
    subscriptionId: "second-connection",
  });
  transport.triggerMessage(
    wrapSessionMessage({
      type: "subscription.release.response",
      payload: {
        requestId: release.requestId,
        subscriptionId: "second-connection",
      },
    }),
  );
  expect(phases).toEqual(["accepted", "failed"]);
});

test("uploadFile started while connecting waits for the connection and uploads", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "upload-while-connecting",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    suppressSendErrors: true,
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connection = client.connect();
  expect(client.getConnectionState().status).toBe("connecting");

  const upload = client.uploadFile({
    fileName: "notes.txt",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode("hello world"),
    modifiedAt: "2026-05-02T00:00:00.000Z",
    requestId: "req-upload-connecting",
    chunkSize: 5,
  });
  void upload.catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  mock.triggerOpen();
  await connection;

  await vi.waitFor(() => {
    const frames = mock.sent
      .filter((frame) => typeof frame !== "string")
      .map(assertUint8Array)
      .map(decodeFileTransferFrame);
    expect(frames.map((frame) => frame.opcode)).toEqual([
      FileTransferOpcode.FileBegin,
      FileTransferOpcode.FileChunk,
      FileTransferOpcode.FileChunk,
      FileTransferOpcode.FileChunk,
      FileTransferOpcode.FileEnd,
    ]);
  });
  const requestIndex = mock.sent.findIndex(
    (frame) =>
      typeof frame === "string" && parseSentFrame(frame).requestId === "req-upload-connecting",
  );
  expect(parseSentFrame(mock.sent[requestIndex])).toMatchObject({ type: "file.upload.request" });
  expect(requestIndex).toBeLessThan(mock.sent.findIndex((frame) => typeof frame !== "string"));

  const file = {
    type: "uploaded_file" as const,
    id: "upload_req-upload-connecting",
    fileName: "notes.txt",
    mimeType: "text/plain",
    size: 11,
    path: "/tmp/jagentdesk-uploads/upload_req-upload-connecting/notes.txt",
  };
  mock.triggerMessage(
    wrapSessionMessage({
      type: "file.upload.response",
      payload: { requestId: "req-upload-connecting", file, error: null },
    }),
  );
  await expect(upload).resolves.toEqual({ requestId: "req-upload-connecting", file, error: null });
});

test("uploadFile stops sending chunks when the connection closes between sends", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "upload-interrupted",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connection = client.connect();
  mock.triggerOpen();
  await connection;
  const upload = client.uploadFile({
    fileName: "test.bin",
    mimeType: "application/octet-stream",
    bytes: new Uint8Array(1024 * 1024),
  });
  const rejection = expect(upload).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const beforeClose = mock.sent.length;
  mock.triggerClose();
  await rejection;
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(mock.sent).toHaveLength(beforeClose);
  expect(
    mock.sent
      .filter((frame) => typeof frame !== "string")
      .map(assertUint8Array)
      .map(decodeFileTransferFrame)
      .some((frame) => frame.opcode === FileTransferOpcode.FileEnd),
  ).toBe(false);
});

test("uploadFile outlives the 60s RPC deadline while chunks are still streaming", async () => {
  vi.useFakeTimers();
  try {
    const mock = createMockTransport();
    let releaseSecondChunk: (() => void) | null = null;
    const baseSend = mock.transport.send;
    let chunkCount = 0;
    mock.transport.send = (data) => {
      const result = baseSend(data);
      if (typeof data !== "string") {
        const frame = decodeFileTransferFrame(assertUint8Array(data));
        if (frame.opcode === FileTransferOpcode.FileChunk) {
          chunkCount += 1;
          if (chunkCount === 1) {
            return new Promise<void>((resolve) => {
              releaseSecondChunk = resolve;
            });
          }
        }
      }
      return result;
    };

    const client = new DaemonClient({
      url: "ws://test",
      clientId: "upload-slow-uplink",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      livenessHeartbeat: false,
      transportFactory: () => mock.transport,
    });
    clients.push(client);
    const connection = client.connect();
    mock.triggerOpen();
    await connection;

    const upload = client.uploadFile({
      fileName: "large.jpg",
      mimeType: "image/jpeg",
      bytes: new Uint8Array(10),
      chunkSize: 5,
      requestId: "req-slow-uplink",
    });

    await vi.advanceTimersByTimeAsync(1);
    expect(releaseSecondChunk).not.toBeNull();

    // Exceed the 60s default session RPC timeout while the first chunk is still draining.
    await vi.advanceTimersByTimeAsync(75_000);
    releaseSecondChunk?.();
    await vi.advanceTimersByTimeAsync(10);

    const file = {
      type: "uploaded_file" as const,
      id: "upload_req-slow-uplink",
      fileName: "large.jpg",
      mimeType: "image/jpeg",
      size: 10,
      path: "/tmp/jagentdesk/uploads/upload_req-slow-uplink/large.jpg",
    };
    mock.triggerMessage(
      wrapSessionMessage({
        type: "file.upload.response",
        payload: { requestId: "req-slow-uplink", file, error: null },
      }),
    );

    await expect(upload).resolves.toEqual({
      requestId: "req-slow-uplink",
      file,
      error: null,
    });
  } finally {
    vi.useRealTimers();
  }
});

test("uploadFile times out 60s after FileEnd if the daemon never responds", async () => {
  vi.useFakeTimers();
  try {
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "upload-post-end-timeout",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      livenessHeartbeat: false,
      transportFactory: () => mock.transport,
    });
    clients.push(client);
    const connection = client.connect();
    mock.triggerOpen();
    await connection;

    const upload = client.uploadFile({
      fileName: "hang.jpg",
      mimeType: "image/jpeg",
      bytes: new Uint8Array(10),
      chunkSize: 5,
      requestId: "req-hang",
    });
    const caught = upload.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(10);
    // FileEnd has now been sent; waiting 60s without file.upload.response must time out.
    await vi.advanceTimersByTimeAsync(60_000);

    const error = await caught;
    expect(error).toBeInstanceOf(DaemonConnectionError);
    expect((error as DaemonConnectionError).code).toBe("DAEMON_REQUEST_TIMEOUT");
  } finally {
    vi.useRealTimers();
  }
});

test("uploadFile flushes unpaced transports (supportsDrain=false) via session ping/pong every 1 MiB", async () => {
  const mock = createMockTransport();
  mock.transport.supportsDrain = false;

  const client = new DaemonClient({
    url: "ws://test",
    clientId: "upload-unpaced-android",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    livenessHeartbeat: false,
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connection = client.connect();
  mock.triggerOpen();
  await connection;

  const totalBytes = 2 * 1024 * 1024 + 256 * 1024; // 2.25 MiB -> 2 flush barriers at 1 MiB and 2 MiB
  const upload = client.uploadFile({
    fileName: "photo.png",
    mimeType: "image/png",
    bytes: new Uint8Array(totalBytes),
    requestId: "req-unpaced",
  });

  const sentChunkBytes = () =>
    mock.sent
      .filter((frame) => typeof frame !== "string")
      .map(assertUint8Array)
      .map(decodeFileTransferFrame)
      .filter((frame) => frame.opcode === FileTransferOpcode.FileChunk)
      .reduce((sum, frame) => sum + frame.payload.byteLength, 0);

  const findPingRequests = () =>
    mock.sent
      .filter((frame): frame is string => typeof frame === "string")
      .map((raw) => JSON.parse(raw))
      .filter((env) => env.type === "session" && env.message?.type === "ping")
      .map((env) => env.message.requestId as string);

  // First 1 MiB window must pause and emit a session ping before queuing more chunks.
  await vi.waitFor(() => {
    expect(findPingRequests()).toHaveLength(1);
  });
  expect(sentChunkBytes()).toBe(1024 * 1024);

  // Answer first flush ping -> second 1 MiB window streams and pauses at 2 MiB.
  mock.triggerMessage(
    wrapSessionMessage({
      type: "pong",
      payload: {
        requestId: findPingRequests()[0],
        serverReceivedAt: Date.now(),
        serverSentAt: Date.now(),
      },
    }),
  );

  await vi.waitFor(() => {
    expect(findPingRequests()).toHaveLength(2);
  });
  expect(sentChunkBytes()).toBe(2 * 1024 * 1024);

  // Answer second flush ping -> final 256 KiB and FileEnd are sent.
  mock.triggerMessage(
    wrapSessionMessage({
      type: "pong",
      payload: {
        requestId: findPingRequests()[1],
        serverReceivedAt: Date.now(),
        serverSentAt: Date.now(),
      },
    }),
  );

  await vi.waitFor(() => {
    const frames = mock.sent
      .filter((frame) => typeof frame !== "string")
      .map(assertUint8Array)
      .map(decodeFileTransferFrame);
    expect(frames.at(-1)?.opcode).toBe(FileTransferOpcode.FileEnd);
  });
  expect(sentChunkBytes()).toBe(totalBytes);

  const file = {
    type: "uploaded_file" as const,
    id: "upload_req-unpaced",
    fileName: "photo.png",
    mimeType: "image/png",
    size: totalBytes,
    path: "/tmp/jagentdesk/uploads/upload_req-unpaced/photo.png",
  };
  mock.triggerMessage(
    wrapSessionMessage({
      type: "file.upload.response",
      payload: { requestId: "req-unpaced", file, error: null },
    }),
  );
  await expect(upload).resolves.toEqual({ requestId: "req-unpaced", file, error: null });
});

test("sendAgentMessage and createAgent forward uploaded image attachments with role='image' without leaking into config", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "uploaded-images-wire",
    logger: createMockLogger(),
    reconnect: { enabled: false },
    livenessHeartbeat: false,
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connection = client.connect();
  mock.triggerOpen({ features: { creationLifecycle: true } });
  await connection;

  const uploadedImageAttachment = {
    type: "uploaded_file" as const,
    id: "upload_1",
    fileName: "photo.jpg",
    mimeType: "image/jpeg",
    size: 2048,
    path: "/tmp/jagentdesk/uploads/upload_1/photo.jpg",
    role: "image" as const,
  };

  const sendPromise = client.sendAgentMessage("agent-1", "Describe", {
    messageId: "msg-1",
    attachments: [uploadedImageAttachment],
  });
  const sendMsg = parseSentFrame(mock.sent.at(-1)!);
  expect(sendMsg).toMatchObject({
    type: "send_agent_message_request",
    agentId: "agent-1",
    text: "Describe",
    attachments: [uploadedImageAttachment],
  });
  expect(sendMsg.images).toBeUndefined();
  mock.triggerMessage(
    wrapSessionMessage({
      type: "send_agent_message_response",
      payload: {
        requestId: sendMsg.requestId as string,
        agentId: "agent-1",
        accepted: true,
        error: null,
      },
    }),
  );
  await sendPromise;

  const createPromise = client.createAgent({
    provider: "claude",
    cwd: "/tmp/repo",
    workspaceId: "ws-1",
    initialPrompt: "Inspect",
    attachments: [uploadedImageAttachment],
  });
  await vi.waitFor(() => {
    expect(parseSentFrame(mock.sent.at(-1)!).type).toBe("agent.create.request");
  });
  const createMsg = parseSentFrame(mock.sent.at(-1)!);
  expect(createMsg).toMatchObject({
    type: "agent.create.request",
    attachments: [uploadedImageAttachment],
  });
  expect((createMsg.config as Record<string, unknown>).attachments).toBeUndefined();
  mock.triggerMessage(
    wrapSessionMessage({
      type: "agent.create.response",
      payload: {
        requestId: createMsg.requestId as string,
        agent: null,
        error: "done",
      },
    }),
  );
  await expect(createPromise).rejects.toThrow("done");
});

test("reviewed plugin updates gate before requests and preserve exact proposal data", async () => {
  for (const supported of [false, true]) {
    const transport = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "reviewed-updates",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      transportFactory: () => transport.transport,
    });
    clients.push(client);
    const connecting = client.connect();
    transport.triggerOpen({
      features: {
        pluginManagement: true,
        pluginSourceInstallation: true,
        pluginSourceUpdates: supported,
      },
    });
    await connecting;
    const proposal = {
      id: "example-plugin",
      expected: {
        identity: { kind: "npm" as const, packageName: "example-plugin", pluginPath: "." },
        installationRoot: "/plugins/example-plugin/version-root",
        revision: "1.0.0",
      },
      target: {
        kind: "npm" as const,
        version: "1.1.0",
        resolved: "https://registry.npmjs.org/example-plugin/-/example-plugin-1.1.0.tgz",
        integrity: "sha512-test",
      },
    };
    if (!supported) {
      const sent = transport.sent.length;
      await expect(client.previewPluginUpdates()).rejects.toThrow("Update the host");
      await expect(client.applyPluginUpdates([proposal])).rejects.toThrow("Update the host");
      expect(transport.sent.length).toBe(sent);
      continue;
    }
    const checking = client.previewPluginUpdates({ pluginId: "example-plugin" });
    const check = parseSentFrame(transport.sent.at(-1));
    expect(check).toMatchObject({
      type: "plugin.source.update.preview.request",
      pluginId: "example-plugin",
    });
    const preview = { id: "example-plugin", outcome: "update", links: [], proposal };
    transport.triggerMessage(
      wrapSessionMessage({
        type: "plugin.source.update.preview.response",
        payload: { requestId: check.requestId, plugins: [preview] },
      }),
    );
    await expect(checking).resolves.toEqual([preview]);
    const applying = client.applyPluginUpdates([proposal]);
    const apply = parseSentFrame(transport.sent.at(-1));
    expect(apply).toEqual({
      type: "plugin.source.update.apply.request",
      requestId: expect.any(String),
      proposals: [proposal],
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "plugin.source.update.apply.response",
        payload: {
          requestId: apply.requestId,
          plugins: [{ id: "example-plugin", outcome: "error", error: "changed since review" }],
        },
      }),
    );
    await expect(applying).resolves.toEqual([
      { id: "example-plugin", outcome: "error", error: "changed since review" },
    ]);
  }
});

test("raw ssh.* module pushes reach onSshModulePush and typed SSH listeners", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "ssh_module_push_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const forwardStates: unknown[] = [];
  const activity: unknown[] = [];
  const offForward = client.onSshModulePush("ssh.forward.state", (message) =>
    forwardStates.push(message),
  );
  const offActivity = client.onSshSessionActivity((event) => activity.push(event));
  const forwardState = {
    type: "ssh.forward.state",
    state: {
      ruleId: "fwd_a1b2c3",
      status: "active",
      boundPort: 15432,
      activeConnections: 0,
      changedAtMs: 1_000,
    },
  };
  mock.triggerMessage(wrapSessionMessage(forwardState));
  mock.triggerMessage(
    wrapSessionMessage({
      type: "ssh.session.activity",
      terminalId: "ssh_a1b2c3",
      serverId: "srv_a1b2c3",
      lastOutputAtMs: 1_000,
    }),
  );
  // A push of another type is not delivered to this subscription.
  mock.triggerMessage(wrapSessionMessage({ type: "ssh.prompt.resolved", promptId: "hk_a1b2c3" }));

  expect(forwardStates).toEqual([forwardState]);
  expect(activity).toEqual([
    {
      type: "ssh.session.activity",
      terminalId: "ssh_a1b2c3",
      serverId: "srv_a1b2c3",
      lastOutputAtMs: 1_000,
    },
  ]);
  offForward();
  offActivity();
});

test("sends remote_exec.list_targets.request and resolves the response", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "remote_exec_request_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const targetsPromise = client.remoteExecListTargets("rex-1");

  expect(JSON.parse(assertStr(mock.sent[0]))).toEqual({
    type: "session",
    message: { type: "remote_exec.list_targets.request", requestId: "rex-1" },
  });

  const target = {
    serverId: "srv_1a2b3c4d5e6f",
    label: "build-box",
    address: "build-box.tailnet.ts.net",
    via: "tailnet",
    workRoot: "~/.jagentdesk/remote-exec",
    connectionState: "connected",
    environment: null,
  };
  mock.triggerMessage(
    wrapSessionMessage({
      type: "remote_exec.list_targets.response",
      payload: { requestId: "rex-1", error: null, targets: [target] },
    }),
  );

  await expect(targetsPromise).resolves.toEqual({
    requestId: "rex-1",
    error: null,
    targets: [target],
  });
});

test("remote_exec.job_updated pushes reach onRemoteExecJobUpdated", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "remote_exec_push_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;

  const updates: unknown[] = [];
  const off = client.onRemoteExecJobUpdated((event) => updates.push(event));
  const event = {
    type: "remote_exec.job_updated",
    payload: {
      job: {
        id: "rjb_1a2b3c4d5e6f",
        serverId: "srv_1a2b3c4d5e6f",
        serverLabel: "build-box",
        workspacePath: "/Users/dev/work/app",
        workspaceKey: "wsk_1a2b3c4d5e6f",
        snapshotId: null,
        command: "npm test",
        status: "running",
        exitCode: null,
        error: null,
        agentId: null,
        sync: null,
        outputBytes: 512,
        outputTruncated: false,
        createdAtMs: 1_000,
        startedAtMs: 1_050,
        finishedAtMs: null,
        timeoutMs: 7_200_000,
      },
    },
  };
  mock.triggerMessage(wrapSessionMessage(event));
  // A push of another type is not delivered to this subscription.
  mock.triggerMessage(wrapSessionMessage({ type: "ssh.prompt.resolved", promptId: "hk_a1b2c3" }));

  expect(updates).toEqual([event]);
  off();
});

describe("agent sender active-turn behaviors", () => {
  async function connect(features: Record<string, boolean>) {
    const transport = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "agent-behaviors",
      transportFactory: () => transport.transport,
      reconnect: { enabled: false },
    });
    clients.push(client);
    const connecting = client.connect();
    transport.triggerOpen({ features: { agentMessageProvenance: true, ...features } });
    await connecting;
    return { client, transport };
  }

  function respond(
    transport: ReturnType<typeof createMockTransport>,
    payload: Record<string, unknown> = {},
  ) {
    const request = parseSentFrame(transport.sent.at(-1));
    transport.triggerMessage(
      wrapSessionMessage({
        type: "send_agent_message_response",
        payload: {
          requestId: request.requestId,
          agentId: "recipient",
          accepted: true,
          error: null,
          ...payload,
        },
      }),
    );
    return request;
  }

  test("a capable host gets the behavior as asked and returns the applied behavior with guidance", async () => {
    const { client, transport } = await connect({ agentActiveTurnBehaviors: true });
    const send = client.sendAgentMessage("recipient", "review", {
      sourceAgentId: "sender",
      activeTurnBehavior: "steer",
    });
    const request = respond(transport, {
      deliveryStatus: "queued",
      activeTurnBehavior: "steer",
      guidance: "Steering the running turn.",
    });
    expect(request.activeTurnBehavior).toBe("steer");
    await expect(send).resolves.toEqual({
      deliveryStatus: "queued",
      activeTurnBehavior: "steer",
      guidance: "Steering the running turn.",
    });
  });

  test("an older host gets its own agent default for queue and refuses a steer", async () => {
    const { client, transport } = await connect({});
    const queued = client.sendAgentMessage("recipient", "review", {
      sourceAgentId: "sender",
      activeTurnBehavior: "queue",
    });
    const request = respond(transport, { deliveryStatus: "queued" });
    expect("activeTurnBehavior" in request).toBe(false);
    await expect(queued).resolves.toEqual({ deliveryStatus: "queued" });

    const interrupt = client.sendAgentMessage("recipient", "stop", {
      sourceAgentId: "sender",
      activeTurnBehavior: "interrupt",
    });
    expect(respond(transport, { deliveryStatus: "queued" }).activeTurnBehavior).toBe("interrupt");
    await interrupt;

    const sentBefore = transport.sent.length;
    await expect(
      client.sendAgentMessage("recipient", "now", {
        sourceAgentId: "sender",
        activeTurnBehavior: "steer",
      }),
    ).rejects.toThrow("Update the JAgentDesk host to steer a running turn from an agent");
    expect(transport.sent).toHaveLength(sentBefore);
  });

  test("non-agent queue is sent to hosts advertising nonAgentMessageQueue", async () => {
    const { client, transport } = await connect({ nonAgentMessageQueue: true });
    const send = client.sendAgentMessage("recipient", "review", { activeTurnBehavior: "queue" });
    const request = respond(transport, {
      deliveryStatus: "queued",
      activeTurnBehavior: "queue",
      guidance: "Queued, not delivered yet.",
      messageId: "msg-queued-1",
    });
    expect(request.activeTurnBehavior).toBe("queue");
    expect("sourceAgentId" in request).toBe(false);
    await expect(send).resolves.toEqual({
      deliveryStatus: "queued",
      activeTurnBehavior: "queue",
      guidance: "Queued, not delivered yet.",
      messageId: "msg-queued-1",
    });
  });

  test("non-agent queue fails before sending against older hosts without nonAgentMessageQueue", async () => {
    const { client, transport } = await connect({ agentActiveTurnBehaviors: true });
    await expect(
      client.sendAgentMessage("recipient", "review", { activeTurnBehavior: "queue" }),
    ).rejects.toThrow(
      "Update the JAgentDesk host to queue a message behind a running turn without an agent sender.",
    );
    expect(transport.sent).toHaveLength(0);
  });
});

test("measures an outbound message in UTF-8 bytes against the daemon's message limit", async () => {
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "message_limit_unit_test",
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connectPromise = client.connect();
  mock.triggerOpen();
  await connectPromise;
  const mib = 1024 * 1024;

  // "é" is one UTF-16 unit but two UTF-8 bytes, so this text is ~98 MiB on the wire.
  void client.sendMessage("agent-1", "é".repeat(49 * mib)).catch(() => undefined);
  expect(mock.sent).toHaveLength(1);

  // ~60M characters is under the 100 MiB limit; ~120 MiB of UTF-8 is over it.
  await expect(client.sendMessage("agent-1", "é".repeat(60 * mib))).rejects.toThrow(
    "Message is too large to send (120.0 MiB). The limit is 100.0 MiB",
  );
  expect(mock.sent).toHaveLength(1);
  expect(client.getConnectionState().status).toBe("connected");
});

test.each([false, true])(
  "routes terminal replay in the same transport turn as its acknowledgement (chunked=%s)",
  async (chunked) => {
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_terminal_ack",
      logger: createMockLogger(),
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);
    const connecting = client.connect();
    mock.triggerOpen();
    await connecting;
    const events: import("./terminal-stream-router.js").TerminalStreamEvent[] = [];
    client.onTerminalStreamEvent((event) => events.push(event));
    const subscribed = client.subscribeTerminal("ack-terminal", "ack-request");
    mock.triggerMessage(
      wrapSessionMessage({
        type: "subscribe_terminal_response",
        payload: { terminalId: "ack-terminal", slot: 9, error: null, requestId: "ack-request" },
      }),
    );
    const data = new TextEncoder().encode("retained 界🙂");
    if (chunked) {
      mock.triggerMessage(
        encodeTerminalStreamFrame({
          opcode: TerminalStreamOpcode.ReplayBegin,
          slot: 9,
          payload: JSON.stringify({ rows: 24, cols: 80, retainedHistoryLines: 5000 }),
        }),
      );
      mock.triggerMessage(
        encodeTerminalStreamFrame({
          opcode: TerminalStreamOpcode.ReplayData,
          slot: 9,
          payload: data,
        }),
      );
      mock.triggerMessage(
        encodeTerminalStreamFrame({ opcode: TerminalStreamOpcode.ReplayEnd, slot: 9 }),
      );
    } else {
      mock.triggerMessage(
        encodeTerminalStreamFrame({ opcode: TerminalStreamOpcode.Restore, slot: 9, payload: data }),
      );
    }
    await subscribed;
    expect(
      events.map((event) => (event.type === "replay" ? event.replay.type : event.type)),
    ).toEqual(["begin", "data", "end"]);
    expect(events[1]).toMatchObject({
      terminalId: "ack-terminal",
      type: "replay",
      replay: { type: "data", data },
    });
  },
);

test("foreground tears down a silently dead socket after two fresh five-second windows and reconnects at once", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  let attempts = 0;
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "foreground-recovery",
    logger: noopLogger,
    transportFactory: () => (++attempts === 1 ? first : second).transport,
  });
  clients.push(client);
  const connection = client.connect();
  first.openConnection();
  await connection;

  void client.revalidateConnection();
  expect(first.pingTimestamps()).toEqual(["0s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  // The first silent window is followed by a second check at once, not ten seconds later.
  expect(first.closesFromClient()).toEqual([]);
  expect(first.pingTimestamps()).toEqual(["0s", "5s"]);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(first.closesFromClient()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  // The reconnect is immediate: no 1.5s backoff after a foreground liveness teardown.
  expect(attempts).toBe(2);
  second.openConnection();
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  // The replacement runs the normal heartbeat cadence.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(second.pingTimestamps()).toEqual(["20s"]);
  expect(second.closesFromClient()).toEqual([]);
});

test("foreground verification preserves a healthy socket and deduplicates simultaneous checks", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonAnswersPingsAfter("0.1s");
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "healthy-resume",
    logger: noopLogger,
    transportFactory: () => daemon.transport,
  });
  clients.push(client);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.pingTimestamps()).toEqual(["0s"]);
  expect(daemon.closesFromClient()).toEqual([]);
});

test("chunks prevent heartbeat misses until silence causes two misses", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "bulk-resume",
    logger: noopLogger,
    reconnect: { enabled: false },
    transportFactory: () => daemon.transport,
  });
  clients.push(client);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  let measurementError: unknown;
  void client.measureLatency({ timeoutMs: 5_000 }).catch((error: unknown) => {
    measurementError = error;
  });
  // Chunks complete every four seconds for the first 36 seconds; no pong ever arrives.
  for (let index = 0; index < 9; index++) {
    await vi.advanceTimersByTimeAsync(4_000);
    daemon.receiveChunk(index === 0);
    expect(daemon.closesFromClient()).toEqual([]);
  }
  expect(measurementError).toEqual(
    expect.objectContaining({
      message: "Latency measurement timed out (5000ms)",
    }),
  );
  // Progress inside the foreground window returned the heartbeat to its normal cadence.
  expect(daemon.pingTimestamps()).toEqual(["0s", "15s"]);
  await vi.advanceTimersByTimeAsync(19_000);
  expect(daemon.closesFromClient()).toEqual([]);
  expect(daemon.pingTimestamps()).toEqual(["0s", "15s", "40s"]);
  await vi.advanceTimersByTimeAsync(24_999);
  expect(daemon.closesFromClient()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(daemon.pingTimestamps()).toEqual(["0s", "15s", "40s", "65s"]);
  expect(daemon.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
});

test("foreground preserves a multi-MB transfer with its pong queued behind chunks", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "bulk-resume",
    logger: noopLogger,
    reconnect: { enabled: false },
    transportFactory: () => daemon.transport,
  });
  clients.push(client);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(3_001);
  expect(daemon.closesFromClient()).toEqual([]);
  for (let index = 0; index < 5; index++) {
    await vi.advanceTimersByTimeAsync(4_000);
    daemon.receiveChunk(index === 0);
    expect(daemon.closesFromClient()).toEqual([]);
  }
  // The first chunk landed seven seconds after foreground: the first window was silent, the
  // second saw progress, so the cycle ended without a teardown and the cadence is normal again.
  expect(daemon.pingTimestamps()).toEqual(["0s", "5s", "20s"]);
  daemon.finishTransfer();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.closesFromClient()).toEqual([]);
});

test("chunk progress beyond the daemon lease keeps sending heartbeat pings", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "long-download",
    logger: noopLogger,
    reconnect: { enabled: false },
    transportFactory: () => daemon.transport,
  });
  clients.push(client);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  for (let index = 0; index < 12; index++) {
    await vi.advanceTimersByTimeAsync(4_000);
    daemon.receiveChunk(index === 0);
    // Each completed window starts the next ping ten seconds later,
    // even though the response and all queued pongs are still in flight.
    const now = (index + 1) * 4;
    const expected = ["0s"];
    if (now >= 15) expected.push("15s");
    if (now >= 40) expected.push("40s");
    expect(daemon.pingTimestamps()).toEqual(expected);
    expect(daemon.closesFromClient()).toEqual([]);
  }
  daemon.finishTransfer();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.closesFromClient()).toEqual([]);
});

function connectThroughReplacements(
  clientId: string,
  daemons: FakeDaemon[],
  options?: { reconnect?: { enabled: boolean } },
): { client: DaemonClient; attempts: () => number } {
  let attempts = 0;
  const client = new DaemonClient({
    url: "ws://test",
    clientId,
    logger: noopLogger,
    ...(options?.reconnect ? { reconnect: options.reconnect } : {}),
    transportFactory: () => {
      const daemon = daemons[Math.min(attempts, daemons.length - 1)]!;
      attempts += 1;
      return daemon.transport;
    },
  });
  clients.push(client);
  return { client, attempts: () => attempts };
}

test("a handshake error followed by a close consumes one reconnect attempt", async () => {
  useHeartbeatClock();
  const [first, failed, recovered] = [
    new FakeDaemon(),
    new FakeDaemon(),
    new FakeDaemon(),
  ] as const;
  const { client, attempts } = connectThroughReplacements("error-and-close", [
    first,
    failed,
    recovered,
  ]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  first.daemonClosesWith("connection lost");
  await vi.advanceTimersByTimeAsync(1_500);
  expect(attempts()).toBe(2);
  failed.triggerError(new Error("read ECONNRESET"));
  failed.daemonClosesWith("abnormal closure");
  await vi.advanceTimersByTimeAsync(2_999);
  expect(attempts()).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(attempts()).toBe(3);
  recovered.openConnection();
  expect(client.getConnectionState().status).toBe("connected");
});

test("foreground supersedes a heartbeat that straddled the suspension without counting a miss", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  const { client, attempts } = connectThroughReplacements("resume-before-expiry", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  first.daemonGoesSilent();
  await vi.advanceTimersByTimeAsync(10_000); // heartbeat ping outstanding when the OS suspends JS
  await vi.advanceTimersByTimeAsync(14_990); // resume: AppState lands before the stale timer
  void client.revalidateConnection();
  expect(first.pingTimestamps()).toEqual(["10s", "24.99s"]);
  await vi.advanceTimersByTimeAsync(10); // the stale deadline passes without a miss
  await vi.advanceTimersByTimeAsync(4_990);
  expect(first.closesFromClient()).toEqual([]);
  expect(first.pingTimestamps()).toEqual(["10s", "24.99s", "29.99s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
});

test("foreground does not inherit a miss recorded before the app was suspended", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  const { client, attempts } = connectThroughReplacements("resume-after-expiry", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  first.daemonGoesSilent();
  await vi.advanceTimersByTimeAsync(25_000); // ping at 10s missed at 25s, before or during suspension
  void client.revalidateConnection();
  expect(first.pingTimestamps()).toEqual(["10s", "25s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  // Two fresh windows: the old miss would have torn down here.
  expect(first.closesFromClient()).toEqual([]);
  expect(first.pingTimestamps()).toEqual(["10s", "25s", "30s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
});

test("a slow but healthy socket survives foreground after a miss before the suspension", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  const { client, attempts } = connectThroughReplacements("resume-slow-pong", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  daemon.daemonGoesSilent();
  await vi.advanceTimersByTimeAsync(25_000); // one miss
  daemon.daemonAnswersPingsAfter("5.5s");
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(daemon.closesFromClient()).toEqual([]);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(attempts()).toBe(1);
});

test("a pong that arrives after the first foreground window keeps the connection and restores the cadence", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonAnswersPingsAfter("5.5s");
  const { client, attempts } = connectThroughReplacements("slow-pong", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(daemon.pingTimestamps()).toEqual(["0s", "5s"]);
  await vi.advanceTimersByTimeAsync(55_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.closesFromClient()).toEqual([]);
  expect(attempts()).toBe(1);
  // After the late pong the heartbeat runs ten seconds after each settled probe again.
  expect(daemon.pingTimestamps()).toEqual(["0s", "5s", "15.5s", "31s", "46.5s"]);
});

test("a latency measurement outstanding at foreground keeps its own deadline, then the cycle runs", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("latency-then-foreground", [
    first,
    second,
  ]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  const measurement = client.measureLatency({ timeoutMs: 1_000 });
  const measurementError = measurement.then(
    () => null,
    (error: unknown) => error,
  );
  void client.revalidateConnection();
  expect(first.pingTimestamps()).toEqual(["0s"]);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(measurementError).resolves.toEqual(
    expect.objectContaining({ message: "Latency measurement timed out (1000ms)" }),
  );
  expect(first.closesFromClient()).toEqual([]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.pingTimestamps()).toEqual(["0s", "1s", "6s"]);
  expect(first.closesFromClient()).toEqual([]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
});

test("a shared latency probe's activity from before foreground does not satisfy the fresh check", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("stale-activity", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.measureLatency({ timeoutMs: 5_000 }).catch(() => {});
  first.receiveChunk(true); // a frame arrived while the measurement was outstanding, then the socket died
  void client.revalidateConnection();
  expect(first.pingTimestamps()).toEqual(["0s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  // The measurement's own deadline passed; the foreground cycle starts its first fresh window now.
  expect(first.closesFromClient()).toEqual([]);
  expect(first.pingTimestamps()).toEqual(["0s", "5s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.pingTimestamps()).toEqual(["0s", "5s", "10s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
});

test("a latency measurement that joined a heartbeat probe survives the foreground check", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonAnswersPingsAfter("2s");
  const { client, attempts } = connectThroughReplacements("latency-joins-heartbeat", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  await vi.advanceTimersByTimeAsync(10_000); // the first heartbeat ping is outstanding
  const measurement = client.measureLatency({ timeoutMs: 5_000 });
  await vi.advanceTimersByTimeAsync(1_000);
  void client.revalidateConnection();
  expect(daemon.pingTimestamps()).toEqual(["10s", "11s"]);
  // The heartbeat's pong lands at 12s and answers the measurement that joined it.
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(measurement).resolves.toBe(2000);
  await vi.advanceTimersByTimeAsync(19_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.closesFromClient()).toEqual([]);
  expect(attempts()).toBe(1);
  expect(daemon.pingTimestamps()).toEqual(["10s", "11s", "22s"]);
});

test("a joined latency measurement outlives a silent foreground window until its own deadline", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonAnswersPingsAfter("7s");
  const { client, attempts } = connectThroughReplacements("latency-outlives-window", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  await vi.advanceTimersByTimeAsync(10_000); // the first heartbeat ping is outstanding
  const measurement = client.measureLatency({ timeoutMs: 10_000 });
  await vi.advanceTimersByTimeAsync(1_000);
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000); // the first window closes silent at 16s
  expect(daemon.pingTimestamps()).toEqual(["10s", "11s", "16s"]);
  // The heartbeat's pong lands at 17s, inside the second window and before the 20s deadline.
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(measurement).resolves.toBe(7000);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(daemon.closesFromClient()).toEqual([]);
  expect(attempts()).toBe(1);
  expect(daemon.pingTimestamps()).toEqual(["10s", "11s", "16s", "27s"]);
});

// Fake timers cannot suspend: a suspension is modelled as the wall clock jumping forward while
// the pending window timer stays queued, then firing late on resume.
async function suspendFor(ms: number): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
}

test("a foreground window that spanned a second suspension is discarded when the timer fires first", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("suspended-mid-cycle-timer", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000); // window 1 silent, window 2 outstanding
  expect(daemon.pingTimestamps()).toEqual(["0s", "5s"]);
  await suspendFor(60_000);
  daemon.daemonAnswersPingsAfter("fast"); // the socket is healthy on resume
  await vi.advanceTimersByTimeAsync(5_000); // window 2's timer fires late
  void client.revalidateConnection(); // then AppState lands
  await vi.advanceTimersByTimeAsync(1_000);
  expect(daemon.closesFromClient()).toEqual([]);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(attempts()).toBe(1);
});

test("a foreground window that spanned a second suspension is discarded when AppState fires first", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("suspended-mid-cycle-appstate", [daemon]);
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(daemon.pingTimestamps()).toEqual(["0s", "5s"]);
  await suspendFor(60_000);
  daemon.daemonAnswersPingsAfter("fast");
  void client.revalidateConnection(); // AppState lands before the queued timer
  await vi.advanceTimersByTimeAsync(5_000); // window 2's timer fires late
  await vi.advanceTimersByTimeAsync(1_000);
  expect(daemon.closesFromClient()).toEqual([]);
  expect(client.getConnectionState()).toEqual({ status: "connected" });
  expect(attempts()).toBe(1);
});

test("a dead socket after a second suspension mid-cycle still gets two fresh windows", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("suspended-mid-cycle-dead", [
    first,
    second,
  ]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000);
  first.receiveChunk(true); // a frame before the second suspension is not evidence after it
  await suspendFor(60_000);
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000); // the late timer discards window 2 and starts over
  expect(first.pingTimestamps()).toEqual(["0s", "5s", "10s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([]);
  expect(first.pingTimestamps()).toEqual(["0s", "5s", "10s", "15s"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
});

test("repeated foreground events share one cycle and do not restart its windows", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("repeated-foreground", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.revalidateConnection();
  for (let elapsedSeconds = 1; elapsedSeconds <= 9; elapsedSeconds++) {
    await vi.advanceTimersByTimeAsync(1_000);
    void client.revalidateConnection();
    expect(first.closesFromClient()).toEqual([]);
  }
  expect(first.pingTimestamps()).toEqual(["0s", "5s"]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(attempts()).toBe(2);
  second.openConnection();
  expect(client.getConnectionState()).toEqual({ status: "connected" });
});

test("a late pong from the replaced socket does not count for the replacement", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  second.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("late-pong", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(attempts()).toBe(2);
  second.openConnection();
  void client.revalidateConnection();
  expect(second.pingTimestamps()).toEqual(["10s"]);
  await vi.advanceTimersByTimeAsync(2_000);
  first.daemonSendsPong();
  await vi.advanceTimersByTimeAsync(8_000);
  expect(second.pingTimestamps()).toEqual(["10s", "15s"]);
  expect(second.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
  expect(first.closesFromClient()).toEqual([{ code: 1001, reason: "Liveness check timed out" }]);
});

test("closing the client in the middle of a foreground cycle stops it", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("close-mid-cycle", [first, second]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(first.pingTimestamps()).toEqual(["0s", "5s"]);
  await client.close();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(first.pingTimestamps()).toEqual(["0s", "5s"]);
  expect(first.closesFromClient()).toEqual([{ code: 1000, reason: "Client closed" }]);
  expect(attempts()).toBe(1);
  expect(client.getConnectionState()).toEqual({ status: "disposed" });
});

test("a foreground teardown with reconnect disabled reports the timeout and stays down", async () => {
  useHeartbeatClock();
  const daemon = new FakeDaemon();
  daemon.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("no-reconnect", [daemon], {
    reconnect: { enabled: false },
  });
  const connection = client.connect();
  daemon.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(client.getConnectionState()).toEqual({
    status: "disconnected",
    reason: "Liveness check timed out (5000ms)",
  });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(attempts()).toBe(1);
});

test("the immediate reconnect after a foreground teardown backs off normally if it fails", async () => {
  useHeartbeatClock();
  const first = new FakeDaemon();
  const second = new FakeDaemon();
  const third = new FakeDaemon();
  first.daemonGoesSilent();
  const { client, attempts } = connectThroughReplacements("no-storm", [first, second, third]);
  const connection = client.connect();
  first.openConnection();
  await connection;
  void client.revalidateConnection();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(attempts()).toBe(2);
  second.daemonClosesWith("connection refused");
  await vi.advanceTimersByTimeAsync(1_499);
  expect(attempts()).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(attempts()).toBe(3);
  third.openConnection();
  expect(client.getConnectionState()).toEqual({ status: "connected" });
});

test("sending a message waits for slow run startup and sends once", async () => {
  useHeartbeatClock();
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "slow_agent_start",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  transport.triggerOpen();
  await connecting;

  const send = client.sendAgentMessage("recipient", "continue", { messageId: "slow-start" });
  const request = parseSentFrame(transport.sent[0]);
  let settled = false;
  const markSettled = () => {
    settled = true;
  };
  void send.then(markSettled, markSettled);

  await vi.advanceTimersByTimeAsync(60_001);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(34_999);
  transport.triggerMessage(
    wrapSessionMessage({
      type: "send_agent_message_response",
      payload: {
        requestId: request.requestId,
        agentId: "recipient",
        accepted: true,
        error: null,
      },
    }),
  );
  await expect(send).resolves.toEqual({});
  expect(client.isConnected).toBe(true);
  const requests = transport.sent.filter(
    (frame) => JSON.parse(assertStr(frame)).type === "session",
  );
  expect(requests.map(parseSentFrame)).toEqual([request]);
});

test("sending a message preserves the daemon's run-start error", async () => {
  useHeartbeatClock();
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "agent_start_error",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  transport.triggerOpen();
  await connecting;

  const send = client.sendAgentMessage("recipient", "continue");
  const request = parseSentFrame(transport.sent[0]);
  const error = "codex run did not start within 120 seconds (phase: run start)";
  const rejected = expect(send).rejects.toThrow(error);
  await vi.advanceTimersByTimeAsync(120_001);
  transport.triggerMessage(
    wrapSessionMessage({
      type: "send_agent_message_response",
      payload: { requestId: request.requestId, agentId: "recipient", accepted: false, error },
    }),
  );
  await rejected;
  expect(client.isConnected).toBe(true);
});

test("sending a message times out after 150 seconds without a response", async () => {
  useHeartbeatClock();
  const transport = createMockTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "agent_message_timeout",
    transportFactory: () => transport.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  transport.triggerOpen();
  await connecting;

  let settled = false;
  const outcome = client.sendAgentMessage("recipient", "continue").catch((error: unknown) => error);
  void outcome.then(() => {
    settled = true;
    return undefined;
  });
  await vi.advanceTimersByTimeAsync(149_999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await outcome).toMatchObject({
    name: "DaemonConnectionError",
    code: "DAEMON_REQUEST_TIMEOUT",
    message: "No response to send_agent_message_request after 150000ms",
  });
  expect(client.isConnected).toBe(true);
});

describe("findWorkspace", () => {
  function makeWorkspaceEntry(id: string, overrides?: Partial<Record<string, unknown>>) {
    return {
      id,
      projectId: "prj_1",
      projectDisplayName: "Project 1",
      projectRootPath: "/tmp/project",
      workspaceDirectory: `/tmp/project/${id}`,
      projectKind: "git",
      workspaceKind: "local_checkout",
      name: id,
      archivingAt: null,
      status: "done",
      activityAt: null,
      diffStat: null,
      gitRuntime: null,
      githubRuntime: null,
      ...overrides,
    };
  }

  test("sends filter.query with includeBackground when supported and paginates to the exact id match", async () => {
    const logger = createMockLogger();
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen({
      features: { workspaceMultiplicity: true, backgroundWorkspaces: true },
    });
    await connectPromise;

    const targetId = "wks_target";
    const finding = client.findWorkspace(targetId, { requestId: "req-find-1" });

    const firstRequest = parseSentFrame(mock.sent[0]);
    expect(firstRequest).toMatchObject({
      type: "fetch_workspaces_request",
      requestId: "req-find-1",
      filter: { query: targetId, includeBackground: true },
      page: { limit: 200 },
    });

    // First page returns a workspace whose name contains targetId, plus a next cursor.
    mock.triggerMessage(
      wrapSessionMessage({
        type: "fetch_workspaces_response",
        payload: {
          requestId: "req-find-1",
          entries: [makeWorkspaceEntry("wks_other", { name: `notes-${targetId}` })],
          emptyProjects: [],
          pageInfo: { nextCursor: "cursor-page-2", prevCursor: null, hasMore: true },
        },
      }),
    );

    await vi.waitFor(() => expect(mock.sent).toHaveLength(2));
    const secondRequest = parseSentFrame(mock.sent[1]);
    expect(secondRequest).toMatchObject({
      type: "fetch_workspaces_request",
      filter: { query: targetId, includeBackground: true },
      page: { limit: 200, cursor: "cursor-page-2" },
    });
    expect(secondRequest.requestId).not.toBe("req-find-1");

    const targetEntry = makeWorkspaceEntry(targetId, { background: true });
    mock.triggerMessage(
      wrapSessionMessage({
        type: "fetch_workspaces_response",
        payload: {
          requestId: secondRequest.requestId,
          entries: [targetEntry],
          emptyProjects: [],
          pageInfo: { nextCursor: null, prevCursor: "cursor-page-2", hasMore: false },
        },
      }),
    );

    const found = await finding;
    expect(found).toMatchObject({ id: targetId, background: true });
  });

  test("sends filter.query without includeBackground on hosts that lack backgroundWorkspaces", async () => {
    const logger = createMockLogger();
    const mock = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "clsk_unit_test",
      logger,
      reconnect: { enabled: false },
      transportFactory: () => mock.transport,
    });
    clients.push(client);

    const connectPromise = client.connect();
    mock.triggerOpen({
      features: { workspaceMultiplicity: true },
    });
    await connectPromise;

    const targetId = "wks_older";
    const finding = client.findWorkspace(targetId);

    const request = parseSentFrame(mock.sent[0]);
    expect(request).toMatchObject({
      type: "fetch_workspaces_request",
      filter: { query: targetId },
      page: { limit: 200 },
    });
    expect(request.filter).not.toHaveProperty("includeBackground");

    mock.triggerMessage(
      wrapSessionMessage({
        type: "fetch_workspaces_response",
        payload: {
          requestId: request.requestId,
          entries: [makeWorkspaceEntry(targetId)],
          emptyProjects: [],
          pageInfo: { nextCursor: null, prevCursor: null, hasMore: false },
        },
      }),
    );

    await expect(finding).resolves.toMatchObject({ id: targetId });
  });
});

describe("agent queue RPCs and observation", () => {
  const QUEUED_ITEM = {
    id: "msg-1",
    seq: 1,
    enqueuedAt: "2026-11-30T08:00:00.000Z",
    text: "Check tests",
    sender: { kind: "user" as const },
    held: false,
    state: "queued" as const,
  };

  async function connectQueueClient(features: Record<string, boolean>) {
    const transport = createMockTransport();
    const client = new DaemonClient({
      url: "ws://test",
      clientId: "queue-client",
      transportFactory: () => transport.transport,
      reconnect: { enabled: false },
    });
    clients.push(client);
    const connecting = client.connect();
    transport.triggerOpen({ features });
    await connecting;
    return { client, transport };
  }

  test("gates queue methods when host lacks agentMessageQueue", async () => {
    const { client, transport } = await connectQueueClient({ ownedSubscriptions: true });
    await expect(client.listAgentQueue("agent-a")).rejects.toThrow("Update the host");
    await expect(client.withdrawAgentQueueItem("agent-a", "msg-1")).rejects.toThrow(
      "Update the host",
    );
    await expect(client.promoteAgentQueueItem("agent-a", "msg-1", "steer")).rejects.toThrow(
      "Update the host",
    );
    expect(() => client.agentQueue("agent-a")).toThrow("Update the host");
    expect(transport.sent).toHaveLength(0);
  });

  test("lists, withdraws, promotes, and syncs the agent queue", async () => {
    const { client, transport } = await connectQueueClient({
      ownedSubscriptions: true,
      agentMessageQueue: true,
    });

    const listPromise = client.listAgentQueue("agent-a");
    const listReq = await vi.waitFor(() => {
      const sent = parseSentFrame(transport.sent.at(-1));
      expect(sent).toEqual({
        type: "agent.queue.sync.request",
        requestId: expect.any(String),
        args: { agentId: "agent-a" },
      });
      return sent;
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.sync.response",
        payload: {
          requestId: listReq.requestId,
          sync: { mode: "snapshot", epoch: "epoch-1", headSeq: 2, reason: "no_cursor" },
          snapshot: { items: [{ seq: 1, value: QUEUED_ITEM }], meta: { held: true } },
          error: null,
        },
      }),
    );
    await expect(listPromise).resolves.toEqual({ held: true, items: [QUEUED_ITEM] });

    const withdrawOk = client.withdrawAgentQueueItem("agent-a", "msg-1");
    const withdrawReq1 = parseSentFrame(transport.sent.at(-1));
    expect(withdrawReq1).toMatchObject({
      type: "agent.queue.withdraw.request",
      agentId: "agent-a",
      messageId: "msg-1",
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.withdraw.response",
        payload: {
          requestId: withdrawReq1.requestId,
          agentId: "agent-a",
          messageId: "msg-1",
          withdrawn: true,
          item: QUEUED_ITEM,
          reason: null,
          error: null,
        },
      }),
    );
    await expect(withdrawOk).resolves.toEqual({ withdrawn: true, item: QUEUED_ITEM });

    const withdrawMiss = client.withdrawAgentQueueItem("agent-a", "msg-2");
    const withdrawReq2 = parseSentFrame(transport.sent.at(-1));
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.withdraw.response",
        payload: {
          requestId: withdrawReq2.requestId,
          agentId: "agent-a",
          messageId: "msg-2",
          withdrawn: false,
          item: null,
          reason: "already_dispatching",
          error: null,
        },
      }),
    );
    await expect(withdrawMiss).resolves.toEqual({
      withdrawn: false,
      reason: "already_dispatching",
    });

    const promoteOk = client.promoteAgentQueueItem("agent-a", "msg-1", "interrupt");
    const promoteReq1 = parseSentFrame(transport.sent.at(-1));
    expect(promoteReq1).toMatchObject({
      type: "agent.queue.promote.request",
      agentId: "agent-a",
      messageId: "msg-1",
      activeTurnBehavior: "interrupt",
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.promote.response",
        payload: {
          requestId: promoteReq1.requestId,
          agentId: "agent-a",
          messageId: "msg-1",
          promoted: true,
          reason: null,
          error: null,
        },
      }),
    );
    await expect(promoteOk).resolves.toEqual({ promoted: true });

    const promoteMiss = client.promoteAgentQueueItem("agent-a", "msg-9", "steer");
    const promoteReq2 = parseSentFrame(transport.sent.at(-1));
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.promote.response",
        payload: {
          requestId: promoteReq2.requestId,
          agentId: "agent-a",
          messageId: "msg-9",
          promoted: false,
          reason: "not_found",
          error: null,
        },
      }),
    );
    await expect(promoteMiss).resolves.toEqual({ promoted: false, reason: "not_found" });

    // The store starts from what the list cached and asks only for what changed since.
    const store = client.agentQueue("agent-a");
    const unsubscribe = store.subscribe(() => {});
    expect(store.getSnapshot()).toMatchObject({
      status: "stale",
      data: { items: [QUEUED_ITEM], meta: { held: true } },
    });
    const subReq = await vi.waitFor(() => {
      const sent = parseSentFrame(transport.sent.at(-1));
      expect(sent).toEqual({
        type: "agent.queue.sync.request",
        requestId: expect.any(String),
        args: { agentId: "agent-a" },
        subscribe: {},
        sync: { epoch: "epoch-1", afterSeq: 2 },
      });
      return sent;
    });
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.sync.response",
        payload: {
          requestId: subReq.requestId,
          subscriptionId: "sub-q",
          sync: { mode: "changes", epoch: "epoch-1", headSeq: 3 },
          delta: { upserts: [], removals: [{ id: "msg-1", seq: 3 }] },
          error: null,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(store.getSnapshot()).toMatchObject({
        status: "ready",
        data: { items: [], meta: { held: true } },
        error: null,
      }),
    );
    transport.triggerMessage(
      wrapSessionMessage({
        type: "agent.queue.update",
        payload: {
          subscriptionId: "sub-q",
          epoch: "epoch-1",
          prevSeq: 3,
          seq: 4,
          event: {
            upserts: [{ seq: 4, value: { ...QUEUED_ITEM, state: "dispatching" } }],
            removals: [],
            meta: { held: false },
          },
        },
      }),
    );
    await vi.waitFor(() =>
      expect(store.getSnapshot()).toMatchObject({
        status: "ready",
        data: { items: [{ ...QUEUED_ITEM, state: "dispatching" }], meta: { held: false } },
      }),
    );
    unsubscribe();
    const release = await vi.waitFor(() => {
      const sent = parseSentFrame(transport.sent.at(-1));
      expect(sent).toMatchObject({
        type: "subscription.release.request",
        subscriptionId: "sub-q",
      });
      return sent;
    });
    // JAgentDesk's client waits for the release answer before it closes.
    transport.triggerMessage(
      wrapSessionMessage({
        type: "subscription.release.response",
        payload: { requestId: release.requestId, subscriptionId: "sub-q" },
      }),
    );
  });
});

test("advertises host-supplied frameCodecs in hello and omits frame_codecs on explicit opt-out", async () => {
  const { createNodeDeflateRawCodec } = await import("@jagentdesk/protocol/node-frame-codec");
  const mockWithCodec = createMockTransport();
  const clientWithCodec = new DaemonClient({
    url: "ws://test",
    clientId: "codec-advertised",
    frameCodecs: [createNodeDeflateRawCodec()],
    transportFactory: () => mockWithCodec.transport,
    reconnect: { enabled: false },
  });
  clients.push(clientWithCodec);
  const c1 = clientWithCodec.connect();
  mockWithCodec.triggerOpen({
    preserveSent: true,
    features: { binaryChunkingV1: true, frameCodecs: ["deflate-raw"] },
  });
  await c1;
  const hello1 = JSON.parse(assertStr(mockWithCodec.sent[0]));
  expect(hello1.capabilities.frame_codecs).toEqual(["deflate-raw"]);

  const mockOptOut = createMockTransport();
  const clientOptOut = new DaemonClient({
    url: "ws://test",
    clientId: "codec-opt-out",
    frameCodecs: [createNodeDeflateRawCodec()],
    capabilities: { frame_codecs: false },
    transportFactory: () => mockOptOut.transport,
    reconnect: { enabled: false },
  });
  clients.push(clientOptOut);
  const c2 = clientOptOut.connect();
  mockOptOut.triggerOpen({
    preserveSent: true,
    features: { binaryChunkingV1: true, frameCodecs: ["deflate-raw"] },
  });
  await c2;
  const hello2 = JSON.parse(assertStr(mockOptOut.sent[0]));
  expect(hello2.capabilities).not.toHaveProperty("frame_codecs");

  // Explicit empty array override must keep client and server in agreement (no compression negotiated)
  const mockEmptyOverride = createMockTransport();
  const clientEmptyOverride = new DaemonClient({
    url: "ws://test",
    clientId: "codec-empty-override",
    frameCodecs: [createNodeDeflateRawCodec()],
    capabilities: { frame_codecs: [] },
    transportFactory: () => mockEmptyOverride.transport,
    reconnect: { enabled: false },
  });
  clients.push(clientEmptyOverride);
  const c3 = clientEmptyOverride.connect();
  mockEmptyOverride.triggerOpen({
    preserveSent: true,
    features: { binaryChunkingV1: true, frameCodecs: ["deflate-raw"] },
  });
  await c3;
  const hello3 = JSON.parse(assertStr(mockEmptyOverride.sent[0]));
  expect(hello3.capabilities.frame_codecs).toEqual([]);
  mockEmptyOverride.sent.length = 0;
  await clientEmptyOverride.sendHostFrame("route-1", "a".repeat(4096));
  expect(mockEmptyOverride.sent).toHaveLength(1);
  // Must stay uncompressed (not wrapped in 0x31 ENCODED) because frame_codecs was overridden to []
  const sentFrame = mockEmptyOverride.sent[0];
  expect(
    sentFrame instanceof Uint8Array && sentFrame[0] === 0x31 && (sentFrame[3]! & 0x04) !== 0,
  ).toBe(false);
});

test("async codec protocol error closes the client transport with 4003", async () => {
  const mock = createMockTransport();
  const closed = vi.fn();
  mock.transport.close = closed;
  const failingAsyncCodec = {
    id: "deflate-raw",
    encode: async (input: Uint8Array) => input,
    decode: async () => {
      throw new Error("corrupt async payload");
    },
  };
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "async-codec-error",
    frameCodecs: [failingAsyncCodec],
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  mock.triggerOpen({
    features: { binaryChunkingV1: true, frameCodecs: ["deflate-raw"] },
  });
  await connecting;
  mock.triggerMessage(new Uint8Array([0x31, 1, 0, 0x07, 1, 2, 3]));
  await expect.poll(() => closed.mock.calls[0]).toEqual([4003, "Invalid frame transport"]);
});

test("a local transport advertises no frame codecs unless the caller lists them explicitly", async () => {
  const { createNodeDeflateRawCodec } = await import("@jagentdesk/protocol/node-frame-codec");
  const codec = createNodeDeflateRawCodec();
  const connectLocal = async (capabilities?: Record<string, unknown>) => {
    const mock = createMockTransport();
    mock.transport.local = true;
    const client = new DaemonClient({
      url: "ws://127.0.0.1:6767/ws",
      clientId: "codec-local",
      frameCodecs: [codec],
      ...(capabilities ? { capabilities } : {}),
      transportFactory: () => mock.transport,
      reconnect: { enabled: false },
    });
    clients.push(client);
    const connecting = client.connect();
    mock.triggerOpen({
      preserveSent: true,
      features: { binaryChunkingV1: true, frameCodecs: ["deflate-raw"] },
    });
    await connecting;
    const hello = JSON.parse(assertStr(mock.sent[0]));
    mock.sent.length = 0;
    await client.sendHostFrame("route-1", "a".repeat(4096));
    const sent = mock.sent[0];
    return {
      client,
      advertised: hello.capabilities.frame_codecs,
      compressed: sent instanceof Uint8Array && sent[0] === 0x31 && (sent[3]! & 0x04) !== 0,
    };
  };

  const local = await connectLocal();
  expect(local.advertised).toBeUndefined();
  expect(local.compressed).toBe(false);
  // Routed hosts reached through this client still get the installed codecs.
  expect(local.client.getFrameCodecs()).toEqual([codec]);

  const explicit = await connectLocal({ frame_codecs: ["deflate-raw"] });
  expect(explicit.advertised).toEqual(["deflate-raw"]);
  expect(explicit.compressed).toBe(true);
});

test("an older daemon that omits features.frameCodecs gets uncompressed frames from a codec-capable client", async () => {
  const { createNodeDeflateRawCodec } = await import("@jagentdesk/protocol/node-frame-codec");
  const mock = createMockTransport();
  const client = new DaemonClient({
    url: "ws://192.168.1.12:6767/ws",
    clientId: "codec-old-daemon",
    frameCodecs: [createNodeDeflateRawCodec()],
    transportFactory: () => mock.transport,
    reconnect: { enabled: false },
  });
  clients.push(client);
  const connecting = client.connect();
  // JAgentDesk v0.12.13 and older advertise chunking but no frame codecs.
  mock.triggerOpen({ preserveSent: true, features: { binaryChunkingV1: true } });
  await connecting;
  const hello = JSON.parse(assertStr(mock.sent[0]));
  expect(hello.capabilities.frame_codecs).toEqual(["deflate-raw"]);
  mock.sent.length = 0;
  await client.sendHostFrame("route-1", "a".repeat(4096));
  const sent = mock.sent[0];
  expect(sent instanceof Uint8Array && sent[0] === 0x31 && (sent[3]! & 0x04) !== 0).toBe(false);
});
