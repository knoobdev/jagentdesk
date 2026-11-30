import { z } from "zod";
import { BrowserAutomationBrowserIdSchema, BrowserViewInputSchema } from "./rpc-schemas.js";

// Spec 04 §27f (ADR-0071): every client, phones included, sees the browser tabs an agent opened in
// a desktop app, opens project files in its own file viewer and watches web pages live. Gated on
// `server_info.features.browserTabsView`.

/** A tab an agent opened, as the daemon remembers it. */
export const BrowserAgentTabSchema = z.object({
  browserId: BrowserAutomationBrowserIdSchema,
  agentId: z.string(),
  workspaceId: z.string().optional(),
  url: z.string(),
  title: z.string(),
  /** Name of the desktop app window holding the tab, last known. */
  device: z.string(),
  /** False when no connected desktop holds the tab any more ("Open on a desktop to view"). */
  available: z.boolean(),
  /** The desktop can stream the tab (it supports `view_screencast`). */
  live: z.boolean(),
  isLoading: z.boolean().optional(),
  /** Absolute path when the tab shows a local file the agent opened. */
  filePath: z.string().optional(),
  openedAt: z.number(),
});
export type BrowserAgentTab = z.infer<typeof BrowserAgentTabSchema>;

export const BrowserTabsListRequestSchema = z.object({
  type: z.literal("browser.tabs.list.request"),
  requestId: z.string(),
  agentId: z.string().min(1),
});

export const BrowserTabsListResponseSchema = z.object({
  type: z.literal("browser.tabs.list.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    tabs: z.array(BrowserAgentTabSchema),
    error: z.string().nullable(),
  }),
});

/** Pushed to sessions that subscribed to `browser.tabs.changed`: re-list the agent's tabs. */
export const BrowserTabsChangedMessageSchema = z.object({
  type: z.literal("browser.tabs.changed"),
  payload: z.object({ agentIds: z.array(z.string()) }),
});

export const BrowserTabFramesSubscribeRequestSchema = z.object({
  type: z.literal("browser.tab.frames.subscribe.request"),
  requestId: z.string(),
  agentId: z.string().min(1),
  browserId: BrowserAutomationBrowserIdSchema,
});

export const BrowserTabFramesSubscribeResponseSchema = z.object({
  type: z.literal("browser.tab.frames.subscribe.response"),
  payload: z.object({
    requestId: z.string(),
    browserId: z.string(),
    device: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const BrowserTabFramesUnsubscribeRequestSchema = z.object({
  type: z.literal("browser.tab.frames.unsubscribe.request"),
  requestId: z.string(),
  browserId: BrowserAutomationBrowserIdSchema,
});

export const BrowserTabFramesUnsubscribeResponseSchema = z.object({
  type: z.literal("browser.tab.frames.unsubscribe.response"),
  payload: z.object({ requestId: z.string(), browserId: z.string() }),
});

const BrowserTabFrameFieldsSchema = {
  browserId: BrowserAutomationBrowserIdSchema,
  seq: z.number().int().nonnegative(),
  mimeType: z.literal("image/jpeg"),
  dataBase64: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  url: z.string().optional(),
  title: z.string().optional(),
  canGoBack: z.boolean().optional(),
};

/** One live-view frame, daemon → subscribed viewer. Never stored or logged. */
export const BrowserTabFrameMessageSchema = z.object({
  type: z.literal("browser.tab.frame"),
  payload: z.object(BrowserTabFrameFieldsSchema),
});

/** The stream stopped without the viewer asking: tab closed, or its desktop went away. */
export const BrowserTabFramesEndedMessageSchema = z.object({
  type: z.literal("browser.tab.frames.ended"),
  payload: z.object({
    browserId: z.string(),
    reason: z.enum(["closed", "host_gone", "error"]),
  }),
});

export const BrowserTabInputRequestSchema = z.object({
  type: z.literal("browser.tab.input.request"),
  requestId: z.string(),
  agentId: z.string().min(1),
  browserId: BrowserAutomationBrowserIdSchema,
  input: BrowserViewInputSchema,
});

export const BrowserTabInputResponseSchema = z.object({
  type: z.literal("browser.tab.input.response"),
  payload: z.object({ requestId: z.string(), browserId: z.string(), error: z.string().nullable() }),
});

/** Desktop → daemon: a screencast frame of a tab the daemon asked to stream. No response. */
export const BrowserScreencastFrameMessageSchema = z.object({
  type: z.literal("browser.screencast.frame"),
  ...BrowserTabFrameFieldsSchema,
});

/** Desktop → daemon: a screencast stopped on its own (the tab was destroyed). No response. */
export const BrowserScreencastEndedMessageSchema = z.object({
  type: z.literal("browser.screencast.ended"),
  browserId: BrowserAutomationBrowserIdSchema,
  reason: z.enum(["closed", "error"]),
});

export const BrowserTabsViewRequestSchemas = [
  BrowserTabsListRequestSchema,
  BrowserTabFramesSubscribeRequestSchema,
  BrowserTabFramesUnsubscribeRequestSchema,
  BrowserTabInputRequestSchema,
  BrowserScreencastFrameMessageSchema,
  BrowserScreencastEndedMessageSchema,
] as const;

export const BrowserTabsViewResponseSchemas = [
  BrowserTabsListResponseSchema,
  BrowserTabsChangedMessageSchema,
  BrowserTabFramesSubscribeResponseSchema,
  BrowserTabFramesUnsubscribeResponseSchema,
  BrowserTabFrameMessageSchema,
  BrowserTabFramesEndedMessageSchema,
  BrowserTabInputResponseSchema,
] as const;

export type BrowserTabsListPayload = z.infer<typeof BrowserTabsListResponseSchema>["payload"];
export type BrowserTabFramePayload = z.infer<typeof BrowserTabFrameMessageSchema>["payload"];
export type BrowserTabFramesEndedPayload = z.infer<
  typeof BrowserTabFramesEndedMessageSchema
>["payload"];
export type BrowserScreencastFrameMessage = z.infer<typeof BrowserScreencastFrameMessageSchema>;
export type BrowserScreencastEndedMessage = z.infer<typeof BrowserScreencastEndedMessageSchema>;
