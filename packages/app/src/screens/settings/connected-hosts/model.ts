import type { HostDirectory, HostSummary } from "@jagentdesk/protocol/hosts";
import type { HostProfile } from "@/types/host-connection";
import type { HostLinkResult } from "./link-host";
import { isAccessDenied, rpcErrorCode, rpcErrorMessage } from "./rpc-error";

export type HostStatusChipVariant = "success" | "error" | "muted";

/** Spec 15.22.1: three `StatusBadge` variants for seven statuses. */
export const HOST_STATUS_CHIPS: Record<
  HostSummary["status"],
  { labelKey: string; variant: HostStatusChipVariant }
> = {
  connected: { labelKey: "connectedHosts.status.connected", variant: "success" },
  online: { labelKey: "connectedHosts.status.connected", variant: "success" },
  connecting: { labelKey: "connectedHosts.status.connecting", variant: "muted" },
  offline: { labelKey: "connectedHosts.status.offline", variant: "muted" },
  outdated: { labelKey: "connectedHosts.status.outdated", variant: "muted" },
  disabled: { labelKey: "connectedHosts.status.disabled", variant: "muted" },
  error: { labelKey: "connectedHosts.status.error", variant: "error" },
};

export function hostRowTitle(host: HostSummary): string {
  const label = host.label?.trim();
  return label ? label : (host.serverId ?? host.registrationId);
}

/** The hint line: `serverId` when known and `targetDescription`, joined with a middle dot. */
export function hostRowDetail(host: HostSummary): string {
  return [host.serverId, host.targetDescription]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" · ");
}

/**
 * Hosts this app reaches directly that A could link (spec 15.22.3): not A itself, not already
 * registered on A, and with at least one connection that is not routed through another daemon.
 */
export function linkableHosts(input: {
  profiles: readonly HostProfile[];
  managerServerId: string;
  directory: HostDirectory;
}): HostProfile[] {
  const registered = new Set(
    input.directory.hosts.flatMap((host) => (host.serverId ? [host.serverId] : [])),
  );
  return input.profiles.filter(
    (profile) =>
      profile.serverId !== input.managerServerId &&
      profile.serverId !== input.directory.self.serverId &&
      !registered.has(profile.serverId) &&
      profile.connections.some((connection) => connection.type !== "routed"),
  );
}

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The row error under a host in "Hosts in this app" (spec 15.22.3); `null` for no error. */
export function describeLinkResult(
  result: HostLinkResult,
  names: { hostA: string; hostB: string },
  t: Translate,
): string | null {
  switch (result.kind) {
    case "linked":
    case "cancelled":
      return null;
    case "mismatch":
      return t("connectedHosts.link.errors.mismatch");
    case "expired":
      return t("connectedHosts.errors.pairingExpired");
    case "unreachable":
      return t("connectedHosts.link.errors.unreachable", names);
    case "forbidden":
      return t("connectedHosts.link.errors.forbidden", { hostB: names.hostB });
    case "failed":
      return result.message;
  }
}

export type AddHostFailure =
  /** Back to the form: the transaction is gone. */
  | { kind: "expired" }
  /** Stay on the form and keep what was typed. */
  | { kind: "form"; message: string }
  | { kind: "forbidden" };

/** Spec 15.22.2 error table for `hosts.pair.begin` / `hosts.pair.confirm`. */
export function describeAddHostError(error: unknown, t: Translate): AddHostFailure {
  if (isAccessDenied(error)) return { kind: "forbidden" };
  switch (rpcErrorCode(error)) {
    case "pairing_expired":
      return { kind: "expired" };
    case "resource_limit":
      return { kind: "form", message: t("connectedHosts.errors.resourceLimit") };
    case "invalid_connection":
      return { kind: "form", message: t("connectedHosts.errors.invalidConnection") };
    default:
      return { kind: "form", message: rpcErrorMessage(error) };
  }
}
