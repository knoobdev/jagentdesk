import { z } from "zod";
import { buildRelayWebSocketUrl } from "./daemon-endpoints.js";

export const HostPairingLinkSchema = z.object({
  v: z.literal(1),
  serverId: z.string().min(1),
  host: z.string(),
  ip: z.string(),
  port: z.number().int().min(1).max(65535),
  pk: z.string().min(1),
  daemonPublicKeyB64: z.string().optional(),
  relay: z.object({ endpoint: z.string().min(1), useTls: z.boolean().optional() }).optional(),
});
export type HostPairingLink = z.infer<typeof HostPairingLinkSchema>;
export interface HostTarget {
  kind: "socket";
  url: string;
  via: "local" | "tailnet" | "relay";
  pairing: HostPairingLink;
  description: string;
}

/** Saved daemon connections use paired device authentication on the three client paths. */
export function parseHostTarget(input: string): HostTarget {
  try {
    const uri = new URL(input);
    if (uri.protocol !== "jagentdesk:" || uri.hostname !== "pair") throw new Error();
    const bytes = Uint8Array.from(
      atob(uri.hash.slice(1).replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
    const pairing = HostPairingLinkSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    const endpoint = pairing.ip || pairing.host;
    if (!endpoint && pairing.relay && pairing.daemonPublicKeyB64) {
      return {
        kind: "socket",
        via: "relay",
        pairing,
        url: buildRelayWebSocketUrl({
          endpoint: pairing.relay.endpoint,
          useTls: pairing.relay.useTls ?? true,
          serverId: pairing.serverId,
          role: "client",
        }),
        description: `relay://${pairing.relay.endpoint}/${encodeURIComponent(pairing.serverId)}`,
      };
    }
    if (!endpoint || /[\s/@?#]/.test(endpoint)) throw new Error();
    const local = endpoint === "127.0.0.1" || endpoint === "::1" || endpoint === "localhost";
    if (!local && !isTailnetEndpoint(endpoint)) throw new Error();
    const host = endpoint.includes(":") ? `[${endpoint}]` : endpoint;
    return {
      kind: "socket",
      pairing,
      via: local ? "local" : "tailnet",
      url: `ws://${host}:${pairing.port}/ws${local ? "?paired=1" : ""}`,
      description: `${local ? "local" : "tailnet"}://${host}:${pairing.port}`,
    };
  } catch {
    throw Object.assign(
      new Error(
        "Invalid host pairing link. Use a jagentdesk://pair link from the destination's Pair a device action.",
      ),
      { code: "invalid_connection" },
    );
  }
}

function isTailnetEndpoint(endpoint: string): boolean {
  const octets = endpoint.split(".").map(Number);
  const tailnetIp =
    octets.length === 4 &&
    octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    octets[0] === 100 &&
    octets[1]! >= 64 &&
    octets[1]! <= 127;
  return tailnetIp || /^fd7a:115c:a1e0:/i.test(endpoint) || endpoint.endsWith(".ts.net");
}

// Paseo #11577: one transport contract for the desktop browser proxy, shared by the app (which
// builds it from a host's connection) and Electron main (which dials it), so a new transport is
// one union member here instead of parallel unions and parsers in both packages.

/** A daemon a Node client dials directly. */
export type HostDaemonTransportSpec =
  | { type: "directTcp"; endpoint: string; useTls?: boolean }
  | {
      type: "relay";
      serverId: string;
      relayEndpoint: string;
      useTls?: boolean;
      daemonPublicKeyB64: string;
      minimumSecurityMode?: "protected";
    };

/**
 * The daemon a routed host is reached through, with the origin's own credentials. Only origins a
 * Node client can authenticate to without a paired device key qualify.
 */
export type HostOriginTransportSpec =
  | { type: "directTcp"; endpoint: string; useTls?: boolean; password?: string }
  | { type: "directSocket"; path: string }
  | { type: "directPipe"; path: string };

/** How a Node client reaches a host: directly, or routed through an origin daemon. */
export type HostTransportSpec =
  | HostDaemonTransportSpec
  | { type: "routed"; serverId: string; originServerId: string; origin: HostOriginTransportSpec };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOriginTransportSpec(raw: unknown): HostOriginTransportSpec | null {
  if (!isRecord(raw)) return null;
  if (raw.type === "directSocket" || raw.type === "directPipe") {
    const path = nonEmpty(raw.path);
    return path ? { type: raw.type, path } : null;
  }
  if (raw.type === "directTcp") {
    const endpoint = nonEmpty(raw.endpoint);
    if (!endpoint) return null;
    return {
      type: "directTcp",
      endpoint,
      ...(typeof raw.useTls === "boolean" ? { useTls: raw.useTls } : {}),
      ...(typeof raw.password === "string" && raw.password ? { password: raw.password } : {}),
    };
  }
  return null;
}

/** Reads a spec that crossed a process boundary (Electron IPC). Null when it is not one. */
export function parseHostTransportSpec(raw: unknown): HostTransportSpec | null {
  if (!isRecord(raw)) return null;
  if (raw.type === "directTcp") {
    const endpoint = nonEmpty(raw.endpoint);
    if (!endpoint) return null;
    return {
      type: "directTcp",
      endpoint,
      ...(typeof raw.useTls === "boolean" ? { useTls: raw.useTls } : {}),
    };
  }
  if (raw.type === "relay") {
    const serverId = nonEmpty(raw.serverId);
    const relayEndpoint = nonEmpty(raw.relayEndpoint);
    const daemonPublicKeyB64 = nonEmpty(raw.daemonPublicKeyB64);
    if (!serverId || !relayEndpoint || !daemonPublicKeyB64) return null;
    return {
      type: "relay",
      serverId,
      relayEndpoint,
      ...(typeof raw.useTls === "boolean" ? { useTls: raw.useTls } : {}),
      daemonPublicKeyB64,
      ...(raw.minimumSecurityMode === "protected" ? { minimumSecurityMode: "protected" } : {}),
    };
  }
  if (raw.type === "routed") {
    const serverId = nonEmpty(raw.serverId);
    const originServerId = nonEmpty(raw.originServerId);
    const origin = parseOriginTransportSpec(raw.origin);
    if (!serverId || !originServerId || !origin) return null;
    return { type: "routed", serverId, originServerId, origin };
  }
  return null;
}

function originSpecsEqual(left: HostOriginTransportSpec, right: HostOriginTransportSpec): boolean {
  if (left.type === "directTcp" && right.type === "directTcp") {
    return (
      left.endpoint === right.endpoint &&
      (left.useTls ?? false) === (right.useTls ?? false) &&
      left.password === right.password
    );
  }
  if (left.type === "directSocket" && right.type === "directSocket")
    return left.path === right.path;
  if (left.type === "directPipe" && right.type === "directPipe") return left.path === right.path;
  return false;
}

/** Whether two specs dial the same daemon the same way (a change reconnects the tunnel). */
export function hostTransportSpecsEqual(
  left: HostTransportSpec,
  right: HostTransportSpec,
): boolean {
  if (left.type === "directTcp" && right.type === "directTcp") {
    return left.endpoint === right.endpoint && (left.useTls ?? false) === (right.useTls ?? false);
  }
  if (left.type === "relay" && right.type === "relay") {
    return (
      left.serverId === right.serverId &&
      left.relayEndpoint === right.relayEndpoint &&
      (left.useTls ?? false) === (right.useTls ?? false) &&
      left.daemonPublicKeyB64 === right.daemonPublicKeyB64 &&
      left.minimumSecurityMode === right.minimumSecurityMode
    );
  }
  if (left.type === "routed" && right.type === "routed") {
    return (
      left.serverId === right.serverId &&
      left.originServerId === right.originServerId &&
      originSpecsEqual(left.origin, right.origin)
    );
  }
  return false;
}
