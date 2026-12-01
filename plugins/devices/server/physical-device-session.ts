import type pino from "pino";
import type { SessionInboundMessage, SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import {
  encodeScreenFrame,
  encodeScreenVideoFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import { LiveVideoPusher } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { DeviceError } from "./devices/errors.js";
import {
  isPhysicalUdid,
  type PhysicalDeviceHub,
  type ScreenFrameEvent,
  type ScreenVideoEvent,
} from "./devices/hub.js";
import { SCREEN_MAX_DIM } from "./devices/image.js";

// The per-client half of physical devices (spec 27.7): the new simulator/physical/* and
// simulator/screen/* RPCs, plus every simulator/* RPC whose udid names a physical device. One
// PhysicalDeviceHub serves all sessions; this owns only the client's screen subscriptions.

export interface PhysicalDeviceSessionHost {
  emit(msg: SessionOutboundMessage): void;
  emitBinary(frame: Uint8Array): void;
  supportsBinaryScreenFrames(): boolean;
  transportBufferedAmount(): number | null;
}

// ADR-0080: a single-device view gets up to 30 fps; grid tiles ask for 2.
export const SCREEN_MAX_FPS = 30;
// A drawn frame is ≤ ~150 KB; more than this unsent means the client is behind, so the newest
// frame is dropped instead of queued (ADR-0033 decision 5).
const MAX_BUFFERED_BYTES = 384 * 1024;
// A frame this fraction of an interval early still goes out (see sendFrame).
const EARLY_FRAME_SLACK = 0.25;

interface ScreenSubscription {
  udid: string;
  seq: number;
  // Earliest time the next frame may go out; advances by intervalMs per frame sent.
  nextAllowedAt: number;
  intervalMs: number;
  unsubscribe: () => void;
}

interface VideoPacket {
  deviceKey: string;
  keyframe: boolean;
  data: Uint8Array;
  event: ScreenVideoEvent;
  subscription: ScreenSubscription;
}

// Spec 27.7 `codecs`: the client lists what it decodes; "h264" there means it takes video.
export function wantsH264(codecs: readonly string[] | undefined): boolean {
  return codecs?.includes("h264") === true;
}

// RPC `error`: coded refusals travel as the bare code; anything else as its message.
export function deviceErrorText(error: unknown): string {
  if (error instanceof DeviceError) return error.code;
  return error instanceof Error ? error.message : String(error);
}

function unsupported(what: string): DeviceError {
  return new DeviceError("unsupported_on_platform", `${what} is not available on physical devices`);
}

type Inbound<T extends SessionInboundMessage["type"]> = Extract<SessionInboundMessage, { type: T }>;

export class PhysicalDeviceSession {
  private readonly screens = new Map<string, ScreenSubscription>();
  // H.264 cannot drop single packets: under backpressure a subscription skips to its next
  // keyframe and asks the device for one (the Remote devices pusher, ADR-0076 §4).
  private readonly video: LiveVideoPusher<VideoPacket>;

  constructor(
    private readonly hub: PhysicalDeviceHub,
    private readonly host: PhysicalDeviceSessionHost,
    private readonly logger: pino.Logger,
  ) {
    this.video = new LiveVideoPusher<VideoPacket>({
      bufferedAmount: () => this.host.transportBufferedAmount(),
      requestKeyframe: (subscriptionId) => {
        const subscription = this.screens.get(subscriptionId);
        if (subscription) this.hub.requestKeyframe(subscription.udid);
      },
      push: (packet) => this.sendVideo(packet),
      highWaterBytes: MAX_BUFFERED_BYTES,
    });
  }

  // Returns undefined when the message is not for a physical device.
  // oxlint-disable-next-line complexity
  handle(msg: SessionInboundMessage): Promise<void> | undefined {
    switch (msg.type) {
      case "simulator/physical/enable":
      case "simulator/physical/disable":
        return this.toggle(msg);
      case "simulator/physical/prepare":
        return this.prepare(msg);
      case "simulator/screen/subscribe":
        return this.subscribeScreen(msg);
      case "simulator/screen/unsubscribe":
        this.unsubscribeScreen(msg.subscriptionId);
        this.host.emit({
          type: "simulator/screen/unsubscribe/response",
          payload: { requestId: msg.requestId, error: null, subscriptionId: msg.subscriptionId },
        });
        return Promise.resolve();
      case "simulator.screen.request_keyframe.request": {
        const subscription = this.screens.get(msg.subscriptionId);
        if (subscription) this.hub.requestKeyframe(subscription.udid);
        this.host.emit({
          type: "simulator.screen.request_keyframe.response",
          payload: {
            requestId: msg.requestId,
            error: subscription ? null : "unknown_subscription",
            subscriptionId: msg.subscriptionId,
          },
        });
        return Promise.resolve();
      }
      default:
        return this.handleDeviceRpc(msg);
    }
  }

  // oxlint-disable-next-line complexity
  private handleDeviceRpc(msg: SessionInboundMessage): Promise<void> | undefined {
    if (!("udid" in msg) || typeof msg.udid !== "string" || !isPhysicalUdid(msg.udid)) {
      return undefined;
    }
    const { requestId } = msg;
    switch (msg.type) {
      case "simulator/tap":
        return this.run(
          () => this.hub.tap(msg.udid, msg.x, msg.y, msg.coords),
          (error) => ({ type: "simulator/tap/response", payload: { requestId, error } }),
        );
      case "simulator/swipe":
        return this.run(
          () =>
            this.hub.swipe(
              msg.udid,
              { x: msg.x1, y: msg.y1 },
              { x: msg.x2, y: msg.y2 },
              msg.durationMs,
              msg.coords,
            ),
          (error) => ({ type: "simulator/swipe/response", payload: { requestId, error } }),
        );
      case "simulator/input-text":
        return this.run(
          () => this.hub.inputText(msg.udid, msg.text),
          (error) => ({ type: "simulator/input-text/response", payload: { requestId, error } }),
        );
      case "simulator/button":
        return this.run(
          () => this.hub.button(msg.udid, msg.button),
          (error) => ({ type: "simulator/button/response", payload: { requestId, error } }),
        );
      case "simulator.input.press_key.request":
        return this.run(
          () => this.hub.pressKey(msg.udid, msg.key),
          (error) => ({
            type: "simulator.input.press_key.response",
            payload: { requestId, error, udid: msg.udid },
          }),
        );
      case "simulator/describe-ui":
        return this.describeUi(msg);
      case "simulator/screenshot":
        return this.screenshot(msg);
      case "simulator/install-app":
        return this.run(
          () => this.hub.installApp(msg.udid, msg.appPath),
          (error) => ({ type: "simulator/install-app/response", payload: { requestId, error } }),
        );
      case "simulator/launch-app":
        return this.run(
          () => this.hub.launchApp(msg.udid, msg.bundleId, msg.terminateExisting),
          (error) => ({ type: "simulator/launch-app/response", payload: { requestId, error } }),
        );
      case "simulator/terminate-app":
        return this.run(
          () => this.hub.terminateApp(msg.udid, msg.bundleId),
          (error) => ({ type: "simulator/terminate-app/response", payload: { requestId, error } }),
        );
      case "simulator/open-url":
        return this.run(
          () => this.hub.openUrl(msg.udid, msg.url),
          (error) => ({ type: "simulator/open-url/response", payload: { requestId, error } }),
        );
      case "simulator/action":
        // Spec 27.5: physical devices have no create/boot/shutdown/erase/delete.
        this.host.emit({
          type: "simulator/action/response",
          payload: { requestId, error: deviceErrorText(unsupported(msg.action)), udid: msg.udid },
        });
        return Promise.resolve();
      case "simulator/slim":
      case "simulator/unslim":
        this.host.emit({
          type:
            msg.type === "simulator/slim" ? "simulator/slim/response" : "simulator/unslim/response",
          payload: {
            requestId,
            error: deviceErrorText(unsupported("Slim")),
            udid: msg.udid,
            slimState: "unknown",
          },
        });
        return Promise.resolve();
      default:
        return undefined;
    }
  }

  private async run(
    operation: () => Promise<void>,
    respond: (error: string | null) => SessionOutboundMessage,
  ): Promise<void> {
    try {
      await operation();
      this.host.emit(respond(null));
    } catch (error) {
      this.host.emit(respond(deviceErrorText(error)));
    }
  }

  private async describeUi(msg: Inbound<"simulator/describe-ui">): Promise<void> {
    try {
      const elements = await this.hub.describeUi(msg.udid);
      this.host.emit({
        type: "simulator/describe-ui/response",
        payload: { requestId: msg.requestId, error: null, elements },
      });
    } catch (error) {
      this.host.emit({
        type: "simulator/describe-ui/response",
        payload: { requestId: msg.requestId, error: deviceErrorText(error), elements: [] },
      });
    }
  }

  private async screenshot(msg: Inbound<"simulator/screenshot">): Promise<void> {
    try {
      const shot = await this.hub.screenshot(msg.udid, { format: msg.format, maxDim: msg.maxDim });
      this.host.emit({
        type: "simulator/screenshot/response",
        payload: {
          requestId: msg.requestId,
          error: null,
          pngBase64: shot.mimeType === "image/png" ? shot.base64 : "",
          imageBase64: shot.base64,
          mimeType: shot.mimeType,
          width: shot.width,
          height: shot.height,
        },
      });
    } catch (error) {
      this.host.emit({
        type: "simulator/screenshot/response",
        payload: { requestId: msg.requestId, error: deviceErrorText(error), pngBase64: "" },
      });
    }
  }

  private async toggle(
    msg: Inbound<"simulator/physical/enable"> | Inbound<"simulator/physical/disable">,
  ): Promise<void> {
    const enable = msg.type === "simulator/physical/enable";
    const type = enable
      ? "simulator/physical/enable/response"
      : "simulator/physical/disable/response";
    try {
      if (enable) await this.hub.enable(msg.udid);
      else await this.hub.disable(msg.udid);
      this.host.emit({
        type,
        payload: { requestId: msg.requestId, error: null, udid: msg.udid, controlEnabled: enable },
      });
    } catch (error) {
      this.host.emit({
        type,
        payload: {
          requestId: msg.requestId,
          error: deviceErrorText(error),
          udid: msg.udid,
          controlEnabled: this.hub.isControlEnabled(msg.udid),
        },
      });
    }
  }

  private async prepare(msg: Inbound<"simulator/physical/prepare">): Promise<void> {
    const { requestId, udid } = msg;
    try {
      const result = await this.hub.prepare(udid, msg.accountId, (step, message) => {
        this.host.emit({
          type: "simulator/physical/prepare/progress",
          payload: { requestId, udid, step, message },
        });
      });
      this.host.emit({
        type: "simulator/physical/prepare/response",
        payload: { requestId, error: null, udid, accounts: [], ...result },
      });
    } catch (error) {
      const accounts =
        error instanceof DeviceError && error.code === "account_required"
          ? await this.hub.signerAccounts()
          : [];
      this.host.emit({
        type: "simulator/physical/prepare/response",
        payload: {
          requestId,
          error: deviceErrorText(error),
          udid,
          accounts,
          bundleId: null,
          expiresAt_ms: null,
        },
      });
    }
  }

  private async subscribeScreen(msg: Inbound<"simulator/screen/subscribe">): Promise<void> {
    const { requestId, subscriptionId, udid } = msg;
    const respond = (
      error: string | null,
      source: "scrcpy" | "screencap" | "wda-mjpeg" | null,
      codec?: "h264" | "jpeg",
    ) =>
      this.host.emit({
        type: "simulator/screen/subscribe/response",
        payload: { requestId, error, subscriptionId, source, ...(codec ? { codec } : {}) },
      });
    if (!this.host.supportsBinaryScreenFrames()) {
      respond("binary_screen_frames_unsupported", null);
      return;
    }
    this.unsubscribeScreen(subscriptionId);
    const maxFps = Math.min(msg.maxFps ?? SCREEN_MAX_FPS, SCREEN_MAX_FPS);
    const subscription: ScreenSubscription = {
      udid,
      seq: 0,
      nextAllowedAt: 0,
      intervalMs: 1000 / maxFps,
      unsubscribe: () => {},
    };
    this.screens.set(subscriptionId, subscription);
    const video = wantsH264(msg.codecs);
    try {
      const { source, codec, unsubscribe } = await this.hub.subscribeScreen(udid, {
        onFrame: (frame) => this.sendFrame(subscriptionId, subscription, frame),
        onEnd: (reason) => {
          this.logger.debug({ subscriptionId, reason }, "screen subscription ended");
          if (this.screens.get(subscriptionId) === subscription)
            this.screens.delete(subscriptionId);
        },
        ...(video
          ? {
              onVideo: (event: ScreenVideoEvent) =>
                this.video.offer({
                  deviceKey: subscriptionId,
                  keyframe: event.keyframe,
                  data: event.data,
                  event,
                  subscription,
                }),
            }
          : {}),
      });
      subscription.unsubscribe = unsubscribe;
      if (this.screens.get(subscriptionId) !== subscription) {
        unsubscribe();
        return;
      }
      respond(null, source, codec);
    } catch (error) {
      if (this.screens.get(subscriptionId) === subscription) this.screens.delete(subscriptionId);
      respond(deviceErrorText(error), null);
    }
  }

  private sendFrame(
    subscriptionId: string,
    subscription: ScreenSubscription,
    frame: ScreenFrameEvent,
  ): void {
    // Credit-based cap: the average stays ≤ maxFps, but source jitter does not cost a frame — a
    // late frame (two 50 ms apart from a 15 fps source) uses the credit it built up, an early one
    // (a 30 fps source's frame 30 ms after the last) is taken within a quarter interval; a credit
    // older than one interval is not kept.
    const now = frame.timestamp_ms;
    if (now < subscription.nextAllowedAt - subscription.intervalMs * EARLY_FRAME_SLACK) return;
    const buffered = this.host.transportBufferedAmount();
    if (buffered !== null && buffered > MAX_BUFFERED_BYTES) return;
    if (Math.max(frame.width, frame.height) > SCREEN_MAX_DIM) return;
    subscription.seq += 1;
    subscription.nextAllowedAt =
      Math.max(subscription.nextAllowedAt, now - subscription.intervalMs) + subscription.intervalMs;
    this.host.emitBinary(
      encodeScreenFrame({
        subscriptionId,
        seq: subscription.seq,
        width: frame.width,
        height: frame.height,
        timestamp_ms: frame.timestamp_ms,
        jpeg: frame.jpeg,
      }),
    );
  }

  // H.264 is not paced here: the encoder runs at the view's rate (scrcpy max_fps) and the pusher
  // drops to the next keyframe when the client falls behind.
  private sendVideo(packet: VideoPacket): void {
    const { subscription, event } = packet;
    if (this.screens.get(packet.deviceKey) !== subscription) return;
    subscription.seq += 1;
    this.host.emitBinary(
      encodeScreenVideoFrame({
        subscriptionId: packet.deviceKey,
        seq: subscription.seq,
        width: event.width,
        height: event.height,
        timestamp_ms: event.timestamp_ms,
        pts_us: event.ptsUs,
        keyframe: event.keyframe,
        data: event.data,
      }),
    );
  }

  private unsubscribeScreen(subscriptionId: string): void {
    const subscription = this.screens.get(subscriptionId);
    if (!subscription) return;
    this.screens.delete(subscriptionId);
    this.video.forget(subscriptionId);
    subscription.unsubscribe();
  }

  dispose(): void {
    for (const id of Array.from(this.screens.keys())) this.unsubscribeScreen(id);
    this.video.stop();
  }
}
