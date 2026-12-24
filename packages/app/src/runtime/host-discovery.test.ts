import { describe, expect, it } from "vitest";
import type { HostDirectory, HostSummary } from "@jagentdesk/protocol/hosts";
import { defaultHostAppearance } from "@/hosts/appearance";
import type { HostConnection, HostProfile } from "@/types/host-connection";
import { applyRoutedHostDirectory } from "./host-discovery";

const NOW = "2026-12-24T00:00:00.000Z";
const via = (origin: string): HostConnection => ({
  id: `via:${origin}`,
  type: "routed",
  originServerId: origin,
});
const direct: HostConnection = {
  id: "direct:b.lan:6767",
  type: "directTcp",
  endpoint: "b.lan:6767",
};

function profile(serverId: string, connections: HostConnection[], label = serverId): HostProfile {
  return {
    serverId,
    label,
    appearance: defaultHostAppearance(),
    lifecycle: {},
    connections,
    preferredConnectionId: connections[0]?.id ?? null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function summary(serverId: string | null, input: Partial<HostSummary> = {}): HostSummary {
  return {
    registrationId: `hst_${serverId ?? "pending"}`,
    serverId,
    label: input.label ?? `${serverId} label`,
    source: { id: "local", key: serverId ?? "pending" },
    metadata: {},
    enabled: input.enabled ?? true,
    status: input.status ?? "connected",
    targetDescription: "loopback",
    lastOnlineAt: null,
    nextRetryAt: null,
    error: null,
    ...input,
  };
}

function directory(origin: string, hosts: HostSummary[]): HostDirectory {
  return { self: { serverId: origin, label: origin }, hosts };
}

const apply = (profiles: HostProfile[], origin: string, hosts: HostSummary[]) =>
  applyRoutedHostDirectory({
    profiles,
    originServerId: origin,
    directory: directory(origin, hosts),
    now: NOW,
  });

const routesOf = (profiles: HostProfile[], serverId: string) =>
  profiles.find((entry) => entry.serverId === serverId)?.connections.map((c) => c.id) ?? null;

describe("applyRoutedHostDirectory", () => {
  const origin = profile("srv_a", [
    { id: "direct:a.lan:6767", type: "directTcp", endpoint: "a.lan:6767" },
  ]);

  it("adds a routed host for every enabled destination, labelled by the registration", () => {
    const next = apply([origin], "srv_a", [summary("srv_b", { label: "build" })]);
    const routed = next.find((entry) => entry.serverId === "srv_b");
    expect(routed?.connections).toEqual([via("srv_a")]);
    expect(routed?.label).toBe("build");
    expect(routed?.preferredConnectionId).toBe("via:srv_a");
  });

  it("skips disabled destinations, destinations without a pinned server id, and the origin itself", () => {
    const next = apply([origin], "srv_a", [
      summary("srv_b", { enabled: false, status: "disabled" }),
      summary(null),
      summary("srv_a"),
    ]);
    expect(next).toEqual([origin]);
  });

  it("returns the same list when nothing changes", () => {
    const routed = apply([origin], "srv_a", [summary("srv_b")]);
    expect(apply(routed, "srv_a", [summary("srv_b")])).toBe(routed);
  });

  it("disabling a destination drops its route and, with no other route, the host", () => {
    const routed = apply([origin], "srv_a", [summary("srv_b")]);
    const next = apply(routed, "srv_a", [summary("srv_b", { enabled: false, status: "disabled" })]);
    expect(next.map((entry) => entry.serverId)).toEqual(["srv_a"]);
  });

  it("removing a destination drops its route and, with no other route, the host", () => {
    const routed = apply([origin], "srv_a", [summary("srv_b"), summary("srv_c")]);
    const next = apply(routed, "srv_a", [summary("srv_c")]);
    expect(next.map((entry) => entry.serverId)).toEqual(["srv_a", "srv_c"]);
  });

  it("re-enabling a destination brings the host back", () => {
    const routed = apply([origin], "srv_a", [summary("srv_b")]);
    const disabled = apply(routed, "srv_a", [summary("srv_b", { enabled: false })]);
    const next = apply(disabled, "srv_a", [summary("srv_b")]);
    expect(routesOf(next, "srv_b")).toEqual(["via:srv_a"]);
  });

  it("keeps a direct connection the app has to the destination", () => {
    const both = {
      ...profile("srv_b", [direct, via("srv_a")]),
      preferredConnectionId: "via:srv_a",
    };
    const next = apply([origin, both], "srv_a", [summary("srv_b", { enabled: false })]);
    const kept = next.find((entry) => entry.serverId === "srv_b");
    expect(kept?.connections).toEqual([direct]);
    expect(kept?.preferredConnectionId).toBe(direct.id);
    expect(kept?.updatedAt).toBe(NOW);
  });

  it("never touches a host the origin does not route, even when the origin omits it", () => {
    const own = profile("srv_d", [direct]);
    expect(apply([origin, own], "srv_a", [])).toEqual([origin, own]);
  });

  it("keeps routes through another origin", () => {
    const twice = profile("srv_b", [via("srv_a"), via("srv_c")]);
    const next = apply([origin, twice], "srv_a", []);
    expect(routesOf(next, "srv_b")).toEqual(["via:srv_c"]);
    // The other origin still lists it, so its route stays.
    expect(routesOf(apply(next, "srv_c", [summary("srv_b")]), "srv_b")).toEqual(["via:srv_c"]);
  });

  it("one origin's directory does not withdraw what another origin offers", () => {
    const routedByC = apply([origin], "srv_c", [summary("srv_b")]);
    const next = apply(routedByC, "srv_a", []);
    expect(next).toBe(routedByC);
  });

  it("an enabled duplicate keeps the route when another entry for the same server is disabled", () => {
    const routed = apply([origin], "srv_a", [summary("srv_b")]);
    const next = apply(routed, "srv_a", [
      summary("srv_b", { registrationId: "hst_old", enabled: false }),
      summary("srv_b", { registrationId: "hst_new" }),
    ]);
    expect(next).toBe(routed);
  });
});
