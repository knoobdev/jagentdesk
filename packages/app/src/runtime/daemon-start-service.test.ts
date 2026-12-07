import { describe, expect, it, vi } from "vitest";
import { DaemonStartService, upsertDesktopDaemonConnection } from "./daemon-start-service";
import type { HostRuntimeStore } from "./host-runtime";
import type { DesktopDaemonStatus } from "@/desktop/daemon/desktop-daemon";
import type { HostProfile } from "@/types/host-connection";
import {
  isDesktopSignedLocalHost,
  resetDesktopSignedLocalHostsForTests,
} from "./desktop-signed-local-hosts";

interface RecordedUpsert {
  listenAddress: string;
  serverId: string;
  hostname: string | null;
}

interface RecordedTailnetUpsert {
  serverId: string;
  tailnetAddress: string;
  useTls: boolean;
  daemonPublicKeyB64: string;
  label?: string;
  automatic?: boolean;
}

function createFakeStore(): {
  store: Pick<HostRuntimeStore, "getHosts" | "upsertConnectionFromListen">;
  upserts: RecordedUpsert[];
} {
  const upserts: RecordedUpsert[] = [];
  const store = {
    getHosts: () => [],
    upsertConnectionFromListen: async (input: RecordedUpsert) => {
      upserts.push(input);
      return {} as Awaited<ReturnType<HostRuntimeStore["upsertConnectionFromListen"]>>;
    },
  };
  return { store, upserts };
}

function createTailnetStore(): {
  store: Pick<HostRuntimeStore, "getHosts" | "upsertConnectionFromListen"> &
    Pick<HostRuntimeStore, "upsertTailnetConnection">;
  localUpserts: RecordedUpsert[];
  tailnetUpserts: RecordedTailnetUpsert[];
} {
  const localUpserts: RecordedUpsert[] = [];
  const tailnetUpserts: RecordedTailnetUpsert[] = [];
  const hosts: HostProfile[] = [];
  const store = {
    getHosts: () => hosts,
    upsertConnectionFromListen: async (input: RecordedUpsert) => {
      localUpserts.push(input);
      return {} as Awaited<ReturnType<HostRuntimeStore["upsertConnectionFromListen"]>>;
    },
    upsertTailnetConnection: async (input: RecordedTailnetUpsert) => {
      tailnetUpserts.push(input);
      return {} as Awaited<ReturnType<HostRuntimeStore["upsertTailnetConnection"]>>;
    },
  };
  return { store, localUpserts, tailnetUpserts };
}

function makeStatus(overrides: Partial<DesktopDaemonStatus> = {}): DesktopDaemonStatus {
  return {
    serverId: "srv_desktop",
    status: "running",
    listen: "127.0.0.1:6767",
    hostname: "desktop",
    pid: 1234,
    home: "/home",
    version: "0.0.0",
    desktopManaged: true,
    error: null,
    ...overrides,
  };
}

describe("DaemonStartService", () => {
  it("upserts the connection on a successful daemon start", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus(),
    });

    const result = await service.start();

    expect(result).toEqual({ ok: true });
    expect(fake.upserts).toEqual([
      { listenAddress: "127.0.0.1:6767", serverId: "srv_desktop", hostname: "desktop" },
    ]);
    expect(service.getLastError()).toBeNull();
    expect(service.isRunning()).toBe(false);
  });

  it("passes the selected transport mode to managed daemon startup", async () => {
    const fake = createFakeStore();
    const startDesktopDaemon = vi.fn(async (_options?: { enableTailscale?: boolean }) =>
      makeStatus(),
    );
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon,
      getTailnetMode: async () => "off",
    });

    await service.start();

    expect(startDesktopDaemon).toHaveBeenCalledWith({
      enableTailscale: false,
      waitForReady: false,
    });
  });

  it("returns before a cold daemon is ready and reconciles it in the background", async () => {
    const fake = createFakeStore();
    let resolveStatus: ((status: DesktopDaemonStatus) => void) | undefined;
    const startDesktopDaemon = vi.fn(async () => makeStatus({ status: "starting", serverId: "" }));
    const getDesktopDaemonStatus = vi.fn(
      () =>
        new Promise<DesktopDaemonStatus>((resolve) => {
          resolveStatus = resolve;
        }),
    );
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon,
      getDesktopDaemonStatus,
      getTailnetMode: async () => "off",
    });

    await expect(service.start()).resolves.toEqual({ ok: true });
    expect(service.isRunning()).toBe(false);
    expect(fake.upserts).toEqual([]);
    await vi.waitFor(() => expect(getDesktopDaemonStatus).toHaveBeenCalled());

    resolveStatus?.(makeStatus());
    await vi.waitFor(() => expect(fake.upserts).toHaveLength(1));
    expect(service.getLastError()).toBeNull();
  });

  it("reports lastError after a missing listen address and clears running state when done", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus({ listen: null }),
    });

    const result = await service.start();

    expect(result).toEqual({
      ok: false,
      error: "Desktop daemon did not return a listen address.",
    });
    expect(service.getLastError()).toBe("Desktop daemon did not return a listen address.");
    expect(service.isRunning()).toBe(false);
    expect(fake.upserts).toEqual([]);
  });

  it("reports lastError when the daemon does not return a server id", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus({ serverId: "" }),
    });

    const result = await service.start();

    expect(result).toEqual({ ok: false, error: "Desktop daemon did not return a server id." });
    expect(service.getLastError()).toBe("Desktop daemon did not return a server id.");
    expect(fake.upserts).toEqual([]);
  });

  it("reports lastError when the listen address is unsupported", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus({ listen: "???" }),
    });

    const result = await service.start();

    expect(result.ok).toBe(false);
    expect(service.getLastError()).toContain("unsupported listen address");
    expect(fake.upserts).toEqual([]);
  });

  it("reports lastError when the underlying start call throws", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => {
        throw new Error("ipc broke");
      },
    });

    const result = await service.start();

    expect(result).toEqual({ ok: false, error: "ipc broke" });
    expect(service.getLastError()).toBe("ipc broke");
  });

  it("clears lastError on retry entry and reports null after subsequent success", async () => {
    const fake = createFakeStore();
    const startMock = vi
      .fn<() => Promise<DesktopDaemonStatus>>()
      .mockRejectedValueOnce(new Error("ipc broke"))
      .mockResolvedValueOnce(makeStatus());
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: () => startMock(),
    });

    const failure = await service.start();
    expect(failure.ok).toBe(false);
    expect(service.getLastError()).toBe("ipc broke");

    const success = await service.start();
    expect(success).toEqual({ ok: true });
    expect(service.getLastError()).toBeNull();
  });

  it("notifies subscribers when isRunning toggles between calls", async () => {
    const fake = createFakeStore();
    let resolveStart: ((value: DesktopDaemonStatus) => void) | undefined;
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: () =>
        new Promise<DesktopDaemonStatus>((resolve) => {
          resolveStart = resolve;
        }),
    });

    const runningSnapshots: boolean[] = [];
    service.subscribe(() => {
      runningSnapshots.push(service.isRunning());
    });

    const startPromise = service.start();
    expect(service.isRunning()).toBe(true);
    expect(runningSnapshots).toEqual([true]);

    await vi.waitFor(() => expect(resolveStart).toBeTypeOf("function"));
    resolveStart?.(makeStatus());
    await startPromise;

    expect(service.isRunning()).toBe(false);
    expect(runningSnapshots).toEqual([true, false]);
  });

  it("stays running while deciding whether the managed daemon should start", async () => {
    const fake = createFakeStore();
    let resolveCondition: ((value: boolean) => void) | undefined;
    let daemonStartCount = 0;
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => {
        daemonStartCount += 1;
        return makeStatus();
      },
    });

    const startPromise = service.startIfEnabled({
      shouldStart: () =>
        new Promise<boolean>((resolve) => {
          resolveCondition = resolve;
        }),
    });

    expect(service.isRunning()).toBe(true);
    expect(daemonStartCount).toBe(0);

    resolveCondition?.(true);
    await startPromise;

    expect(service.isRunning()).toBe(false);
    expect(daemonStartCount).toBe(1);
  });

  it("shares concurrent startup calls instead of starting two daemon supervisors", async () => {
    const fake = createFakeStore();
    let resolveStart: ((value: DesktopDaemonStatus) => void) | undefined;
    const startDesktopDaemon = vi.fn(
      () =>
        new Promise<DesktopDaemonStatus>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon,
    });

    const first = service.startIfEnabled({ shouldStart: true });
    const second = service.startIfEnabled({ shouldStart: true });

    expect(service.isRunning()).toBe(true);
    await vi.waitFor(() => expect(startDesktopDaemon).toHaveBeenCalledTimes(1));
    resolveStart?.(makeStatus());

    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(startDesktopDaemon).toHaveBeenCalledTimes(1);
    expect(service.isRunning()).toBe(false);
  });

  it("finishes without starting the daemon when management is disabled", async () => {
    const fake = createFakeStore();
    let daemonStartCount = 0;
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => {
        daemonStartCount += 1;
        return makeStatus();
      },
    });

    const result = await service.startIfEnabled({ shouldStart: false });

    expect(result).toEqual({ ok: true });
    expect(service.isRunning()).toBe(false);
    expect(daemonStartCount).toBe(0);
  });

  it("clears the error and notifies subscribers when retry begins", async () => {
    const fake = createFakeStore();
    const startMock = vi
      .fn<() => Promise<DesktopDaemonStatus>>()
      .mockRejectedValueOnce(new Error("ipc broke"))
      .mockResolvedValueOnce(makeStatus());
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: () => startMock(),
    });

    await service.start();
    expect(service.getLastError()).toBe("ipc broke");

    const errorSnapshots: Array<string | null> = [];
    service.subscribe(() => {
      errorSnapshots.push(service.getLastError());
    });

    await service.start();
    expect(errorSnapshots[0]).toBeNull();
    expect(service.getLastError()).toBeNull();
  });

  it("surfaces settings errors through the daemon startup state", async () => {
    const fake = createFakeStore();
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus(),
    });

    const result = await service.startIfEnabled({
      shouldStart: async () => {
        throw new Error("settings file unreadable");
      },
    });

    expect(result).toEqual({
      ok: false,
      error: "Failed to evaluate desktop daemon settings: settings file unreadable",
    });
    expect(service.getLastError()).toBe(
      "Failed to evaluate desktop daemon settings: settings file unreadable",
    );
    expect(service.isRunning()).toBe(false);
  });

  it("stops notifying after a subscriber unsubscribes", async () => {
    const fake = createFakeStore();
    let notifications = 0;
    const service = new DaemonStartService({
      store: fake.store,
      startDesktopDaemon: async () => makeStatus({ listen: null }),
    });
    const unsubscribe = service.subscribe(() => {
      notifications += 1;
    });

    await service.start();
    const countAfterFirst = notifications;
    expect(countAfterFirst).toBeGreaterThan(0);

    unsubscribe();
    await service.start();
    expect(notifications).toBe(countAfterFirst);
  });
});

describe("upsertDesktopDaemonConnection", () => {
  it("upserts a valid desktop daemon status", async () => {
    const fake = createFakeStore();

    const result = await upsertDesktopDaemonConnection(fake.store, makeStatus());

    expect(result).toEqual({ ok: true });
    expect(fake.upserts).toEqual([
      { listenAddress: "127.0.0.1:6767", serverId: "srv_desktop", hostname: "desktop" },
    ]);
  });

  it("rejects a missing listen address without upserting", async () => {
    const fake = createFakeStore();

    const result = await upsertDesktopDaemonConnection(fake.store, makeStatus({ listen: null }));

    expect(result).toEqual({
      ok: false,
      error: "Desktop daemon did not return a listen address.",
    });
    expect(fake.upserts).toEqual([]);
  });

  it("rejects a missing server id without upserting", async () => {
    const fake = createFakeStore();

    const result = await upsertDesktopDaemonConnection(fake.store, makeStatus({ serverId: "" }));

    expect(result).toEqual({
      ok: false,
      error: "Desktop daemon did not return a server id.",
    });
    expect(fake.upserts).toEqual([]);
  });

  it("rejects an unsupported listen address without upserting", async () => {
    const fake = createFakeStore();

    const result = await upsertDesktopDaemonConnection(fake.store, makeStatus({ listen: "???" }));

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain("unsupported listen address");
    expect(fake.upserts).toEqual([]);
  });

  it("upserts the Local connection and the verified tailnet connection in tailnet mode", async () => {
    const fake = createTailnetStore();
    const daemon = makeStatus({
      tailnetAddress: "node-3.example.ts.net:6768",
      daemonPublicKeyB64: "daemon-public-key",
      tailscaleConnected: true,
    });

    const result = await upsertDesktopDaemonConnection(fake.store, daemon, "tailnet");

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toEqual([
      { listenAddress: "127.0.0.1:6767", serverId: "srv_desktop", hostname: "desktop" },
    ]);
    expect(fake.tailnetUpserts).toEqual([
      {
        serverId: "srv_desktop",
        tailnetAddress: "node-3.example.ts.net:6768",
        useTls: false,
        daemonPublicKeyB64: "daemon-public-key",
        label: "desktop",
        automatic: true,
      },
    ]);
  });

  it("adds the verified tailnet connection to an existing local desktop host", async () => {
    const fake = createTailnetStore();
    fake.store.getHosts = () => [
      {
        serverId: "srv_desktop",
        label: "desktop",
        appearance: {} as HostProfile["appearance"],
        lifecycle: {},
        connections: [
          { id: "direct:localhost:6768", type: "directTcp", endpoint: "localhost:6768" },
        ],
        preferredConnectionId: "direct:localhost:6768",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const daemon = makeStatus({
      listen: "127.0.0.1:6768",
      tailnetAddress: "node-3.example.ts.net:6768",
      daemonPublicKeyB64: "daemon-public-key",
      tailscaleConnected: true,
    });

    const result = await upsertDesktopDaemonConnection(fake.store, daemon, "tailnet");

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toEqual([]);
    expect(fake.tailnetUpserts).toHaveLength(1);
    expect(fake.tailnetUpserts[0]).toMatchObject({
      serverId: "srv_desktop",
      tailnetAddress: "node-3.example.ts.net:6768",
      daemonPublicKeyB64: "daemon-public-key",
    });
    expect(fake.store.getHosts()[0]?.preferredConnectionId).toBe("direct:localhost:6768");
  });

  it("keeps the Local connection while Tailscale is still signing in", async () => {
    const fake = createTailnetStore();
    const daemon = makeStatus({
      tailnetAddress: null,
      daemonPublicKeyB64: null,
      tailscaleConnected: false,
    });

    const result = await upsertDesktopDaemonConnection(fake.store, daemon, "tailnet");

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toHaveLength(1);
    expect(fake.tailnetUpserts).toEqual([]);
  });

  it("connects a fresh desktop to its bundled daemon as Local without any Tailscale step", async () => {
    const fake = createTailnetStore();

    const result = await upsertDesktopDaemonConnection(fake.store, makeStatus(), null);

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toEqual([
      { listenAddress: "127.0.0.1:6767", serverId: "srv_desktop", hostname: "desktop" },
    ]);
    expect(fake.tailnetUpserts).toEqual([]);
  });

  it("adds the Local connection to a v0.10.0 desktop host that only had its tailnet route", async () => {
    const fake = createTailnetStore();
    fake.store.getHosts = () => [
      {
        serverId: "srv_desktop",
        label: "desktop",
        appearance: {} as HostProfile["appearance"],
        lifecycle: {},
        connections: [
          {
            id: "tailnet:node-3.example.ts.net:6768",
            type: "tailnet",
            tailnetAddress: "node-3.example.ts.net:6768",
            daemonPublicKeyB64: "daemon-public-key",
          },
        ],
        preferredConnectionId: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const result = await upsertDesktopDaemonConnection(
      fake.store,
      makeStatus({ listen: "127.0.0.1:6768" }),
      "tailnet",
    );

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toEqual([
      { listenAddress: "127.0.0.1:6768", serverId: "srv_desktop", hostname: "desktop" },
    ]);
  });

  it("accepts a sign-in status without a listen address for a registered host", async () => {
    const fake = createTailnetStore();
    fake.store.getHosts = () => [
      {
        serverId: "srv_desktop",
        label: "desktop",
        appearance: {} as HostProfile["appearance"],
        lifecycle: {},
        connections: [
          { id: "direct:localhost:6768", type: "directTcp", endpoint: "localhost:6768" },
        ],
        preferredConnectionId: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const result = await upsertDesktopDaemonConnection(
      fake.store,
      makeStatus({
        listen: null,
        tailnetAddress: "node-3.example.ts.net:6768",
        daemonPublicKeyB64: "daemon-public-key",
        tailscaleConnected: true,
      }),
      "tailnet",
    );

    expect(result).toEqual({ ok: true });
    expect(fake.localUpserts).toEqual([]);
    expect(fake.tailnetUpserts).toHaveLength(1);
  });

  it("signs the Local hello only for daemons this desktop started", async () => {
    resetDesktopSignedLocalHostsForTests();
    await upsertDesktopDaemonConnection(createFakeStore().store, makeStatus());
    await upsertDesktopDaemonConnection(
      createFakeStore().store,
      makeStatus({ serverId: "srv_cli", desktopManaged: false }),
    );

    expect(isDesktopSignedLocalHost("srv_desktop")).toBe(true);
    expect(isDesktopSignedLocalHost("srv_cli")).toBe(false);
  });
});
