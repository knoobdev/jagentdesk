import type { Logger } from "pino";
import type {
  BrowserScreencastEndedMessage,
  BrowserScreencastFrameMessage,
  BrowserTabFramesEndedPayload,
  BrowserTabsListPayload,
} from "@jagentdesk/protocol/browser-automation/agent-tabs";
import type { BrowserViewInput } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type { SessionOutboundMessage } from "../messages.js";
import type { BrowserToolsBroker } from "./broker.js";

/** A client watching tabs. One per session. */
export interface BrowserTabViewer {
  /** Delivers a message; returns false when the client is too far behind to take a frame. */
  deliver(message: SessionOutboundMessage, options?: { droppable: boolean }): boolean;
}

export const NO_DESKTOP_MESSAGE = "Open on a desktop to view";
export const DESKTOP_UPDATE_MESSAGE = "Update the desktop app holding this tab to view it here";
const SCREENCAST_COMMAND_TIMEOUT_MS = 10_000;
const INPUT_COMMAND_TIMEOUT_MS = 10_000;

type Broker = Pick<
  BrowserToolsBroker,
  | "execute"
  | "getAgentTab"
  | "getTabHostClientId"
  | "getTabHostId"
  | "listAgentTabs"
  | "refreshAgentTabs"
  | "onHostGone"
>;

interface Stream {
  viewers: Set<BrowserTabViewer>;
  /** The desktop host the screencast runs on. */
  browserHostId: string;
  hostClientId: string;
  frames: number;
}

/**
 * Spec 04 §27f (ADR-0071): routes a desktop tab's screencast to the clients watching it and their
 * input back to the desktop. The screencast runs only while at least one client watches. Frames
 * pass straight through: never stored, never logged.
 */
export class BrowserTabViewers {
  private readonly streams = new Map<string, Stream>();
  private readonly broker: Broker;
  private readonly logger: Logger;

  constructor(options: { broker: Broker; logger: Logger }) {
    this.broker = options.broker;
    this.logger = options.logger.child({ module: "browser-tab-viewers" });
    this.broker.onHostGone((browserHostId) => {
      for (const [browserId, stream] of this.streams) {
        if (stream.browserHostId !== browserHostId) continue;
        this.end(browserId, "host_gone");
      }
    });
  }

  async list(agentId: string): Promise<Omit<BrowserTabsListPayload, "requestId">> {
    await this.broker.refreshAgentTabs();
    return { agentId, tabs: await this.broker.listAgentTabs(agentId), error: null };
  }

  async subscribe(input: {
    viewer: BrowserTabViewer;
    agentId: string;
    browserId: string;
  }): Promise<{ device: string | null; error: string | null }> {
    const tab = this.broker.getAgentTab(input.browserId);
    if (!tab || tab.agentId !== input.agentId) {
      return { device: null, error: "This agent has no such browser tab" };
    }
    const hostClientId = this.broker.getTabHostClientId(input.browserId);
    const browserHostId = this.broker.getTabHostId(input.browserId);
    if (!hostClientId || !browserHostId) return { device: tab.device, error: NO_DESKTOP_MESSAGE };
    const existing = this.streams.get(input.browserId);
    if (existing) {
      existing.viewers.add(input.viewer);
      return { device: tab.device, error: null };
    }
    const stream: Stream = {
      viewers: new Set([input.viewer]),
      browserHostId,
      hostClientId,
      frames: 0,
    };
    this.streams.set(input.browserId, stream);
    const error = await this.runScreencast(input.browserId, "start");
    if (error) {
      if (this.streams.get(input.browserId) === stream) this.streams.delete(input.browserId);
      return { device: tab.device, error };
    }
    this.logger.info({ browserId: input.browserId }, "browser tab live view started");
    return { device: tab.device, error: null };
  }

  unsubscribe(viewer: BrowserTabViewer, browserId: string): void {
    const stream = this.streams.get(browserId);
    if (!stream || !stream.viewers.delete(viewer) || stream.viewers.size > 0) return;
    this.streams.delete(browserId);
    this.logger.info({ browserId, frames: stream.frames }, "browser tab live view stopped");
    void this.runScreencast(browserId, "stop");
  }

  /** The client went away: drop every stream it watched. */
  detach(viewer: BrowserTabViewer): void {
    for (const [browserId, stream] of this.streams) {
      if (stream.viewers.has(viewer)) this.unsubscribe(viewer, browserId);
    }
  }

  /** A frame from a desktop. Only the desktop that holds the tab may send it. */
  frame(fromClientId: string, message: BrowserScreencastFrameMessage): void {
    const stream = this.streams.get(message.browserId);
    if (!stream || stream.hostClientId !== fromClientId) return;
    stream.frames += 1;
    const { type: _type, ...payload } = message;
    const out: SessionOutboundMessage = { type: "browser.tab.frame", payload };
    for (const viewer of stream.viewers) viewer.deliver(out, { droppable: true });
  }

  ended(fromClientId: string, message: BrowserScreencastEndedMessage): void {
    const stream = this.streams.get(message.browserId);
    if (!stream || stream.hostClientId !== fromClientId) return;
    this.end(message.browserId, message.reason);
  }

  async input(input: {
    agentId: string;
    browserId: string;
    input: BrowserViewInput;
  }): Promise<string | null> {
    const tab = this.broker.getAgentTab(input.browserId);
    if (!tab || tab.agentId !== input.agentId) return "This agent has no such browser tab";
    if (!this.broker.getTabHostId(input.browserId)) return NO_DESKTOP_MESSAGE;
    // The desktop only acts on a tab inside the workspace it registered under (Paseo #11893).
    const payload = await this.broker.execute({
      ...(tab.workspaceId ? { workspaceId: tab.workspaceId } : {}),
      command: { command: "view_input", args: { browserId: input.browserId, input: input.input } },
      timeoutMs: INPUT_COMMAND_TIMEOUT_MS,
    });
    if (payload.ok) return null;
    return payload.error.code === "browser_unsupported"
      ? DESKTOP_UPDATE_MESSAGE
      : payload.error.message;
  }

  /** Streams running now, for tests and the live measurement. */
  activeStreams(): Array<{ browserId: string; viewers: number; frames: number }> {
    return [...this.streams].map(([browserId, stream]) => ({
      browserId,
      viewers: stream.viewers.size,
      frames: stream.frames,
    }));
  }

  private end(browserId: string, reason: BrowserTabFramesEndedPayload["reason"]): void {
    const stream = this.streams.get(browserId);
    if (!stream) return;
    this.streams.delete(browserId);
    const out: SessionOutboundMessage = {
      type: "browser.tab.frames.ended",
      payload: { browserId, reason },
    };
    for (const viewer of stream.viewers) viewer.deliver(out);
    this.logger.info({ browserId, reason, frames: stream.frames }, "browser tab live view ended");
  }

  private async runScreencast(browserId: string, action: "start" | "stop"): Promise<string | null> {
    const workspaceId = this.broker.getAgentTab(browserId)?.workspaceId;
    const payload = await this.broker.execute({
      ...(workspaceId ? { workspaceId } : {}),
      command: { command: "view_screencast", args: { browserId, action } },
      timeoutMs: SCREENCAST_COMMAND_TIMEOUT_MS,
    });
    if (payload.ok) return null;
    this.logger.warn({ browserId, action, code: payload.error.code }, "browser screencast failed");
    return payload.error.code === "browser_unsupported"
      ? DESKTOP_UPDATE_MESSAGE
      : payload.error.message;
  }
}
