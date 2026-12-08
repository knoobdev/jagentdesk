import { z } from "zod";

// Spec 07.8.6 / 15.12: the host's embedded Tailscale (tsnet) node, reported in
// `server_info.tailscale` and by the `host.tsnet.*` RPCs.

/** The six wire states of spec 07.8.4. A newer daemon may add one; clients keep parsing it. */
export const TAILSCALE_HOST_STATES = [
  "signed_out",
  "needs_login",
  "starting",
  "running",
  "needs_machine_auth",
  "stopped",
] as const;
export type TailscaleHostState = (typeof TAILSCALE_HOST_STATES)[number];

export function isTailscaleHostState(value: unknown): value is TailscaleHostState {
  return (TAILSCALE_HOST_STATES as readonly unknown[]).includes(value);
}

// Every field but `state` is optional so a daemon that cannot read a value leaves it out, and
// `state` is a plain string so a state a newer daemon adds does not fail `server_info` parsing.
// `authUrl` is never sent: the desktop reads its sign-in URL through its own IPC (deviation from
// 07.8.6, which sends it on the local channel).
export const TailscaleHostStatusSchema = z.object({
  state: z.string(),
  nodeName: z.string().nullable().optional(),
  nodeStableId: z.string().nullable().optional(),
  magicDnsName: z.string().nullable().optional(),
  magicDnsEnabled: z.boolean().nullable().optional(),
  tailnetName: z.string().nullable().optional(),
  tailnetIps: z.array(z.string()).optional(),
  port: z.number().int().nullable().optional(),
  account: z.string().nullable().optional(),
  tsnetVersion: z.string().nullable().optional(),
  // Spec 15.12.5: the node left `running` for `needs_login` (removed in the admin console).
  nodeRemoved: z.boolean().optional(),
  // Spec 15.12 (2026-12-07): the host page's "Enable Tailscale" switch. True while the node runs
  // (any state but signed_out/stopped); false once it is switched off, which survives restarts.
  // COMPAT(tailscaleSwitch): added in v0.12.14; absent from older daemons.
  enabled: z.boolean().optional(),
  warnings: z.array(z.string()).optional(),
  checkedAt_ms: z.number().optional(),
});
export type TailscaleHostStatus = z.infer<typeof TailscaleHostStatusSchema>;

export const HostTsnetGetStatusRequestSchema = z.object({
  type: z.literal("host.tsnet.get_status.request"),
  requestId: z.string(),
});

export const HostTsnetGetStatusResponseSchema = z.object({
  type: z.literal("host.tsnet.get_status.response"),
  payload: z.object({ requestId: z.string(), tailscale: TailscaleHostStatusSchema }),
});

/** Local channel only (07.8.7). Starts the node; a signed-in, stopped node goes straight up. */
export const HostTsnetLoginRequestSchema = z.object({
  type: z.literal("host.tsnet.login.request"),
  requestId: z.string(),
});

export const HostTsnetLoginResponseSchema = z.object({
  type: z.literal("host.tsnet.login.response"),
  payload: z.object({ requestId: z.string(), tailscale: TailscaleHostStatusSchema }),
});

/** Local channel only (07.8.7). Runs the four sign-out steps of 15.12.3. */
export const HostTsnetLogoutRequestSchema = z.object({
  type: z.literal("host.tsnet.logout.request"),
  requestId: z.string(),
});

export const HostTsnetLogoutResponseSchema = z.object({
  type: z.literal("host.tsnet.logout.response"),
  payload: z.object({ requestId: z.string(), tailscale: TailscaleHostStatusSchema }),
});

/**
 * Local channel only (spec 15.12, "Enable Tailscale"). `false` stops the node and keeps its login;
 * the daemon stays off across restarts until `true`, which starts the node like Settings "Start".
 */
export const HostTsnetSetEnabledRequestSchema = z.object({
  type: z.literal("host.tsnet.set_enabled.request"),
  requestId: z.string(),
  enabled: z.boolean(),
});

export const HostTsnetSetEnabledResponseSchema = z.object({
  type: z.literal("host.tsnet.set_enabled.response"),
  payload: z.object({ requestId: z.string(), tailscale: TailscaleHostStatusSchema }),
});

export const HostTsnetRequestSchemas = [
  HostTsnetGetStatusRequestSchema,
  HostTsnetLoginRequestSchema,
  HostTsnetLogoutRequestSchema,
  HostTsnetSetEnabledRequestSchema,
] as const;

export const HostTsnetResponseSchemas = [
  HostTsnetGetStatusResponseSchema,
  HostTsnetLoginResponseSchema,
  HostTsnetLogoutResponseSchema,
  HostTsnetSetEnabledResponseSchema,
] as const;
