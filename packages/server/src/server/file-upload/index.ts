import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { appendFile, lstat, mkdir, open, realpath, rm, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";

import {
  FileTransferOpcode,
  type FileTransferFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import { getErrorMessage } from "@jagentdesk/protocol/error-utils";
import type { UploadedFileAttachment, UploadedImage } from "@jagentdesk/protocol/messages";
import type { FileUploadRequest, FileUploadResponse } from "../messages.js";

export const MAX_UPLOADED_IMAGE_BYTES = 50 * 1024 * 1024;
const READ_UPLOAD_OPEN_FLAGS =
  process.platform === "win32" ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW;

export interface ResolvedUploadedImageFile {
  bytes: Buffer;
  resolvedPath: string;
  size: number;
}

/**
 * Reads an uploaded image from disk after proving its canonical realpath is strictly
 * inside `join(jagentdeskHome, "uploads")` and that the opened target is a bounded regular file.
 */
export async function readUploadedImageFile(input: {
  jagentdeskHome: string;
  uploadedImage: UploadedImage;
}): Promise<ResolvedUploadedImageFile> {
  const uploadsRootPath = join(input.jagentdeskHome, "uploads");
  let uploadsRoot: string;
  try {
    uploadsRoot = await realpath(uploadsRootPath);
  } catch {
    throw new Error("Uploaded image path is outside the uploads directory.");
  }

  const candidatePath = input.uploadedImage.path.trim();
  if (!candidatePath) {
    throw new Error("Uploaded image path is outside the uploads directory.");
  }

  let resolvedPath: string;
  try {
    resolvedPath = await realpath(candidatePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new Error(`Uploaded image not found: ${input.uploadedImage.fileName}`, {
        cause: error,
      });
    }
    throw error;
  }

  const rel = relative(uploadsRoot, resolvedPath);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Uploaded image path is outside the uploads directory.");
  }

  const handle = await open(resolvedPath, READ_UPLOAD_OPEN_FLAGS);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw new Error("Uploaded image path is not a regular file.");
    }
    if (stats.size > MAX_UPLOADED_IMAGE_BYTES) {
      throw new Error(
        `Uploaded image exceeds the ${MAX_UPLOADED_IMAGE_BYTES} byte limit (${stats.size} bytes).`,
      );
    }
    const bytes = await handle.readFile();
    return { bytes, resolvedPath, size: bytes.byteLength };
  } finally {
    await handle.close();
  }
}

/** Saves an image a client sent inline, so records can name the file instead of its bytes. */
export async function writeUploadedImage(input: {
  jagentdeskHome: string;
  data: string;
  mimeType: string;
}): Promise<UploadedFileAttachment & { role: "image" }> {
  const bytes = Buffer.from(input.data, "base64");
  const id = `upload_${randomUUID()}`;
  const subtype = input.mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin";
  const fileName = `image.${subtype}`;
  const directory = join(input.jagentdeskHome, "uploads", id);
  const path = join(directory, fileName);
  await mkdir(directory, { recursive: true });
  await writeFile(path, bytes);
  return {
    type: "uploaded_file",
    role: "image",
    id,
    fileName,
    mimeType: input.mimeType,
    size: bytes.byteLength,
    path,
  };
}

interface FileUploadStoreOptions {
  jagentdeskHome: string;
  staleUploadTimeoutMs?: number;
}

interface PendingUpload {
  requestId: string;
  id: string;
  attempt: number;
  fileName: string;
  mimeType: string;
  size: number;
  path: string;
  receivedBytes: number;
  started: boolean;
  staleTimeout: ReturnType<typeof setTimeout>;
  queue: Promise<void>;
}

/**
 * Frames that arrived before their `file.upload.request`. `ws` emits every frame of one TCP read
 * synchronously, and a binary frame reaches this store at once while the JSON request still waits
 * on the session's async dispatch, so on a fast local socket (the desktop app) the file begin and
 * first chunks beat the request. They wait here, bounded in time and bytes.
 */
interface EarlyFrames {
  frames: {
    frame: FileTransferFrame;
    resolve: (result: Promise<FileUploadResponse | null> | null) => void;
  }[];
  bytes: number;
  timeout: ReturnType<typeof setTimeout>;
}

const EARLY_FRAME_WAIT_MS = 10_000;
const EARLY_FRAME_MAX_BYTES = 64 * 1024 * 1024;

export class FileUploadStore {
  private static readonly defaultStaleUploadTimeoutMs = 10 * 60 * 1000;

  private readonly jagentdeskHome: string;
  private readonly staleUploadTimeoutMs: number;
  private readonly pending = new Map<string, PendingUpload>();
  private readonly early = new Map<string, EarlyFrames>();
  private earlyBytes = 0;

  constructor(options: FileUploadStoreOptions) {
    this.jagentdeskHome = options.jagentdeskHome;
    this.staleUploadTimeoutMs =
      options.staleUploadTimeoutMs ?? FileUploadStore.defaultStaleUploadTimeoutMs;
  }

  beginUpload(request: FileUploadRequest): void {
    const existingUpload = this.pending.get(request.requestId);
    if (existingUpload) {
      this.clearPendingUpload(existingUpload);
      void existingUpload.queue.then(() => this.removeUploadDirectory(existingUpload));
    }

    const fileName = sanitizeFileName(request.fileName);
    const attempt = existingUpload ? existingUpload.attempt + 1 : 1;
    const id = buildUploadId(request.requestId, attempt);
    const uploadDir = join(this.jagentdeskHome, "uploads", id);
    const upload: PendingUpload = {
      requestId: request.requestId,
      id,
      attempt,
      fileName,
      mimeType: request.mimeType,
      size: request.size,
      path: join(uploadDir, fileName),
      receivedBytes: 0,
      started: false,
      staleTimeout: this.createStaleUploadTimeout(request.requestId),
      queue: Promise.resolve(),
    };
    this.pending.set(request.requestId, upload);
    this.releaseEarlyFrames(request.requestId, upload);
  }

  receiveFrame(frame: FileTransferFrame): Promise<FileUploadResponse | null> {
    const upload = this.pending.get(frame.requestId);
    if (!upload) {
      return this.holdEarlyFrame(frame);
    }
    return this.enqueueFrame(upload, frame);
  }

  private enqueueFrame(
    upload: PendingUpload,
    frame: FileTransferFrame,
  ): Promise<FileUploadResponse | null> {
    this.refreshStaleUploadTimeout(upload);

    const operation = upload.queue.then(() => this.applyFrame(upload, frame));
    upload.queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  private holdEarlyFrame(frame: FileTransferFrame): Promise<FileUploadResponse | null> {
    const bytes = frame.opcode === FileTransferOpcode.FileChunk ? frame.payload.byteLength : 0;
    if (this.earlyBytes + bytes > EARLY_FRAME_MAX_BYTES) {
      return Promise.resolve(null);
    }
    let entry = this.early.get(frame.requestId);
    if (!entry) {
      const requestId = frame.requestId;
      const timeout = setTimeout(
        () => this.releaseEarlyFrames(requestId, null),
        EARLY_FRAME_WAIT_MS,
      );
      timeout.unref?.();
      entry = { frames: [], bytes: 0, timeout };
      this.early.set(requestId, entry);
    }
    entry.bytes += bytes;
    this.earlyBytes += bytes;
    const held = entry;
    return new Promise((resolve) => {
      held.frames.push({ frame, resolve });
    });
  }

  /** Queues held frames behind the new upload in arrival order, or drops them (no request came). */
  private releaseEarlyFrames(requestId: string, upload: PendingUpload | null): void {
    const entry = this.early.get(requestId);
    if (!entry) {
      return;
    }
    this.early.delete(requestId);
    clearTimeout(entry.timeout);
    this.earlyBytes -= entry.bytes;
    for (const { frame, resolve } of entry.frames) {
      resolve(upload ? this.enqueueFrame(upload, frame) : null);
    }
  }

  private async applyFrame(
    upload: PendingUpload,
    frame: FileTransferFrame,
  ): Promise<FileUploadResponse | null> {
    if (this.pending.get(upload.requestId) !== upload) {
      return null;
    }

    try {
      if (frame.opcode === FileTransferOpcode.FileBegin) {
        await this.startWriting(upload);
        return null;
      }
      if (frame.opcode === FileTransferOpcode.FileChunk) {
        await this.writeChunk(upload, frame.payload);
        return null;
      }
      return await this.completeUpload(upload);
    } catch (error) {
      await this.removeFailedUpload(upload);
      return buildUploadResponse(upload, getErrorMessage(error));
    }
  }

  private async startWriting(upload: PendingUpload): Promise<void> {
    if (upload.started) throw new Error("Upload begin frame repeated.");
    await mkdir(join(this.jagentdeskHome, "uploads", upload.id), { recursive: true });
    await writeFile(upload.path, new Uint8Array());
    upload.started = true;
  }

  private async writeChunk(upload: PendingUpload, bytes: Uint8Array): Promise<void> {
    if (!upload.started) {
      throw new Error("Upload chunks arrived before file begin.");
    }
    const nextReceivedBytes = upload.receivedBytes + bytes.byteLength;
    if (nextReceivedBytes > upload.size) {
      throw new Error(
        `Upload exceeded declared size: expected ${upload.size}, received ${nextReceivedBytes}.`,
      );
    }
    await appendFile(upload.path, bytes);
    upload.receivedBytes += bytes.byteLength;
  }

  private async completeUpload(upload: PendingUpload): Promise<FileUploadResponse> {
    if (!upload.started) throw new Error("Upload ended before file begin.");
    this.clearPendingUpload(upload);
    if (upload.receivedBytes !== upload.size) {
      await this.removeUploadDirectory(upload);
      return buildUploadResponse(
        upload,
        `Upload size mismatch: expected ${upload.size}, received ${upload.receivedBytes}.`,
      );
    }
    await assertUploadedFileMatches(upload);
    return buildUploadResponse(upload, null);
  }

  private createStaleUploadTimeout(requestId: string): ReturnType<typeof setTimeout> {
    const timeout = setTimeout(() => {
      this.expireStaleUpload(requestId);
    }, this.staleUploadTimeoutMs);
    timeout.unref?.();
    return timeout;
  }

  private refreshStaleUploadTimeout(upload: PendingUpload): void {
    clearTimeout(upload.staleTimeout);
    upload.staleTimeout = this.createStaleUploadTimeout(upload.requestId);
  }

  private expireStaleUpload(requestId: string): void {
    const upload = this.pending.get(requestId);
    if (!upload) {
      return;
    }
    this.clearPendingUpload(upload);
    const cleanup = upload.queue.then(
      () => this.removeUploadDirectory(upload),
      () => this.removeUploadDirectory(upload),
    );
    upload.queue = cleanup.then(
      () => undefined,
      () => undefined,
    );
  }

  private clearPendingUpload(upload: PendingUpload): void {
    clearTimeout(upload.staleTimeout);
    if (this.pending.get(upload.requestId) === upload) {
      this.pending.delete(upload.requestId);
    }
  }

  private async removeFailedUpload(upload: PendingUpload): Promise<void> {
    this.clearPendingUpload(upload);
    await this.removeUploadDirectory(upload);
  }

  private async removeUploadDirectory(upload: PendingUpload): Promise<void> {
    await rm(join(this.jagentdeskHome, "uploads", upload.id), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
}

function buildUploadResponse(upload: PendingUpload, error: string | null): FileUploadResponse {
  return {
    type: "file.upload.response",
    payload: {
      requestId: upload.requestId,
      file: error
        ? null
        : {
            type: "uploaded_file",
            id: upload.id,
            fileName: upload.fileName,
            mimeType: upload.mimeType,
            size: upload.size,
            path: upload.path,
          },
      error,
    },
  };
}

function sanitizeUploadId(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
}

function buildUploadId(requestId: string, attempt: number): string {
  const baseId = `upload_${sanitizeUploadId(requestId)}`;
  return attempt === 1 ? baseId : `${baseId}_${attempt}`;
}

// lstat, not stat: the receipt must describe the path itself, not whatever a link points to.
async function assertUploadedFileMatches(upload: PendingUpload): Promise<void> {
  const stats = await lstat(upload.path).catch(() => null);
  if (!stats) throw new Error("Uploaded file is missing on disk.");
  if (!stats.isFile()) throw new Error("Uploaded file is not a regular file.");
  if (stats.size !== upload.size) {
    throw new Error(
      `Uploaded file size mismatch: expected ${upload.size}, found ${stats.size} on disk.`,
    );
  }
}

// Most file systems cap a single file name at 255 bytes.
const MAX_FILE_NAME_BYTES = 255;

// Keeps the client's file name, replacing only what cannot appear in a single
// file name on Linux, macOS, or Windows.
function sanitizeFileName(value: string): string {
  const name = basename(value)
    .replace(/[\p{Cc}\\/:*?"<>|]/gu, "_")
    .trim();
  return fitFileNameLength(name.length > 0 && name !== "." && name !== ".." ? name : "upload");
}

function fitFileNameLength(name: string): string {
  if (Buffer.byteLength(name) <= MAX_FILE_NAME_BYTES) return name;
  const extension = extname(name);
  const keptExtension = Buffer.byteLength(extension) < MAX_FILE_NAME_BYTES ? extension : "";
  let stem = "";
  for (const char of name.slice(0, name.length - keptExtension.length)) {
    if (Buffer.byteLength(stem + char + keptExtension) > MAX_FILE_NAME_BYTES) break;
    stem += char;
  }
  return stem + keptExtension;
}
