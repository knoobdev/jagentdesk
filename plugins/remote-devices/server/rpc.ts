// `remote_devices.*` RPCs for the app (docs/remote-devices.md). One contribution per app session:
// it owns that session's live views and terminals and ends them when the session goes away.
import { randomBytes } from "node:crypto";
import path from "node:path";
import type {
  BuiltinSessionContribution,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { LiveFramePusher } from "./live-push.js";
import { LiveVideoPusher } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import type {
  LiveCodec,
  LiveCursor,
  LiveFrame,
  LiveVideoPacket,
  RemoteDevicesService,
} from "./service.js";
import type { DeviceActor } from "./sessions.js";

export const REMOTE_DEVICES_RPC_METHODS = [
  "remote_devices.list.request",
  "remote_devices.get.request",
  "remote_devices.remove.request",
  "remote_devices.disconnect.request",
  "remote_devices.reconnect.request",
  "remote_devices.pairing.begin.request",
  "remote_devices.pairing.list.request",
  "remote_devices.pairing.approve.request",
  "remote_devices.pairing.cancel.request",
  "remote_devices.live.start.request",
  "remote_devices.live.stop.request",
  "remote_devices.live.keyframe.request",
  "remote_devices.live.feedback.request",
  "remote_devices.clipboard.set.request",
  "remote_devices.clipboard.get.request",
  "remote_devices.control.take.request",
  "remote_devices.control.give_back.request",
  "remote_devices.agent.pause.request",
  "remote_devices.agent.resume.request",
  "remote_devices.input.request",
  "remote_devices.button.request",
  "remote_devices.files.list.request",
  "remote_devices.files.mkdir.request",
  "remote_devices.files.upload.request",
  "remote_devices.files.download.request",
  "remote_devices.transfers.list.request",
  "remote_devices.transfers.cancel.request",
  "remote_devices.shell.open.request",
  "remote_devices.shell.input.request",
  "remote_devices.shell.resize.request",
  "remote_devices.shell.close.request",
  "remote_devices.activity.list.request",
] as const;

type RemoteDevicesRequest = Extract<
  SessionInboundMessage,
  { type: (typeof REMOTE_DEVICES_RPC_METHODS)[number] }
>;

const USER: DeviceActor = { kind: "user" };

export function createRemoteDevicesSession(params: {
  service: RemoteDevicesService | null;
  home: string;
  push(message: SessionOutboundMessage): void;
  /** Bytes queued on the session's transport, or null when unknown. */
  transportBufferedAmount?: () => number | null;
}): BuiltinSessionContribution {
  const subscriberId = `app_${randomBytes(6).toString("base64url")}`;
  const liveKeys = new Set<string>();
  const shells = new Set<string>();
  let unsubscribeShells: (() => void) | null = null;
  const push = (message: unknown) => params.push(message as SessionOutboundMessage);
  const bufferedAmount = () => params.transportBufferedAmount?.() ?? null;
  const frames = new LiveFramePusher<LiveFrame>({
    bufferedAmount,
    push: (frame) =>
      push({
        type: "remote_devices.live.frame",
        payload: {
          key: frame.deviceKey,
          streamId: frame.streamId,
          seq: frame.seq,
          width: frame.width,
          height: frame.height,
          sourceWidth: frame.sourceWidth,
          sourceHeight: frame.sourceHeight,
          jpegBase64: Buffer.from(frame.jpeg).toString("base64"),
          ...(frame.capturedAtMs !== undefined ? { capturedAtMs: frame.capturedAtMs } : {}),
          ...(frame.stats ? { stats: frame.stats } : {}),
        },
      }),
  });
  // H.264 never drops a single packet: under backpressure it skips to the next keyframe.
  const video = new LiveVideoPusher<LiveVideoPacket>({
    bufferedAmount,
    requestKeyframe: (key, reason) => params.service?.liveKeyframe(key, reason),
    push: (packet) => {
      const { deviceKey, data, ...fields } = packet;
      push({
        type: "remote_devices.live.video",
        payload: { key: deviceKey, ...fields, dataBase64: Buffer.from(data).toString("base64") },
      });
    },
  });
  // Pointer positions are newest-wins; a shape image this session missed (replaced while it
  // waited) is taken from the stream's cache.
  const shapesSent = new Map<string, Set<string>>();
  const cursors = new LiveFramePusher<LiveCursor>({
    bufferedAmount,
    push: (cursor) => {
      const { deviceKey, png, ...fields } = cursor;
      const sent = shapesSent.get(deviceKey) ?? new Set<string>();
      shapesSent.set(deviceKey, sent);
      let image = png;
      if (!image && cursor.shapeId && !sent.has(cursor.shapeId))
        image = params.service?.cursorShape(deviceKey, cursor.shapeId);
      if (image && cursor.shapeId) sent.add(cursor.shapeId);
      push({
        type: "remote_devices.live.cursor",
        payload: {
          key: deviceKey,
          ...fields,
          ...(image ? { imagePngBase64: Buffer.from(image).toString("base64") } : {}),
        },
      });
    },
  });
  const forgetLive = (key: string) => {
    frames.forget(key);
    video.forget(key);
    cursors.forget(key);
    shapesSent.delete(key);
  };

  // oxlint-disable-next-line complexity -- one case per RPC
  const handle = async (message: RemoteDevicesRequest): Promise<Record<string, unknown>> => {
    const service = params.service;
    if (!service) throw new Error("Remote devices is unavailable on this host");
    switch (message.type) {
      case "remote_devices.list.request":
        return { devices: service.list(message) };
      case "remote_devices.get.request":
        return { device: service.get(message.key) };
      case "remote_devices.remove.request":
        return { removed: service.remove(message.deviceId) };
      case "remote_devices.disconnect.request":
        service.disconnect(message.deviceId);
        return {};
      case "remote_devices.reconnect.request":
        service.reconnect(message.deviceId);
        return {};
      case "remote_devices.pairing.begin.request":
        return { offer: await service.pairing.createOffer() };
      case "remote_devices.pairing.list.request":
        return { offers: service.offers() };
      case "remote_devices.pairing.approve.request":
        return { offer: service.pairing.approve(message.offerId, message.accepted) };
      case "remote_devices.pairing.cancel.request":
        service.pairing.cancel(message.offerId);
        return {};
      case "remote_devices.live.start.request": {
        // A restart of this session's view decodes from scratch: forget what it half-received.
        forgetLive(message.key);
        const codecs = message.codecs?.filter((codec): codec is LiveCodec =>
          ["h264", "jpeg"].includes(codec),
        );
        const started = await service.liveSubscribe(
          message.key,
          subscriberId,
          {
            frame: (frame) => frames.offer(frame),
            video: (packet) => video.offer(packet),
            cursor: (cursor) => cursors.offer(cursor),
            clipboard: (change) =>
              push({
                type: "remote_devices.clipboard.changed",
                payload: {
                  key: change.deviceKey,
                  ...(change.text !== undefined ? { text: change.text } : {}),
                  ...(change.imagePngBase64 !== undefined
                    ? { imagePngBase64: change.imagePngBase64 }
                    : {}),
                },
              }),
          },
          {
            maxFps: message.maxFps ?? 4,
            ...(codecs ? { codecs } : {}),
            ...(message.maxKbps ? { maxKbps: message.maxKbps } : {}),
            ...(message.videoMaxEdge ? { videoMaxEdge: message.videoMaxEdge } : {}),
            ...(message.cursor ? { cursor: true } : {}),
            ...(message.clipboard ? { clipboard: true } : {}),
            ...(message.display ? { display: message.display } : {}),
          },
        );
        liveKeys.add(message.key);
        return { ...started };
      }
      case "remote_devices.live.stop.request":
        liveKeys.delete(message.key);
        forgetLive(message.key);
        await service.liveUnsubscribe(message.key, subscriberId);
        return {};
      case "remote_devices.live.keyframe.request":
        service.liveKeyframe(message.key, message.reason ?? "viewer");
        return {};
      case "remote_devices.live.feedback.request": {
        const { type: _type, requestId: _requestId, key, ...feedback } = message;
        const queued = bufferedAmount();
        video.congestion(key, feedback.latencyMs);
        service.liveFeedback(key, subscriberId, {
          ...feedback,
          dropped: (feedback.dropped ?? 0) + video.takeDropped(key),
          ...(queued !== null ? { queuedBytes: queued } : {}),
        });
        return {};
      }
      case "remote_devices.clipboard.set.request":
        await service.clipboardSet(message.key, {
          ...(message.text !== undefined ? { text: message.text } : {}),
          ...(message.imagePngBase64 !== undefined
            ? { imagePngBase64: message.imagePngBase64 }
            : {}),
        });
        return {};
      case "remote_devices.clipboard.get.request":
        return await service.clipboardGet(message.key);
      case "remote_devices.control.take.request":
        service.takeControl(message.key);
        return {};
      case "remote_devices.control.give_back.request":
        service.giveBack(message.key);
        return {};
      case "remote_devices.agent.pause.request":
        service.pauseAgents(message.key);
        return {};
      case "remote_devices.agent.resume.request":
        service.resumeAgents(message.key);
        return {};
      case "remote_devices.input.request":
        await service.input(USER, message.key, message.action, {
          space: "device",
          ...(message.display ? { liveDisplay: message.display } : {}),
        });
        return {};
      case "remote_devices.button.request":
        await service.button(USER, message.key, message.button);
        return {};
      case "remote_devices.files.list.request":
        return await service.fileList(USER, message.key, message.path);
      case "remote_devices.files.mkdir.request":
        await service.fileMkdir(USER, message.key, message.path);
        return {};
      case "remote_devices.files.upload.request": {
        const started = startTransfer(service, () =>
          service.filePush(
            USER,
            message.key,
            message.localPath,
            message.remotePath,
            message.overwrite ?? false,
          ),
        );
        return { transfer: await started };
      }
      case "remote_devices.files.download.request": {
        const name = path.basename(message.remotePath.replace(/\\/g, "/")) || "download";
        const dir = path.join(
          params.home,
          "remote-devices",
          "downloads",
          randomBytes(6).toString("hex"),
        );
        const started = startTransfer(service, () =>
          service.filePull(USER, message.key, message.remotePath, path.join(dir, name)),
        );
        return { transfer: await started };
      }
      case "remote_devices.transfers.list.request":
        return { transfers: service.transfers.list(message.key) };
      case "remote_devices.transfers.cancel.request":
        service.transfers.cancel(message.transferId);
        return {};
      case "remote_devices.shell.open.request": {
        unsubscribeShells ??= service.shells.onOutput((shell, data) => {
          if (!shells.has(shell.shellId)) return;
          if (data)
            push({
              type: "remote_devices.shell.output",
              payload: {
                shellId: shell.shellId,
                offset: shell.totalBytes - data.length,
                data: data.toString("utf8"),
              },
            });
          else
            push({
              type: "remote_devices.shell.exited",
              payload: { shellId: shell.shellId, exitCode: shell.exitCode },
            });
        });
        const view = service.get(message.key);
        const shellId = await service.shellStart(USER, message.key, {
          command: view?.platform === "windows" ? "powershell.exe -NoLogo" : "$SHELL -l || /bin/sh",
          ...(message.cwd ? { cwd: message.cwd } : {}),
          pty: { cols: message.cols, rows: message.rows },
        });
        shells.add(shellId);
        return { shellId };
      }
      case "remote_devices.shell.input.request":
        await service.shellControl(USER, message.shellId, { kind: "input", data: message.data });
        return {};
      case "remote_devices.shell.resize.request":
        await service.shellControl(USER, message.shellId, {
          kind: "resize",
          cols: message.cols,
          rows: message.rows,
        });
        return {};
      case "remote_devices.shell.close.request":
        shells.delete(message.shellId);
        await service
          .shellControl(USER, message.shellId, { kind: "kill", signal: "SIGTERM" })
          .catch(() => {});
        return {};
      case "remote_devices.activity.list.request":
        return {
          entries: service.activity({
            deviceKey: message.key,
            agentId: message.agentId,
            limit: message.limit ?? 200,
          }),
        };
    }
  };

  return {
    async handle(message) {
      const request = message as RemoteDevicesRequest;
      const responseType = request.type.replace(/\.request$/, ".response");
      try {
        const result = await handle(request);
        push({
          type: responseType,
          payload: { requestId: request.requestId, error: null, ...result },
        });
      } catch (error) {
        push({
          type: responseType,
          payload: {
            requestId: request.requestId,
            error: error instanceof Error ? error.message : String(error),
            ...emptyResult(request.type),
          },
        });
      }
    },
    stop() {
      frames.stop();
      video.stop();
      cursors.stop();
      unsubscribeShells?.();
      unsubscribeShells = null;
      const service = params.service;
      if (!service) return;
      for (const key of liveKeys) void service.liveUnsubscribe(key, subscriberId).catch(() => {});
      liveKeys.clear();
      for (const shellId of shells)
        void service
          .shellControl(USER, shellId, { kind: "kill", signal: "SIGTERM" })
          .catch(() => {});
      shells.clear();
    },
  };
}

/** Starts a transfer and answers with its first view; progress follows as pushes. */
function startTransfer(service: RemoteDevicesService, run: () => Promise<unknown>) {
  const before = new Set(service.transfers.list().map((view) => view.transferId));
  const finished = run();
  return new Promise((resolve) => {
    const poll = () => {
      const created = service.transfers.list().find((view) => !before.has(view.transferId));
      if (created) return resolve(created);
      setTimeout(poll, 20);
    };
    finished.then(
      (view) => resolve(view),
      () => resolve(null),
    );
    poll();
  });
}

/** Required fields of each response when it carries an error. */
function emptyResult(type: string): Record<string, unknown> {
  switch (type) {
    case "remote_devices.list.request":
      return { devices: [] };
    case "remote_devices.get.request":
      return { device: null };
    case "remote_devices.remove.request":
      return { removed: false };
    case "remote_devices.pairing.begin.request":
    case "remote_devices.pairing.approve.request":
      return { offer: null };
    case "remote_devices.pairing.list.request":
      return { offers: [] };
    case "remote_devices.live.start.request":
      return { streamId: null };
    case "remote_devices.files.list.request":
      return { entries: [], truncated: false };
    case "remote_devices.files.upload.request":
    case "remote_devices.files.download.request":
      return { transfer: null };
    case "remote_devices.transfers.list.request":
      return { transfers: [] };
    case "remote_devices.shell.open.request":
      return { shellId: null };
    case "remote_devices.activity.list.request":
      return { entries: [] };
    default:
      return {};
  }
}
