import { readHostRegistry, writeHostRegistry, forgetUnreadableHost } from "./host-connection";
import { describe, expect, it } from "vitest";
import { defaultHostAppearance } from "@/hosts/appearance";
import {
  disambiguateHostLabels,
  hostHasLocalConnection,
  hostHasTailnetConnection,
  normalizeStoredHostProfile,
  orderHostsLocalFirst,
  resolveActiveHostServerId,
  upsertHostConnectionInProfiles,
  type HostConnection,
  type HostProfile,
} from "./host-connection";

function makeVisibilityHost(serverId: string, connections: HostConnection[]): HostProfile {
  return {
    serverId,
    label: serverId,
    appearance: defaultHostAppearance(),
    lifecycle: {},
    connections,
    preferredConnectionId: connections[0]?.id ?? null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const visibilityDirect: HostConnection = {
  id: "direct:localhost:6797",
  type: "directTcp",
  endpoint: "localhost:6797",
};
const visibilitySocket: HostConnection = {
  id: "socket:/tmp/jagentdesk.sock",
  type: "directSocket",
  path: "/tmp/jagentdesk.sock",
};
const visibilityTailnet: HostConnection = {
  id: "tailnet:node-1:6768",
  type: "tailnet",
  tailnetAddress: "node-1.example.ts.net:6768",
  daemonPublicKeyB64: "k",
};

describe("hostHasLocalConnection / hostHasTailnetConnection", () => {
  it("treats a tailnet-only host as having no local connection", () => {
    const host = makeVisibilityHost("srv_tail", [visibilityTailnet]);
    expect(hostHasLocalConnection(host)).toBe(false);
    expect(hostHasTailnetConnection(host)).toBe(true);
  });

  it("treats a direct/socket/pipe host as having a local connection", () => {
    expect(hostHasLocalConnection(makeVisibilityHost("srv_tcp", [visibilityDirect]))).toBe(true);
    expect(hostHasLocalConnection(makeVisibilityHost("srv_sock", [visibilitySocket]))).toBe(true);
    expect(hostHasTailnetConnection(makeVisibilityHost("srv_tcp", [visibilityDirect]))).toBe(false);
  });

  it("keeps a dual-connection host local-visible while still tailnet-capable", () => {
    const dual = makeVisibilityHost("srv_dual", [visibilityTailnet, visibilityDirect]);
    expect(hostHasLocalConnection(dual)).toBe(true);
    expect(hostHasTailnetConnection(dual)).toBe(true);
  });
});

describe("disambiguateHostLabels", () => {
  function hostWith(serverId: string, label: string, connection: HostConnection): HostProfile {
    return {
      serverId,
      label,
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [connection],
      preferredConnectionId: connection.id,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
  }

  it("appends the connection hint only to hosts whose label collides", () => {
    const hosts = [
      hostWith("srv_a", "workstation.local", {
        id: "direct:localhost:6796",
        type: "directTcp",
        endpoint: "localhost:6796",
      }),
      hostWith("srv_b", "workstation.local", {
        id: "tailnet:node-1:6768",
        type: "tailnet",
        tailnetAddress: "node-1.example.ts.net:6768",
        daemonPublicKeyB64: "k",
      }),
      hostWith("srv_c", "OtherBox", {
        id: "direct:localhost:6767",
        type: "directTcp",
        endpoint: "localhost:6767",
      }),
    ];

    const result = disambiguateHostLabels(hosts);

    expect(result[0]?.label).toBe("workstation.local (localhost:6796)");
    expect(result[1]?.label).toBe("workstation.local (node-1.example.ts.net:6768)");
    // A unique label is left untouched.
    expect(result[2]?.label).toBe("OtherBox");
    // serverIds are never mutated.
    expect(result.map((h) => h.serverId)).toEqual(["srv_a", "srv_b", "srv_c"]);
  });

  it("leaves a list with no collisions unchanged", () => {
    const hosts = [
      hostWith("srv_a", "Alpha", {
        id: "direct:localhost:6796",
        type: "directTcp",
        endpoint: "localhost:6796",
      }),
      hostWith("srv_b", "Beta", {
        id: "direct:localhost:6797",
        type: "directTcp",
        endpoint: "localhost:6797",
      }),
    ];

    expect(disambiguateHostLabels(hosts).map((h) => h.label)).toEqual(["Alpha", "Beta"]);
  });
});

function makeHost(serverId: string): HostProfile {
  return {
    serverId,
    label: serverId,
    appearance: defaultHostAppearance(),
    lifecycle: {},
    connections: [],
    preferredConnectionId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("orderHostsLocalFirst", () => {
  it("moves the local host to the first position", () => {
    const remote = makeHost("srv_remote");
    const local = makeHost("srv_local");
    const anotherRemote = makeHost("srv_another_remote");

    expect(orderHostsLocalFirst([remote, local, anotherRemote], "srv_local")).toEqual([
      local,
      remote,
      anotherRemote,
    ]);
  });

  it("preserves host order when the local host is missing", () => {
    const hosts = [makeHost("srv_remote"), makeHost("srv_another_remote")];

    expect(orderHostsLocalFirst(hosts, "srv_local")).toBe(hosts);
  });

  it("preserves host order when there is no local host", () => {
    const hosts = [makeHost("srv_remote"), makeHost("srv_another_remote")];

    expect(orderHostsLocalFirst(hosts, null)).toBe(hosts);
  });
});

describe("normalizeStoredHostProfile", () => {
  it("loads direct TCP connections stored before TLS and password fields existed", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_old",
      label: "Old Host",
      connections: [
        {
          id: "direct:127.0.0.1:6767",
          type: "directTcp",
          endpoint: "127.0.0.1:6767",
        },
      ],
      preferredConnectionId: "direct:127.0.0.1:6767",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    expect(profile).not.toBeNull();
    expect(profile?.connections[0]).toEqual({
      id: "direct:localhost:6767",
      type: "directTcp",
      endpoint: "localhost:6767",
      useTls: false,
    });
    expect(profile?.connections[0]).not.toHaveProperty("password");
  });

  it("drops unsupported legacy network records from stored hosts", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_legacy_network",
      connections: [
        {
          id: "legacy:old.example.com:80",
          type: "legacy",
          endpoint: "old.example.com:80",
          daemonPublicKeyB64: "pubkey",
        },
      ],
    });

    // JAgentDesk is greenfield: a host whose only connection is an unsupported
    // record has nothing reachable, so the host is dropped entirely.
    expect(profile).toBeNull();
  });

  it("preserves tailnet ids when TLS is absent", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_tailnet",
      connections: [
        {
          id: "tailnet:100.64.0.1:6767",
          type: "tailnet",
          tailnetAddress: "100.64.0.1:6767",
          daemonPublicKeyB64: "pubkey",
        },
      ],
    });

    expect(profile?.connections[0]).toEqual({
      id: "tailnet:100.64.0.1:6767",
      type: "tailnet",
      tailnetAddress: "100.64.0.1:6767",
      daemonPublicKeyB64: "pubkey",
    });
  });

  it("namespaces tailnet ids only when TLS is true", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_tailnet",
      connections: [
        {
          id: "tailnet:tailnet.example.ts.net:443",
          type: "tailnet",
          tailnetAddress: "tailnet.example.ts.net:443",
          useTls: true,
          daemonPublicKeyB64: "pubkey",
        },
      ],
    });

    expect(profile?.connections[0]).toEqual({
      id: "tailnet:wss:tailnet.example.ts.net:443",
      type: "tailnet",
      tailnetAddress: "tailnet.example.ts.net:443",
      useTls: true,
      daemonPublicKeyB64: "pubkey",
    });
  });

  it("gives a host stored before appearance existed the default appearance without an icon key", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_old",
      connections: [
        { id: "socket:/tmp/jagentdesk.sock", type: "directSocket", path: "/tmp/jagentdesk.sock" },
      ],
    });

    expect(profile?.appearance).toEqual({ color: "none", badgeDisplay: null });
    expect(profile && "icon" in profile.appearance).toBe(false);
  });

  it("loads a stored appearance the user chose", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_new",
      appearance: { color: "teal", icon: "laptop", badgeDisplay: "icon" },
      connections: [
        { id: "socket:/tmp/jagentdesk.sock", type: "directSocket", path: "/tmp/jagentdesk.sock" },
      ],
    });

    expect(profile?.appearance).toEqual({ color: "teal", icon: "laptop", badgeDisplay: "icon" });
  });

  it("preserves an unknown stored icon intact without dropping the saved host", () => {
    const profile = normalizeStoredHostProfile({
      serverId: "srv_future_icon",
      appearance: { color: "violet", icon: "future-device", badgeDisplay: "name" },
      connections: [
        { id: "socket:/tmp/jagentdesk.sock", type: "directSocket", path: "/tmp/jagentdesk.sock" },
      ],
    });

    expect(profile?.appearance).toEqual({
      color: "violet",
      icon: "future-device",
      badgeDisplay: "name",
    });
  });
});

describe("upsertHostConnectionInProfiles", () => {
  const connection: HostConnection = {
    id: "socket:/tmp/jagentdesk.sock",
    type: "directSocket",
    path: "/tmp/jagentdesk.sock",
  };

  it.each([false, true])(
    "keeps destinations distinct when a persisted route shares an origin (C already saved: %s)",
    (savedC) => {
      const route: HostConnection = { id: "via:srv_a", type: "routed", originServerId: "srv_a" };
      const directB: HostConnection = {
        id: "direct:b:6767",
        type: "directTcp",
        endpoint: "b:6767",
      };
      const directC: HostConnection = {
        id: "direct:c:6767",
        type: "directTcp",
        endpoint: "c:6767",
      };
      const b: HostProfile = {
        ...makeHost("srv_b"),
        label: "My B",
        connections: [route, directB],
        preferredConnectionId: route.id,
      };
      const c: HostProfile = {
        ...makeHost("srv_c"),
        label: "My C",
        connections: [directC],
        preferredConnectionId: directC.id,
      };
      const profiles = upsertHostConnectionInProfiles({
        profiles: savedC ? [b, c] : [b],
        serverId: "srv_c",
        label: "Fleet C",
        connection: route,
      });
      expect(profiles).toHaveLength(2);
      expect(profiles[0]).toEqual(b);
      expect(profiles[1]).toMatchObject({
        serverId: "srv_c",
        label: savedC ? "My C" : "Fleet C",
        connections: savedC ? [directC, route] : [route],
        preferredConnectionId: savedC ? directC.id : route.id,
      });
      expect(
        upsertHostConnectionInProfiles({
          profiles,
          serverId: "srv_b",
          label: "Fleet B",
          connection: route,
        }),
      ).toBe(profiles);
    },
  );

  it("gives a newly discovered host the default appearance", () => {
    const [profile] = upsertHostConnectionInProfiles({
      profiles: [],
      serverId: "srv_new",
      connection,
    });

    expect(profile.appearance).toEqual({ color: "none", badgeDisplay: null });
    expect("icon" in profile.appearance).toBe(false);
  });

  it("keeps the appearance the user chose when the host reconnects", () => {
    const existing: HostProfile = {
      ...makeHost("srv_known"),
      appearance: { color: "amber", icon: "workstation", badgeDisplay: "hidden" },
      connections: [],
    };

    const [profile] = upsertHostConnectionInProfiles({
      profiles: [existing],
      serverId: "srv_known",
      connection,
    });

    expect(profile.appearance).toEqual({
      color: "amber",
      icon: "workstation",
      badgeDisplay: "hidden",
    });
  });

  it("dedupes an identical tailnet connection when re-pairing", () => {
    const tailnet: HostConnection = {
      id: "tailnet:100.64.0.1:6767",
      type: "tailnet",
      tailnetAddress: "100.64.0.1:6767",
      daemonPublicKeyB64: "pk",
    };
    const existing: HostProfile = {
      ...makeHost("srv_known"),
      connections: [tailnet],
      preferredConnectionId: tailnet.id,
    };

    const [profile] = upsertHostConnectionInProfiles({
      profiles: [existing],
      serverId: "srv_known",
      connection: { ...tailnet },
    });

    expect(profile.connections).toEqual([tailnet]);
  });

  it("treats tailnet connections with different TLS as distinct", () => {
    const plain: HostConnection = {
      id: "tailnet:100.64.0.1:6767",
      type: "tailnet",
      tailnetAddress: "100.64.0.1:6767",
      daemonPublicKeyB64: "pk",
    };
    const tls: HostConnection = {
      ...plain,
      id: "tailnet:wss:100.64.0.1:6767",
      useTls: true,
    };
    const existing: HostProfile = {
      ...makeHost("srv_known"),
      connections: [plain],
      preferredConnectionId: plain.id,
    };

    const [profile] = upsertHostConnectionInProfiles({
      profiles: [existing],
      serverId: "srv_known",
      connection: tls,
    });

    expect(profile.connections).toEqual([plain, tls]);
  });
});

describe("resolveActiveHostServerId", () => {
  it("uses the selected host when one is set", () => {
    expect(
      resolveActiveHostServerId({
        selectedServerId: "srv_selected",
        localServerId: "srv_local",
        hosts: [makeHost("srv_local"), makeHost("srv_selected")],
        orderedHosts: [makeHost("srv_local"), makeHost("srv_selected")],
      }),
    ).toBe("srv_selected");
  });

  it("falls back to the local host when it is connected", () => {
    expect(
      resolveActiveHostServerId({
        selectedServerId: null,
        localServerId: "srv_local",
        hosts: [makeHost("srv_local"), makeHost("srv_remote")],
        orderedHosts: [makeHost("srv_local"), makeHost("srv_remote")],
      }),
    ).toBe("srv_local");
  });

  it("skips a stopped local daemon and uses the first connected host", () => {
    // Regression: a stopped local daemon's serverId persists but isn't in `hosts`.
    // Falling back to it would resolve the section to an unknown id ("host not found").
    expect(
      resolveActiveHostServerId({
        selectedServerId: null,
        localServerId: "srv_local_stopped",
        hosts: [makeHost("srv_remote")],
        orderedHosts: [makeHost("srv_remote")],
      }),
    ).toBe("srv_remote");
  });

  it("returns null when no hosts are connected", () => {
    expect(
      resolveActiveHostServerId({
        selectedServerId: null,
        localServerId: "srv_local_stopped",
        hosts: [],
        orderedHosts: [],
      }),
    ).toBeNull();
  });

  it("ignores a selected host that is not connected", () => {
    // A stale selection (e.g. the host was removed) must not be used unless it is
    // currently connected, or the section resolves to an unknown id ("host not found").
    expect(
      resolveActiveHostServerId({
        selectedServerId: "srv_stale_selection",
        localServerId: null,
        hosts: [makeHost("srv_remote")],
        orderedHosts: [makeHost("srv_remote")],
      }),
    ).toBe("srv_remote");
  });

  it("falls through a disconnected selection to the connected local host", () => {
    expect(
      resolveActiveHostServerId({
        selectedServerId: "srv_stale_selection",
        localServerId: "srv_local",
        hosts: [makeHost("srv_local"), makeHost("srv_remote")],
        orderedHosts: [makeHost("srv_local"), makeHost("srv_remote")],
      }),
    ).toBe("srv_local");
  });
});

describe("relay connection offers", () => {
  it("stores a relay-only host and restores its TLS and last successful route", async () => {
    const { connectionsFromOffer } = await import("./host-connection");
    const [connection] = connectionsFromOffer({
      v: 3,
      serverId: "srv_relay",
      daemonPublicKeyB64: "public-key",
      relay: { endpoint: "desk-relay.jagents.workers.dev" },
    });
    expect(connection).toEqual({
      id: "relay:wss:desk-relay.jagents.workers.dev:443",
      type: "relay",
      endpoint: "desk-relay.jagents.workers.dev:443",
      useTls: true,
      daemonPublicKeyB64: "public-key",
    });
    const [profile] = upsertHostConnectionInProfiles({
      profiles: [],
      serverId: "srv_relay",
      connection,
    });
    expect(profile.preferredConnectionId).toBeNull();
    const restored = normalizeStoredHostProfile(
      JSON.parse(JSON.stringify({ ...profile, lastConnectionId: connection.id })),
    );
    expect(restored?.connections).toEqual([connection]);
    expect(restored?.lastConnectionId).toBe(connection.id);
    expect(hostHasLocalConnection(restored!)).toBe(true);
  });

  it("creates both routes from one pairing offer without persisting the pairing code", async () => {
    const { connectionsFromOffer } = await import("./host-connection");
    const connections = connectionsFromOffer({
      v: 3,
      serverId: "srv_both",
      daemonPublicKeyB64: "public-key",
      tailnetAddress: "100.64.0.4:8765",
      relay: { endpoint: "127.0.0.1:8123", useTls: false },
    });
    expect(connections.map((connection) => connection.type)).toEqual(["tailnet", "relay"]);
    expect(connections[1]).toMatchObject({ endpoint: "127.0.0.1:8123", useTls: false });
    expect(connections.every((connection) => !("pairingCode" in connection))).toBe(true);
  });

  it("rejects persisted relay routes without a daemon key", () => {
    expect(
      normalizeStoredHostProfile({
        serverId: "srv_bad",
        connections: [{ type: "relay", endpoint: "127.0.0.1:8123" }],
      }),
    ).toBeNull();
  });
});

describe("saved host recovery", () => {
  const direct = { id: "direct:lan:6767", type: "directTcp", endpoint: "lan:6767", useTls: false };
  const future = { id: "future:1", type: "futureKind", address: "future.local" };
  it("keeps readable hosts and writes unreadable hosts and connections back", () => {
    const unreadable = { serverId: "future", connections: [future] };
    const stored = [{ serverId: "readable", connections: [direct, future] }, unreadable, "broken"];
    const registry = readHostRegistry(stored);
    expect(registry.hosts.map((host) => host.serverId)).toEqual(["readable"]);
    expect(registry.hosts[0]?.connections).toEqual([direct]);
    expect(writeHostRegistry(registry.hosts, registry.unreadable)).toEqual([
      { ...registry.hosts[0], connections: [direct, future] },
      unreadable,
      "broken",
    ]);
    expect(
      writeHostRegistry(registry.hosts, forgetUnreadableHost(registry.unreadable, "future")),
    ).toEqual([{ ...registry.hosts[0], connections: [direct, future] }, "broken"]);
  });
  it("keeps tailnet and relay transports readable", () => {
    const registry = readHostRegistry([
      {
        serverId: "tailnet",
        connections: [
          { type: "tailnet", tailnetAddress: "100.64.0.1:6767", daemonPublicKeyB64: "key" },
        ],
      },
      {
        serverId: "relay",
        connections: [
          { type: "relay", endpoint: "relay.local:443", useTls: true, daemonPublicKeyB64: "key" },
        ],
      },
    ]);
    expect(registry.hosts.map((host) => host.connections[0]?.type)).toEqual(["tailnet", "relay"]);
    expect(registry.unreadable.hosts).toEqual([]);
  });
});

// Paseo #11452: one daemon identity per host.
describe("daemon identity", () => {
  const direct: HostConnection = {
    id: "direct:lan:6767",
    type: "directTcp",
    endpoint: "lan:6767",
    password: "lan-secret",
  };
  const savedRelay: HostConnection = {
    id: "relay:wss:relay.jagentdesk.local:443",
    type: "relay",
    endpoint: "relay.jagentdesk.local:443",
    useTls: true,
    daemonPublicKeyB64: "pk_saved",
  };
  const savedTailnet: HostConnection = {
    id: "tailnet:100.64.0.2:6768",
    type: "tailnet",
    tailnetAddress: "100.64.0.2:6768",
    daemonPublicKeyB64: "pk_saved",
  };
  const saved: HostProfile = {
    ...makeHost("srv"),
    label: "MacBook Pro",
    connections: [direct, savedRelay, savedTailnet],
    preferredConnectionId: savedRelay.id,
  };

  it("replaces the key on the same relay and drops the old key's other routes", () => {
    const rotated: HostConnection = { ...savedRelay, daemonPublicKeyB64: "pk_new" };
    const [profile] = upsertHostConnectionInProfiles({
      profiles: [saved],
      serverId: "srv",
      connection: rotated,
    });
    expect(profile.connections).toEqual([direct, rotated]);
    expect(profile.label).toBe("MacBook Pro");
  });

  it("drops routes to the old key when the new key arrives through another relay", () => {
    const elsewhere: HostConnection = {
      id: "relay:wss:other.jagentdesk.local:443",
      type: "relay",
      endpoint: "other.jagentdesk.local:443",
      useTls: true,
      daemonPublicKeyB64: "pk_new",
    };
    const [profile] = upsertHostConnectionInProfiles({
      profiles: [saved],
      serverId: "srv",
      connection: elsewhere,
    });
    expect(profile.connections).toEqual([direct, elsewhere]);
    expect(profile.preferredConnectionId).toBeNull();
  });

  it("keeps every route when the same key arrives through another relay", () => {
    const elsewhere: HostConnection = {
      ...savedRelay,
      id: "relay:wss:other.jagentdesk.local:443",
      endpoint: "other.jagentdesk.local:443",
    };
    const [profile] = upsertHostConnectionInProfiles({
      profiles: [saved],
      serverId: "srv",
      connection: elsewhere,
    });
    expect(profile.connections).toEqual([direct, savedRelay, savedTailnet, elsewhere]);
    expect(profile.preferredConnectionId).toBe(savedRelay.id);
  });
});
