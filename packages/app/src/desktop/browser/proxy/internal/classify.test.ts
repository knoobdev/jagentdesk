import { describe, expect, it } from "vitest";
import type { HostConnection } from "@/types/host-connection";
import {
  classifyHostBrowserRouting,
  extractBrowserProxyTarget,
  isLoopbackBrowserUrl,
  isLoopbackHost,
  shouldOpenUrlInProxiedWorkspaceBrowser,
} from "./classify";

describe("loopback URL classification", () => {
  it("recognizes localhost, *.localhost, 127.x, and ::1 hosts", () => {
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("LOCALHOST")).toBe(true);
    expect(isLoopbackHost("web.localhost")).toBe(true);
    expect(isLoopbackHost("api.v2.localhost")).toBe(true);
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("127.0.0.2")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("[::1]")).toBe(true);

    expect(isLoopbackHost("example.com")).toBe(false);
    expect(isLoopbackHost("localhost.example.com")).toBe(false);
    expect(isLoopbackHost("192.168.1.5")).toBe(false);
    expect(isLoopbackHost("10.0.0.1")).toBe(false);
  });

  it("matches only http/https loopback URLs", () => {
    expect(isLoopbackBrowserUrl("http://localhost:5173")).toBe(true);
    expect(isLoopbackBrowserUrl("https://app.localhost:6767/dashboard")).toBe(true);
    expect(isLoopbackBrowserUrl("http://127.0.0.1:3000/api")).toBe(true);
    expect(isLoopbackBrowserUrl("http://[::1]:8080")).toBe(true);

    expect(isLoopbackBrowserUrl("https://github.com/jagentdesk/jagentdesk")).toBe(false);
    expect(isLoopbackBrowserUrl("http://10.0.0.5:3000")).toBe(false);
    expect(isLoopbackBrowserUrl("ws://localhost:3000")).toBe(false);
    expect(isLoopbackBrowserUrl("not-a-url")).toBe(false);
  });
});

describe("classifyHostBrowserRouting", () => {
  const remoteTcp: HostConnection = {
    id: "direct:10.0.0.5:6767",
    type: "directTcp",
    endpoint: "10.0.0.5:6767",
  };
  const localTcp: HostConnection = {
    id: "direct:127.0.0.1:6767",
    type: "directTcp",
    endpoint: "127.0.0.1:6767",
  };
  const localSocket: HostConnection = {
    id: "socket:/tmp/jagentdesk.sock",
    type: "directSocket",
    path: "/tmp/jagentdesk.sock",
  };
  const tailnetConn: HostConnection = {
    id: "tailnet:100.64.0.7:6768",
    type: "tailnet",
    tailnetAddress: "100.64.0.7:6768",
    daemonPublicKeyB64: "AAAA",
  };
  const relayConn: HostConnection = {
    id: "relay:wss:relay.jagentdesk.test:443",
    type: "relay",
    endpoint: "relay.jagentdesk.test:443",
    useTls: true,
    daemonPublicKeyB64: "AAAA",
  };
  const routedConn: HostConnection = {
    id: "routed:origin-1",
    type: "routed",
    originServerId: "origin-1",
  };

  it("classifies local socket, pipe, and loopback directTcp connections as local", () => {
    expect(
      classifyHostBrowserRouting({
        serverId: "local-1",
        connections: [localSocket],
        activeConnection: {
          type: "directSocket",
          endpoint: "/tmp/jagentdesk.sock",
          display: "socket",
        },
        activeConnectionId: localSocket.id,
        connectionStatus: "online",
        features: { networkTunnel: true },
      }),
    ).toEqual({ kind: "local" });

    expect(
      classifyHostBrowserRouting({
        serverId: "local-2",
        connections: [localTcp],
        activeConnection: {
          type: "directTcp",
          endpoint: "127.0.0.1:6767",
          display: "127.0.0.1:6767",
        },
        activeConnectionId: localTcp.id,
        connectionStatus: "online",
        features: { networkTunnel: true },
      }),
    ).toEqual({ kind: "local" });
  });

  it("classifies remote directTcp and relay hosts with networkTunnel as supported", () => {
    expect(
      classifyHostBrowserRouting({
        serverId: "remote-tcp",
        connections: [remoteTcp],
        activeConnection: {
          type: "directTcp",
          endpoint: "10.0.0.5:6767",
          display: "10.0.0.5:6767",
        },
        activeConnectionId: remoteTcp.id,
        connectionStatus: "online",
        features: { networkTunnel: true },
      }),
    ).toEqual({
      kind: "remote",
      support: "supported",
      target: { type: "directTcp", endpoint: "10.0.0.5:6767" },
    });

    expect(extractBrowserProxyTarget("remote-relay", relayConn)).toEqual({
      type: "relay",
      serverId: "remote-relay",
      relayEndpoint: "relay.jagentdesk.test:443",
      useTls: true,
      daemonPublicKeyB64: "AAAA",
    });
  });

  it("loads tailnet hosts locally: main cannot dial a tailnet host per tab yet (ADR-0065 §4)", () => {
    expect(extractBrowserProxyTarget("remote-tailnet", tailnetConn)).toBeNull();
    expect(
      classifyHostBrowserRouting({
        serverId: "remote-tailnet",
        connections: [tailnetConn],
        activeConnection: {
          type: "tailnet",
          endpoint: "100.64.0.7:6768",
          display: "100.64.0.7:6768",
        },
        activeConnectionId: tailnetConn.id,
        connectionStatus: "online",
        features: { networkTunnel: true },
      }),
    ).toEqual({ kind: "remote", support: "transport_unsupported" });
  });

  it("fails closed for old daemons, connecting hosts, and offline remote hosts", () => {
    expect(
      classifyHostBrowserRouting({
        serverId: "old-daemon",
        connections: [remoteTcp],
        activeConnection: {
          type: "directTcp",
          endpoint: "10.0.0.5:6767",
          display: "10.0.0.5:6767",
        },
        activeConnectionId: remoteTcp.id,
        connectionStatus: "online",
        features: {},
      }),
    ).toEqual({ kind: "remote", support: "daemon_update_required" });

    expect(
      classifyHostBrowserRouting({
        serverId: "offline-remote",
        connections: [tailnetConn],
        activeConnection: null,
        activeConnectionId: null,
        connectionStatus: "offline",
        features: null,
      }),
    ).toEqual({ kind: "remote", support: "host_offline" });

    expect(
      classifyHostBrowserRouting({
        serverId: "connecting-remote",
        connections: [relayConn],
        activeConnection: null,
        activeConnectionId: null,
        connectionStatus: "connecting",
        features: null,
      }),
    ).toEqual({ kind: "remote", support: "host_connecting" });
  });

  it.each([
    ["idle", "host_connecting"],
    ["connecting", "host_connecting"],
    ["offline", "host_offline"],
  ] as const)(
    "fails closed when host profile has no saved connections and is %s",
    (connectionStatus, expectedSupport) => {
      expect(
        classifyHostBrowserRouting({
          serverId: "unhydrated-host",
          connections: [],
          activeConnection: null,
          activeConnectionId: null,
          connectionStatus,
          features: null,
          origin: null,
        }),
      ).toEqual({ kind: "remote", support: expectedSupport });
    },
  );

  describe("routed hosts (Paseo #11561)", () => {
    const routedFeatures = { networkTunnel: true, routedNetworkTunnel: true };
    const routedHost = {
      serverId: "routed-host",
      connections: [routedConn],
      activeConnection: {
        type: "routed" as const,
        endpoint: "origin-1",
        display: "via origin-1",
      },
      activeConnectionId: routedConn.id,
      connectionStatus: "online" as const,
      features: routedFeatures,
    };
    const origin = (connection: HostConnection, active: Record<string, string>) => ({
      serverId: "origin-1",
      connections: [connection],
      activeConnection: active as never,
      activeConnectionId: connection.id,
      connectionStatus: "online" as const,
      features: routedFeatures,
    });
    const localOrigin = origin(localSocket, {
      type: "directSocket",
      endpoint: "/tmp/jagentdesk.sock",
      display: "socket",
    });

    it("tunnels through the local daemon's socket", () => {
      expect(classifyHostBrowserRouting({ ...routedHost, origin: localOrigin })).toEqual({
        kind: "remote",
        support: "supported",
        target: {
          type: "routed",
          serverId: "routed-host",
          originServerId: "origin-1",
          origin: { type: "directSocket", path: "/tmp/jagentdesk.sock" },
        },
      });
    });

    it("carries a direct TCP origin's password", () => {
      const tcp: HostConnection = { ...remoteTcp, password: "origin-secret" } as HostConnection;
      expect(
        classifyHostBrowserRouting({
          ...routedHost,
          origin: origin(tcp, {
            type: "directTcp",
            endpoint: "10.0.0.5:6767",
            display: "10.0.0.5:6767",
          }),
        }),
      ).toMatchObject({
        support: "supported",
        target: {
          origin: { type: "directTcp", endpoint: "10.0.0.5:6767", password: "origin-secret" },
        },
      });
    });

    it("needs routedNetworkTunnel on both daemons", () => {
      expect(
        classifyHostBrowserRouting({
          ...routedHost,
          features: { networkTunnel: true },
          origin: localOrigin,
        }),
      ).toEqual({ kind: "remote", support: "daemon_update_required" });
      expect(
        classifyHostBrowserRouting({
          ...routedHost,
          origin: { ...localOrigin, features: { networkTunnel: true } },
        }),
      ).toEqual({ kind: "remote", support: "daemon_update_required" });
    });

    it("loads locally when Electron main cannot authenticate to the origin", () => {
      expect(
        classifyHostBrowserRouting({
          ...routedHost,
          origin: origin(relayConn, {
            type: "relay",
            endpoint: "relay.jagentdesk.test:443",
            display: "relay",
          }),
        }),
      ).toEqual({ kind: "remote", support: "transport_unsupported" });
    });

    it("waits for or reports an unknown or offline origin", () => {
      expect(classifyHostBrowserRouting({ ...routedHost, origin: null })).toEqual({
        kind: "remote",
        support: "host_offline",
      });
      expect(
        classifyHostBrowserRouting({
          ...routedHost,
          origin: { ...localOrigin, connectionStatus: "connecting" },
        }),
      ).toEqual({ kind: "remote", support: "host_connecting" });
    });
  });

  it("routes only loopback URLs on supported remote hosts in Electron to a proxied browser tab", () => {
    const supportedRemote = {
      kind: "remote" as const,
      support: "supported" as const,
      target: { type: "directTcp" as const, endpoint: "10.0.0.5:6767" },
    };
    const oldRemote = { kind: "remote" as const, support: "daemon_update_required" as const };
    const local = { kind: "local" as const };

    expect(
      shouldOpenUrlInProxiedWorkspaceBrowser({
        isElectron: true,
        url: "http://localhost:5173",
        routing: supportedRemote,
      }),
    ).toBe(true);
    expect(
      shouldOpenUrlInProxiedWorkspaceBrowser({
        isElectron: true,
        url: "https://github.com/jagentdesk/jagentdesk",
        routing: supportedRemote,
      }),
    ).toBe(false);
    expect(
      shouldOpenUrlInProxiedWorkspaceBrowser({
        isElectron: true,
        url: "http://localhost:5173",
        routing: oldRemote,
      }),
    ).toBe(false);
    expect(
      shouldOpenUrlInProxiedWorkspaceBrowser({
        isElectron: true,
        url: "http://localhost:5173",
        routing: local,
      }),
    ).toBe(false);
    expect(
      shouldOpenUrlInProxiedWorkspaceBrowser({
        isElectron: false,
        url: "http://localhost:5173",
        routing: supportedRemote,
      }),
    ).toBe(false);
  });
});
