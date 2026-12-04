import { describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { providerSnapshotIcons } from "@/data/provider-icons";
import { syncPluginCatalog } from "./catalog-sync-model";

describe("plugin client execution approval (ADR-0087)", () => {
  it("asks about installed plugins only; bundled plugins never wait for approval", async () => {
    const catalog = [
      { id: "antigravity-provider", clientBundle: "bundled()" },
      { id: "acme-notes", clientBundle: "installed()" },
      { id: "server-only", clientBundle: "" },
    ];
    const client = {
      getPluginCatalog: vi.fn(async () => catalog),
      on: vi.fn(() => () => undefined),
    } as unknown as DaemonClient;
    const reconciled: string[][] = [];
    const installed: string[][] = [];
    const approvals = {
      load: vi.fn(async () => undefined),
      reconcileHostPlugins: (_serverId: string, ids: readonly string[]) => {
        reconciled.push([...ids]);
      },
      clearHostPending: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
    };
    const stop = syncPluginCatalog({
      serverId: "host",
      client,
      audio: { play: async () => 0 },
      connected: true,
      supported: true,
      registry: {
        installCatalog: (_serverId, entries) => {
          installed.push(entries.map((entry) => entry.id));
          return true;
        },
        getSnapshot: () => [],
        removeHost: vi.fn(),
        setCatalogStatus: vi.fn(),
      },
      approvals,
      isBundledPlugin: (id) => id === "antigravity-provider",
    });
    await vi.waitFor(() => expect(installed).toHaveLength(1));
    expect(reconciled).toEqual([["acme-notes"]]);
    expect(approvals.load).toHaveBeenCalledTimes(1);
    stop();
    expect(approvals.clearHostPending).toHaveBeenCalledWith("host");
  });
});

describe("plugin provider icons (Paseo #4664)", () => {
  it("records the host's provider icons before the catalog installs", async () => {
    const order: string[] = [];
    const client = {
      getProvidersSnapshot: vi.fn(async () => {
        order.push("snapshot");
        return {
          entries: [{ provider: "acme-agent", iconSvg: '<svg viewBox="0 0 1 1"></svg>' }],
        };
      }),
      getPluginCatalog: vi.fn(async () => {
        order.push("catalog");
        return [{ id: "acme-notes", clientBundle: "installed()" }];
      }),
      on: vi.fn(() => () => undefined),
    } as unknown as DaemonClient;
    const stop = syncPluginCatalog({
      serverId: "icons-host",
      client,
      audio: { play: async () => 0 },
      connected: true,
      supported: true,
      supportsProviderSnapshots: true,
      registry: {
        installCatalog: () => {
          order.push("install");
          expect(providerSnapshotIcons.getState().get("icons-host")?.has("acme-agent")).toBe(true);
          return true;
        },
        getSnapshot: () => [],
        removeHost: vi.fn(),
        setCatalogStatus: vi.fn(),
      },
    });
    await vi.waitFor(() => expect(order).toContain("install"));
    expect(order).toEqual(["snapshot", "catalog", "install"]);
    stop();
  });

  it("installs the catalog when the host cannot send provider snapshots", async () => {
    const client = {
      getProvidersSnapshot: vi.fn(),
      getPluginCatalog: vi.fn(async () => [{ id: "acme-notes", clientBundle: "installed()" }]),
      on: vi.fn(() => () => undefined),
    } as unknown as DaemonClient;
    const installCatalog = vi.fn(() => true);
    const stop = syncPluginCatalog({
      serverId: "old-host",
      client,
      audio: { play: async () => 0 },
      connected: true,
      supported: true,
      registry: {
        installCatalog,
        getSnapshot: () => [],
        removeHost: vi.fn(),
        setCatalogStatus: vi.fn(),
      },
    });
    await vi.waitFor(() => expect(installCatalog).toHaveBeenCalledTimes(1));
    expect(client.getProvidersSnapshot).not.toHaveBeenCalled();
    stop();
  });
});
