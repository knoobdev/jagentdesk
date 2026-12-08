import { z } from "zod";

// Host machine stats (ADR-0066, spec 38 §4.2): CPU, memory, disk and network of the machine the
// daemon runs on. The daemon samples only while a client is subscribed and pushes one `host.stats`
// event per subscription each interval. Gated on `server_info.features.hostStats`.

/** How often the daemon samples and pushes while a client is subscribed. */
export const HOST_STATS_INTERVAL_MS = 2000;

export const HostStatsMemorySchema = z.object({
  /** In use, not counting cache the OS can free. */
  usedBytes: z.number(),
  totalBytes: z.number(),
});

export const HostStatsDiskSchema = z.object({
  /** Mount point of the volume that holds the daemon's home directory. */
  volume: z.string(),
  usedBytes: z.number(),
  /** Free space a normal user can write; `used / (used + available)` is the percent `df` shows. */
  availableBytes: z.number(),
  totalBytes: z.number(),
});

export const HostStatsNetworkSchema = z.object({
  /** Bytes per second over every interface except loopback. */
  rxBytesPerSec: z.number(),
  txBytesPerSec: z.number(),
});

/**
 * One reading. CPU and network are rates over the interval since the previous reading, so they
 * are null on the first one; any part the host cannot read is null too.
 */
export const HostStatsSampleSchema = z.object({
  sampledAtMs: z.number(),
  /** Busy share of every core, 0–100, averaged over the interval. */
  cpuPercent: z.number().nullable(),
  memory: HostStatsMemorySchema.nullable(),
  disk: HostStatsDiskSchema.nullable(),
  network: HostStatsNetworkSchema.nullable(),
});

export type HostStatsSample = z.infer<typeof HostStatsSampleSchema>;

export const HostStatsSubscribeRequestSchema = z.object({
  type: z.literal("host.stats.subscribe.request"),
  requestId: z.string(),
  subscriptionId: z.string(),
  /**
   * How often this subscription wants a reading; absent means `HOST_STATS_INTERVAL_MS`. The
   * daemon reads at the shortest interval any subscription asks for, never below
   * `HOST_STATS_INTERVAL_MS`. Subscribing again under an open id changes only its interval.
   * Older daemons ignore it and push every `HOST_STATS_INTERVAL_MS`.
   */
  intervalMs: z.number().int().positive().optional(),
});

export const HostStatsSubscribeResponseSchema = z.object({
  type: z.literal("host.stats.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
    /** The latest reading, so the row fills before the first event; null while there is none. */
    sample: HostStatsSampleSchema.nullable(),
  }),
});

export const HostStatsUnsubscribeRequestSchema = z.object({
  type: z.literal("host.stats.unsubscribe.request"),
  requestId: z.string(),
  subscriptionId: z.string(),
});

export const HostStatsUnsubscribeResponseSchema = z.object({
  type: z.literal("host.stats.unsubscribe.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string(),
  }),
});

/** Pushed to a subscription every `HOST_STATS_INTERVAL_MS`. */
export const HostStatsMessageSchema = z.object({
  type: z.literal("host.stats"),
  payload: z.object({
    subscriptionId: z.string(),
    sample: HostStatsSampleSchema,
  }),
});

export const HostStatsRequestSchemas = [
  HostStatsSubscribeRequestSchema,
  HostStatsUnsubscribeRequestSchema,
] as const;

export const HostStatsResponseSchemas = [
  HostStatsSubscribeResponseSchema,
  HostStatsUnsubscribeResponseSchema,
  HostStatsMessageSchema,
] as const;
