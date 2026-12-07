import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { TailscaleHostState, TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";

/** One `TSNET_STATE <json>` line of the bridge (`go/tsnet-bridge/main.go` stateReport). */
export interface BridgeStateReport {
  backendState: string;
  nodeName?: string;
  stableId?: string;
  dnsName?: string;
  tailscaleIps?: string[];
  tailnetName?: string;
  magicDnsEnabled?: boolean;
  loginName?: string;
  version?: string;
}

export function parseBridgeStateLine(line: string): BridgeStateReport | null {
  if (!line.startsWith("TSNET_STATE ")) return null;
  try {
    const value: unknown = JSON.parse(line.slice("TSNET_STATE ".length));
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.backendState !== "string") return null;
    const text = (key: string) => (typeof record[key] === "string" ? record[key] : undefined);
    const ips = Array.isArray(record.tailscaleIps)
      ? record.tailscaleIps.filter((ip): ip is string => typeof ip === "string")
      : undefined;
    return {
      backendState: record.backendState,
      nodeName: text("nodeName"),
      stableId: text("stableId"),
      dnsName: text("dnsName"),
      tailscaleIps: ips,
      tailnetName: text("tailnetName"),
      magicDnsEnabled:
        typeof record.magicDnsEnabled === "boolean" ? record.magicDnsEnabled : undefined,
      loginName: text("loginName"),
      version: text("version"),
    };
  } catch {
    return null;
  }
}

/**
 * `ipn.State` → wire state (spec 07.8.4). `NoState` while the bridge runs is the moment
 * before tsnet decides; it reads as `starting`, not `signed_out`.
 */
export function mapBackendState(backendState: string): TailscaleHostState {
  switch (backendState) {
    case "NeedsLogin":
      return "needs_login";
    case "Running":
      return "running";
    case "NeedsMachineAuth":
      return "needs_machine_auth";
    case "Stopped":
    case "InUseOtherUser":
      return "stopped";
    default:
      return "starting";
  }
}

/** What a signed-in node's stored login profile says, read without starting tsnet. */
export interface StoredTsnetLogin {
  account: string | null;
  tailnetName: string | null;
  nodeStableId: string | null;
  nodeName: string | null;
}

function decodeStateValue(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Reads `<stateDir>/tailscaled.state`, tsnet's FileStore: a JSON map of state keys to base64
 * values. tsnet writes `_profiles` only once control has given the node an id and a login
 * (`ipnlocal/profiles.go` setProfilePrefs), so a non-empty `_profiles` means signed in; a node
 * that only started a browser sign-in has a machine key and no profile.
 */
export function readStoredTsnetLogin(stateDir: string): StoredTsnetLogin | null {
  if (!stateDir) return null;
  const file = path.join(stateDir, "tailscaled.state");
  if (!existsSync(file)) return null;
  let store: Record<string, unknown> | null;
  try {
    store = asRecord(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
  if (!store) return null;
  const profiles = asRecord(decodeStateValue(store._profiles));
  if (!profiles) return null;
  const currentId = (() => {
    const raw = store["_current-profile"];
    if (typeof raw !== "string") return null;
    try {
      return Buffer.from(raw, "base64").toString("utf8");
    } catch {
      return null;
    }
  })();
  const profile =
    asRecord(currentId ? profiles[currentId] : null) ?? asRecord(Object.values(profiles)[0]);
  if (!profile) return null;
  const userProfile = asRecord(profile.UserProfile);
  const networkProfile = asRecord(profile.NetworkProfile);
  const prefsKey = nonEmptyString(profile.Key);
  const prefs = asRecord(prefsKey ? decodeStateValue(store[prefsKey]) : null);
  return {
    account: nonEmptyString(userProfile?.LoginName),
    tailnetName: nonEmptyString(networkProfile?.DomainName),
    nodeStableId: nonEmptyString(profile.NodeID),
    nodeName: nonEmptyString(prefs?.Hostname),
  };
}

export interface DeriveTailscaleStatusInput {
  /** The bridge process is alive. */
  bridgeRunning: boolean;
  /** Its last `TSNET_STATE`, if any. */
  report: BridgeStateReport | null;
  /** The bridge has reported `Starting` past the 30 s limit (17.3.2). */
  startTimedOut: boolean;
  /** Signed-in profile on disk, read when no bridge runs. */
  storedLogin: StoredTsnetLogin | null;
  /** The node went from `running` to `needs_login` (15.12.5). */
  nodeRemoved: boolean;
  port: number | null;
  nowMs: number;
}

/** No bridge: signed out, or signed in on disk and turned off for this host. */
function deriveWithoutBridge(input: DeriveTailscaleStatusInput): TailscaleHostStatus {
  if (!input.storedLogin) {
    return { state: "signed_out", checkedAt_ms: input.nowMs };
  }
  return {
    state: "stopped",
    nodeName: input.storedLogin.nodeName,
    nodeStableId: input.storedLogin.nodeStableId,
    tailnetName: input.storedLogin.tailnetName,
    account: input.storedLogin.account,
    checkedAt_ms: input.nowMs,
  };
}

function reportedNodeValues(report: BridgeStateReport, port: number | null) {
  const magicDnsEnabled = report.magicDnsEnabled ?? null;
  return {
    nodeName: report.nodeName ?? null,
    nodeStableId: report.stableId ?? null,
    magicDnsName: magicDnsEnabled === false ? null : (report.dnsName ?? null),
    magicDnsEnabled,
    tailnetName: report.tailnetName ?? null,
    tailnetIps: report.tailscaleIps ?? [],
    port,
    account: report.loginName ?? null,
    tsnetVersion: report.version ?? null,
  };
}

/** `server_info.tailscale` for the daemon's current facts. */
export function deriveTailscaleStatus(input: DeriveTailscaleStatusInput): TailscaleHostStatus {
  if (!input.bridgeRunning) return deriveWithoutBridge(input);
  const report = input.report;
  const mapped = report ? mapBackendState(report.backendState) : "starting";
  const state: TailscaleHostState =
    mapped === "starting" && input.startTimedOut ? "stopped" : mapped;
  // Rows stay empty until the node has an identity; hide them rather than show blanks.
  if (!report || state === "needs_login" || state === "starting") {
    return {
      state,
      ...(state === "needs_login" && input.nodeRemoved ? { nodeRemoved: true } : {}),
      ...(report?.version ? { tsnetVersion: report.version } : {}),
      checkedAt_ms: input.nowMs,
    };
  }
  return { state, ...reportedNodeValues(report, input.port), checkedAt_ms: input.nowMs };
}
