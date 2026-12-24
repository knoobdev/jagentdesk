import type { HostDirectory } from "@jagentdesk/protocol/hosts";
import {
  upsertHostConnectionInProfiles,
  type HostConnection,
  type HostProfile,
} from "@/types/host-connection";

export function routedConnectionId(originServerId: string): string {
  return `via:${originServerId}`;
}

function isRouteThrough(connection: HostConnection, originServerId: string): boolean {
  return connection.type === "routed" && connection.originServerId === originServerId;
}

/**
 * The app's host list after `originServerId` delivered its saved-host directory (spec 39 §6
 * "Danh sách của A là nguồn thật", A39.14). The directory is authoritative for the routes through
 * that origin only: an enabled destination gets (or keeps) its `via:<origin>` connection, and a
 * destination that is gone or disabled loses it. A profile left without any connection leaves the
 * list. Direct connections and routes through other origins are never touched.
 *
 * Call it only with a directory the origin actually sent (the list snapshot or `hosts.changed`):
 * an offline origin or a failed request has no directory, so nothing is removed.
 */
export function applyRoutedHostDirectory(input: {
  profiles: HostProfile[];
  originServerId: string;
  directory: HostDirectory;
  now?: string;
}): HostProfile[] {
  const { originServerId, directory } = input;
  const now = input.now ?? new Date().toISOString();
  const routeId = routedConnectionId(originServerId);
  const offered = new Map<string, string | undefined>();
  for (const target of directory.hosts) {
    if (!target.enabled || !target.serverId || target.serverId === originServerId) continue;
    offered.set(target.serverId, target.label ?? offered.get(target.serverId) ?? undefined);
  }

  let profiles = input.profiles;
  const withdrawn = profiles.some(
    (profile) =>
      !offered.has(profile.serverId) &&
      profile.connections.some((connection) => isRouteThrough(connection, originServerId)),
  );
  if (withdrawn) {
    profiles = profiles.flatMap((profile) => {
      if (offered.has(profile.serverId)) return [profile];
      const remaining = profile.connections.filter(
        (connection) => !isRouteThrough(connection, originServerId),
      );
      if (remaining.length === profile.connections.length) return [profile];
      if (remaining.length === 0) return [];
      const keeps = (id: string | null | undefined) =>
        id ? remaining.some((connection) => connection.id === id) : false;
      return [
        {
          ...profile,
          connections: remaining,
          preferredConnectionId: keeps(profile.preferredConnectionId)
            ? profile.preferredConnectionId
            : (remaining[0]?.id ?? null),
          ...(profile.lastConnectionId !== undefined
            ? {
                lastConnectionId: keeps(profile.lastConnectionId) ? profile.lastConnectionId : null,
              }
            : {}),
          updatedAt: now,
        },
      ];
    });
  }

  for (const [serverId, label] of offered) {
    profiles = upsertHostConnectionInProfiles({
      profiles,
      serverId,
      label,
      connection: { id: routeId, type: "routed", originServerId },
      now,
    });
  }
  return profiles;
}
