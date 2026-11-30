// Chunked, resumable file transfer in both directions (docs/remote-devices-protocol.md § Files).
// Push: begin → chunks within an 8 MiB ack window → commit (the device checks sha256).
// Pull: begin(offset) → chunks + acks → done; the daemon checks sha256 and renames the partial.
// A dropped device socket pauses the transfer; it resumes from the acknowledged offset when the
// device is back, up to `maxWaitForDeviceMs` per drop.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, type FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  DEVICE_FILE_CHUNK_BYTES,
  DEVICE_FILE_WINDOW_BYTES,
} from "@jagentdesk/protocol/remote-devices/wire";
import type { Logger } from "pino";
import { DeviceRequestError, type DeviceLink } from "./device-link.js";
import { DEVICE_MESSAGES, DeviceToolError } from "./types.js";
import { wakeableSleep } from "./wake.js";

export type TransferDirection = "push" | "pull";
export type TransferState = "running" | "waiting" | "done" | "failed" | "cancelled";

/** Progress the app shows (`remote_devices.transfer.changed`). Paths, sizes, no content. */
export interface TransferView {
  transferId: string;
  deviceKey: string;
  direction: TransferDirection;
  localPath: string;
  remotePath: string;
  size: number;
  bytesDone: number;
  state: TransferState;
  error: string | null;
  resumes: number;
  startedAtMs: number;
  updatedAtMs: number;
}

export interface TransferSessionPort {
  /** A session id usable for the next request (re-acquired after a device restart). */
  sessionId(): Promise<string>;
  /** The device lost the session: get a new one on the next call. */
  invalidate(): void;
}

export interface TransferDeps {
  logger: Logger;
  /** The device's current socket, waiting up to `timeoutMs` for it to come (back) online. */
  waitForLink(deviceId: string, timeoutMs: number): Promise<DeviceLink>;
  changed(view: TransferView): void;
  maxWaitForDeviceMs?: number;
}

interface PullFile {
  handle: FileHandle;
  partial: string;
  closed: boolean;
  /** Bytes accepted so far (writes may still be queued). */
  have: number;
  expected: { size: number; sha256: string } | null;
  gap: boolean;
  writes: Promise<void>;
  link: DeviceLink | null;
}

interface ActiveTransfer {
  view: TransferView;
  cancelled: boolean;
  /** Wakes the sender (push ack) or the receiver (pull chunk/done). */
  wake: () => void;
  ackOffset: number;
  /** Pull: bytes on disk in the partial, and whether `pull.done` arrived for this round. */
  pullDone: boolean;
  pullWrite?: (offset: number, bytes: Uint8Array) => void;
}

export async function sha256File(filePath: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { size, sha256: hash.digest("hex") };
}

function isOffline(error: unknown): boolean {
  return error instanceof DeviceToolError && error.code === "offline";
}

export class TransferEngine {
  private readonly active = new Map<string, ActiveTransfer>();
  private readonly recent: TransferView[] = [];
  private lastEmit = new Map<string, number>();

  constructor(private readonly deps: TransferDeps) {}

  list(deviceKey?: string): TransferView[] {
    const views = [...this.recent, ...[...this.active.values()].map((entry) => entry.view)];
    return views
      .filter((view) => !deviceKey || view.deviceKey === deviceKey)
      .sort((a, b) => b.startedAtMs - a.startedAtMs);
  }

  cancel(transferId: string): boolean {
    const entry = this.active.get(transferId);
    if (!entry) return false;
    entry.cancelled = true;
    entry.wake();
    return true;
  }

  /** `device.file.push.ack` from the device. */
  pushAck(transferId: string, offset: number): void {
    const entry = this.active.get(transferId);
    if (!entry) return;
    entry.ackOffset = offset;
    entry.wake();
  }

  /** A `device.file.chunk` frame from the device (pull). */
  pullChunk(transferId: string, offset: number, bytes: Uint8Array): void {
    this.active.get(transferId)?.pullWrite?.(offset, bytes);
  }

  pullDone(transferId: string): void {
    const entry = this.active.get(transferId);
    if (!entry) return;
    entry.pullDone = true;
    entry.wake();
  }

  async push(params: {
    deviceId: string;
    deviceKey: string;
    target?: string;
    localPath: string;
    remotePath: string;
    overwrite: boolean;
    session: TransferSessionPort;
  }): Promise<TransferView> {
    const { size, sha256 } = await sha256File(params.localPath);
    const entry = this.start("push", params, size);
    const handle = await open(params.localPath, "r");
    try {
      await this.rounds(entry, params.session, () =>
        this.pushRound({ entry, params, handle, size, sha256 }),
      );
      return this.finish(entry, "done", null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.finish(entry, entry.cancelled ? "cancelled" : "failed", message);
    } finally {
      await handle.close();
    }
  }

  async pull(params: {
    deviceId: string;
    deviceKey: string;
    target?: string;
    remotePath: string;
    localPath: string;
    session: TransferSessionPort;
  }): Promise<TransferView> {
    const entry = this.start("pull", params, 0);
    const partial = `${params.localPath}.jdpart-${entry.view.transferId}`;
    await mkdir(path.dirname(params.localPath), { recursive: true });
    const file: PullFile = {
      handle: await open(partial, "w+"),
      partial,
      closed: false,
      have: 0,
      expected: null,
      gap: false,
      writes: Promise.resolve(),
      link: null,
    };
    entry.pullWrite = (offset, bytes) => this.pullWrite(entry, file, offset, bytes);
    try {
      await this.rounds(entry, params.session, () => this.pullRound(entry, params, file));
      await rename(partial, params.localPath);
      this.progress(entry, entry.view.size);
      return this.finish(entry, "done", null);
    } catch (error) {
      if (!file.closed) await file.handle.close().catch(() => {});
      await rm(partial, { force: true });
      const message = error instanceof Error ? error.message : String(error);
      if (entry.cancelled && file.link?.isOpen)
        void file.link
          .request({
            type: "device.file.cancel.request",
            sessionId: await params.session.sessionId().catch(() => "none"),
            transferId: entry.view.transferId,
          })
          .catch(() => {});
      return this.finish(entry, entry.cancelled ? "cancelled" : "failed", message);
    }
  }

  /** Repeats `round` until it reports done; a dropped device or a lost session waits and resumes. */
  private async rounds(
    entry: ActiveTransfer,
    session: TransferSessionPort,
    round: () => Promise<boolean>,
  ): Promise<void> {
    for (;;) {
      this.check(entry);
      try {
        if (await round()) return;
      } catch (error) {
        if (error instanceof DeviceRequestError && error.code === "no_session")
          session.invalidate();
        else if (!isOffline(error)) throw error;
        this.waiting(entry);
      }
    }
  }

  private async pushRound(args: {
    entry: ActiveTransfer;
    params: {
      deviceId: string;
      target?: string;
      remotePath: string;
      overwrite: boolean;
      session: TransferSessionPort;
    };
    handle: FileHandle;
    size: number;
    sha256: string;
  }): Promise<boolean> {
    const { entry, params, handle, size, sha256 } = args;
    const link = await this.link(entry, params.deviceId);
    const sessionId = await params.session.sessionId();
    const target = params.target ? { target: params.target } : {};
    const begun = await link.request({
      type: "device.file.push.begin.request",
      sessionId,
      ...target,
      transferId: entry.view.transferId,
      path: params.remotePath,
      size,
      sha256,
      overwrite: params.overwrite,
    });
    await this.streamPush(entry, link, handle, size, Number(begun.payload.offset ?? 0));
    const committed = await link.request(
      {
        type: "device.file.push.commit.request",
        sessionId,
        ...target,
        transferId: entry.view.transferId,
      },
      120_000,
    );
    if (committed.payload.sha256 !== sha256) throw new Error("Checksum mismatch on the device");
    this.progress(entry, size);
    return true;
  }

  /** Sends chunks from `start` within the ack window until the device holds `size` bytes. */
  private async streamPush(
    entry: ActiveTransfer,
    link: DeviceLink,
    handle: FileHandle,
    size: number,
    start: number,
  ): Promise<void> {
    let sent = start;
    entry.ackOffset = start;
    this.progress(entry, start);
    let stallSince = Date.now();
    let lastAck = start;
    while (entry.ackOffset < size) {
      this.check(entry);
      if (!link.isOpen) throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
      if (entry.ackOffset !== lastAck) {
        lastAck = entry.ackOffset;
        stallSince = Date.now();
        this.progress(entry, entry.ackOffset);
      }
      if (sent < size && sent - entry.ackOffset < DEVICE_FILE_WINDOW_BYTES) {
        sent += await this.sendChunk(entry, link, handle, sent, size);
      } else if (Date.now() - stallSince > 15_000) {
        // A dropped chunk shows up as acks stuck below `sent`: rewind and resend.
        sent = entry.ackOffset;
        stallSince = Date.now();
      } else {
        await this.waitWake(entry, 1_000);
      }
    }
  }

  private async sendChunk(
    entry: ActiveTransfer,
    link: DeviceLink,
    handle: FileHandle,
    offset: number,
    size: number,
  ): Promise<number> {
    const length = Math.min(DEVICE_FILE_CHUNK_BYTES, size - offset);
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    if (bytesRead !== length) throw new Error("The local file changed during the transfer");
    await link.sendBinary(
      { type: "device.file.chunk", transferId: entry.view.transferId, offset },
      buffer,
    );
    return length;
  }

  /** A pull chunk: kept only at the current end; the write is queued, the ack follows at once. */
  private pullWrite(
    entry: ActiveTransfer,
    file: PullFile,
    offset: number,
    bytes: Uint8Array,
  ): void {
    if (offset !== file.have) {
      file.gap = true;
      return;
    }
    file.have += bytes.length;
    file.writes = file.writes.then(() =>
      file.handle.write(bytes, 0, bytes.length, offset).then(() => undefined),
    );
    const link = file.link;
    if (link?.isOpen)
      void link
        .sendJson({
          type: "device.file.pull.ack",
          transferId: entry.view.transferId,
          offset: file.have,
        })
        .catch(() => {});
    this.progress(entry, file.have);
  }

  private async pullRound(
    entry: ActiveTransfer,
    params: { deviceId: string; target?: string; remotePath: string; session: TransferSessionPort },
    file: PullFile,
  ): Promise<boolean> {
    const link = await this.link(entry, params.deviceId);
    file.link = link;
    await file.writes;
    entry.pullDone = false;
    file.gap = false;
    const begun = await link.request({
      type: "device.file.pull.begin.request",
      sessionId: await params.session.sessionId(),
      ...(params.target ? { target: params.target } : {}),
      transferId: entry.view.transferId,
      path: params.remotePath,
      offset: file.have,
    });
    const size = Number(begun.payload.size);
    const sha256 = String(begun.payload.sha256);
    if (file.expected && (file.expected.size !== size || file.expected.sha256 !== sha256)) {
      // The file changed between rounds: start over.
      await this.restartPull(file);
      return false;
    }
    file.expected = { size, sha256 };
    entry.view.size = size;
    this.progress(entry, file.have);
    while (!entry.pullDone) {
      this.check(entry);
      if (!link.isOpen) throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
      await this.waitWake(entry, 1_000);
    }
    await file.writes;
    if (file.have < size || file.gap) return false;
    await file.handle.sync();
    const actual = await sha256File(file.partial);
    if (actual.sha256 !== sha256 || actual.size !== size) {
      await this.restartPull(file);
      throw new Error("Checksum mismatch after download");
    }
    await file.handle.close();
    file.closed = true;
    return true;
  }

  private async restartPull(file: PullFile): Promise<void> {
    await file.writes;
    await file.handle.truncate(0);
    file.have = 0;
    file.expected = null;
  }

  private start(
    direction: TransferDirection,
    params: { deviceKey: string; localPath: string; remotePath: string },
    size: number,
  ): ActiveTransfer {
    const now = Date.now();
    const view: TransferView = {
      transferId: `xfr_${randomBytes(9).toString("base64url")}`,
      deviceKey: params.deviceKey,
      direction,
      localPath: params.localPath,
      remotePath: params.remotePath,
      size,
      bytesDone: 0,
      state: "running",
      error: null,
      resumes: 0,
      startedAtMs: now,
      updatedAtMs: now,
    };
    const entry: ActiveTransfer = {
      view,
      cancelled: false,
      wake: () => {},
      ackOffset: 0,
      pullDone: false,
    };
    this.active.set(view.transferId, entry);
    this.deps.changed({ ...view });
    return entry;
  }

  private async link(entry: ActiveTransfer, deviceId: string): Promise<DeviceLink> {
    const link = await this.deps.waitForLink(deviceId, this.deps.maxWaitForDeviceMs ?? 120_000);
    if (entry.view.state === "waiting") {
      entry.view.state = "running";
      entry.view.resumes += 1;
      this.emit(entry, true);
    }
    return link;
  }

  private waiting(entry: ActiveTransfer): void {
    if (entry.view.state === "waiting") return;
    entry.view.state = "waiting";
    this.deps.logger.info({ transferId: entry.view.transferId }, "remote_device_transfer_waiting");
    this.emit(entry, true);
  }

  private check(entry: ActiveTransfer): void {
    if (entry.cancelled) throw new Error("Transfer cancelled");
  }

  private waitWake(entry: ActiveTransfer, timeoutMs: number): Promise<void> {
    const sleep = wakeableSleep(timeoutMs);
    entry.wake = sleep.wake;
    return sleep.promise;
  }

  private progress(entry: ActiveTransfer, bytesDone: number): void {
    entry.view.bytesDone = bytesDone;
    this.emit(entry, false);
  }

  private emit(entry: ActiveTransfer, force: boolean): void {
    const now = Date.now();
    entry.view.updatedAtMs = now;
    if (!force && now - (this.lastEmit.get(entry.view.transferId) ?? 0) < 250) return;
    this.lastEmit.set(entry.view.transferId, now);
    this.deps.changed({ ...entry.view });
  }

  private finish(entry: ActiveTransfer, state: TransferState, error: string | null): TransferView {
    entry.view.state = state;
    entry.view.error = error;
    this.active.delete(entry.view.transferId);
    this.lastEmit.delete(entry.view.transferId);
    this.recent.unshift({ ...entry.view });
    if (this.recent.length > 100) this.recent.length = 100;
    this.emit(entry, true);
    this.deps.logger.info(
      {
        transferId: entry.view.transferId,
        direction: entry.view.direction,
        state,
        size: entry.view.size,
        resumes: entry.view.resumes,
        ...(error ? { error } : {}),
      },
      "remote_device_transfer_finished",
    );
    return { ...entry.view };
  }
}
