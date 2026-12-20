import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  decodeFileTransferFrame,
  encodeFileTransferFrame,
  FileTransferOpcode,
  type FileTransferFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import type { FileUploadResponse } from "@jagentdesk/protocol/messages";
import { FileUploadStore } from "./index.js";

const tempDirs: string[] = [];

describe("file uploads", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores chunked upload bytes and returns an uploaded-file attachment", async () => {
    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome });

    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-upload",
    });
    await expect(uploads.receiveFrame(uploadBegins("req-upload"))).resolves.toBeNull();
    await expect(uploads.receiveFrame(uploadChunk("req-upload", "hello"))).resolves.toBeNull();
    await expect(uploads.receiveFrame(uploadChunk("req-upload", " world"))).resolves.toBeNull();

    const path = join(jagentdeskHome, "uploads", "upload_req-upload", "notes.txt");
    await expect(uploads.receiveFrame(uploadEnds("req-upload"))).resolves.toEqual({
      type: "file.upload.response",
      payload: {
        requestId: "req-upload",
        file: {
          type: "uploaded_file",
          id: "upload_req-upload",
          fileName: "notes.txt",
          mimeType: "text/plain",
          size: 11,
          path,
        },
        error: null,
      },
    });
    expect(readFileSync(path, "utf8")).toBe("hello world");
  });

  it("keeps the original file name for non-ASCII and punctuated names", async () => {
    const uploads = new FileUploadStore({ jagentdeskHome: makeJAgentDeskHome() });

    for (const fileName of [
      "2026年9月绩效计划表.xlsx",
      "테스트 파일 (1).xlsx",
      "résumé [final] & notes, v2.pdf",
      "cafe\u0301 हिंदी.txt",
    ]) {
      const file = await uploadNamed(uploads, fileName);
      expect(file?.fileName).toBe(fileName);
      expect(basename(file!.path)).toBe(fileName);
      expect(readFileSync(file!.path, "utf8")).toBe("hello world");
    }
  });

  it("replaces path separators, control characters, and characters Windows rejects", async () => {
    const uploads = new FileUploadStore({ jagentdeskHome: makeJAgentDeskHome() });

    await expect(uploadNamed(uploads, "../../etc/passwd")).resolves.toMatchObject({
      fileName: "passwd",
    });
    const backslashed = await uploadNamed(uploads, "dir\\name.txt");
    expect(backslashed?.fileName).not.toContain("\\");
    expect(backslashed?.fileName).toMatch(/name\.txt$/);
    await expect(uploadNamed(uploads, 'a<b>:"c|?*.txt')).resolves.toMatchObject({
      fileName: "a_b___c___.txt",
    });
    await expect(uploadNamed(uploads, "line\nbreak.txt")).resolves.toMatchObject({
      fileName: "line_break.txt",
    });
  });

  it("shortens a long non-ASCII name to the file system limit and keeps its extension", async () => {
    const uploads = new FileUploadStore({ jagentdeskHome: makeJAgentDeskHome() });

    const file = await uploadNamed(uploads, `${"绩".repeat(100)}.xlsx`);

    expect(file?.fileName).toBe(`${"绩".repeat(83)}.xlsx`);
    expect(Buffer.byteLength(file!.fileName)).toBeLessThanOrEqual(255);
    expect(readFileSync(file!.path, "utf8")).toBe("hello world");
  });

  it("rejects chunks beyond the declared size and removes the partial file", async () => {
    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome });

    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 5,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-overflow",
    });
    await expect(uploads.receiveFrame(uploadBegins("req-overflow"))).resolves.toBeNull();

    const uploadDir = join(jagentdeskHome, "uploads", "upload_req-overflow");
    const path = join(uploadDir, "notes.txt");
    await expect(uploads.receiveFrame(uploadChunk("req-overflow", "hello!"))).resolves.toEqual({
      type: "file.upload.response",
      payload: {
        requestId: "req-overflow",
        file: null,
        error: "Upload exceeded declared size: expected 5, received 6.",
      },
    });
    expect(existsSync(path)).toBe(false);
    expect(existsSync(uploadDir)).toBe(false);
  });

  it("preserves chunk order when frames arrive before earlier disk writes finish", async () => {
    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome });

    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-queued",
    });

    const results = await Promise.all([
      uploads.receiveFrame(uploadBegins("req-queued")),
      uploads.receiveFrame(uploadChunk("req-queued", "hello")),
      uploads.receiveFrame(uploadChunk("req-queued", " world")),
      uploads.receiveFrame(uploadEnds("req-queued")),
    ]);

    expect(results.slice(0, 3)).toEqual([null, null, null]);
    expect(results[3]?.payload.error).toBeNull();
    expect(
      readFileSync(join(jagentdeskHome, "uploads", "upload_req-queued", "notes.txt"), "utf8"),
    ).toBe("hello world");
  });

  // On a fast local socket the binary frames of one TCP read are handled before the JSON
  // `file.upload.request` that preceded them reaches the store (the desktop app's case).
  it("keeps frames that arrive before their upload request and applies them in order", async () => {
    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome });

    const early = [
      uploads.receiveFrame(uploadBegins("req-early")),
      uploads.receiveFrame(uploadChunk("req-early", "hello")),
      uploads.receiveFrame(uploadChunk("req-early", " world")),
    ];
    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-early",
    });
    const ended = uploads.receiveFrame(uploadEnds("req-early"));

    await expect(Promise.all(early)).resolves.toEqual([null, null, null]);
    expect((await ended)?.payload.error).toBeNull();
    expect(
      readFileSync(join(jagentdeskHome, "uploads", "upload_req-early", "notes.txt"), "utf8"),
    ).toBe("hello world");
  });

  it("drops early frames whose upload request never comes", async () => {
    vi.useFakeTimers();
    const uploads = new FileUploadStore({ jagentdeskHome: makeJAgentDeskHome() });

    const orphan = uploads.receiveFrame(uploadBegins("req-orphan"));
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(orphan).resolves.toBeNull();
  });

  it("replaces duplicate upload starts without letting the old stale timeout evict the replacement", async () => {
    vi.useFakeTimers();

    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome, staleUploadTimeoutMs: 50 });

    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "old.txt",
      mimeType: "text/plain",
      size: 3,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-duplicate",
    });
    await expect(uploads.receiveFrame(uploadBegins("req-duplicate"))).resolves.toBeNull();
    await expect(uploads.receiveFrame(uploadChunk("req-duplicate", "old"))).resolves.toBeNull();

    await vi.advanceTimersByTimeAsync(25);
    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "new.txt",
      mimeType: "text/plain",
      size: 3,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-duplicate",
    });
    await vi.advanceTimersByTimeAsync(30);

    const path = join(jagentdeskHome, "uploads", "upload_req-duplicate_2", "new.txt");
    await expect(uploads.receiveFrame(uploadBegins("req-duplicate"))).resolves.toBeNull();
    await expect(uploads.receiveFrame(uploadChunk("req-duplicate", "new"))).resolves.toBeNull();
    await expect(uploads.receiveFrame(uploadEnds("req-duplicate"))).resolves.toEqual({
      type: "file.upload.response",
      payload: {
        requestId: "req-duplicate",
        file: {
          type: "uploaded_file",
          id: "upload_req-duplicate_2",
          fileName: "new.txt",
          mimeType: "text/plain",
          size: 3,
          path,
        },
        error: null,
      },
    });
    expect(readFileSync(path, "utf8")).toBe("new");
  });

  it("keeps an active upload alive beyond the initial stale timeout", async () => {
    vi.useFakeTimers();

    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome, staleUploadTimeoutMs: 50 });

    uploads.beginUpload({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-slow-active",
    });

    await vi.advanceTimersByTimeAsync(25);
    await expect(uploads.receiveFrame(uploadBegins("req-slow-active"))).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(30);
    await expect(uploads.receiveFrame(uploadChunk("req-slow-active", "hello"))).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(30);
    await expect(
      uploads.receiveFrame(uploadChunk("req-slow-active", " world")),
    ).resolves.toBeNull();

    const path = join(jagentdeskHome, "uploads", "upload_req-slow-active", "notes.txt");
    await expect(uploads.receiveFrame(uploadEnds("req-slow-active"))).resolves.toEqual({
      type: "file.upload.response",
      payload: {
        requestId: "req-slow-active",
        file: {
          type: "uploaded_file",
          id: "upload_req-slow-active",
          fileName: "notes.txt",
          mimeType: "text/plain",
          size: 11,
          path,
        },
        error: null,
      },
    });
    expect(readFileSync(path, "utf8")).toBe("hello world");
  });

  it("rejects a repeated begin after data and removes the upload", async () => {
    vi.useFakeTimers();
    const { jagentdeskHome, uploads } = setupUpload("t1");
    await uploads.receiveFrame(uploadBegins("t1"));
    await uploads.receiveFrame(uploadChunk("t1", "abc"));
    const path = uploadedPathFor(jagentdeskHome, "t1");
    const repeated = await uploads.receiveFrame(uploadBegins("t1"));
    const lateChunk = uploads.receiveFrame(uploadChunk("t1", "d"));
    const lateEnd = uploads.receiveFrame(uploadEnds("t1"));
    await releaseHeldFrames();
    expect(repeated?.payload).toMatchObject({ file: null, error: "Upload begin frame repeated." });
    await expect(lateChunk).resolves.toBeNull();
    await expect(lateEnd).resolves.toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(existsSync(dirname(path))).toBe(false);
  });

  it("rejects a repeated begin before any data", async () => {
    vi.useFakeTimers();
    const { jagentdeskHome, uploads } = setupUpload("t2");
    await uploads.receiveFrame(uploadBegins("t2"));
    const repeated = await uploads.receiveFrame(uploadBegins("t2"));
    const chunk = uploads.receiveFrame(uploadChunk("t2", "abc"));
    const end = uploads.receiveFrame(uploadEnds("t2"));
    await releaseHeldFrames();
    expect(repeated?.payload).toMatchObject({ file: null, error: "Upload begin frame repeated." });
    await expect(chunk).resolves.toBeNull();
    await expect(end).resolves.toBeNull();
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects a repeated begin sent without awaiting earlier frames", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t3");
    const results = await Promise.all([
      uploads.receiveFrame(uploadBegins("t3")),
      uploads.receiveFrame(uploadChunk("t3", "abc")),
      uploads.receiveFrame(uploadBegins("t3")),
      uploads.receiveFrame(uploadEnds("t3")),
    ]);
    expect(results[2]?.payload).toMatchObject({ file: null, error: "Upload begin frame repeated." });
    expect(results[3]).toBeNull();
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects end without begin for a zero-byte upload", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t4", 0);
    const ended = await uploads.receiveFrame(uploadEnds("t4"));
    expect(ended?.payload).toMatchObject({ file: null, error: "Upload ended before file begin." });
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects end without begin for a non-empty upload", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t5");
    const ended = await uploads.receiveFrame(uploadEnds("t5"));
    expect(ended?.payload).toMatchObject({ file: null, error: "Upload ended before file begin." });
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects an upload whose file was deleted before end", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t6");
    await uploads.receiveFrame(uploadBegins("t6"));
    await uploads.receiveFrame(uploadChunk("t6", "abc"));
    rmSync(uploadedPathFor(jagentdeskHome, "t6"));
    const ended = await uploads.receiveFrame(uploadEnds("t6"));
    expect(ended?.payload.error).toContain("missing on disk");
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects an upload whose file was truncated before end", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t7");
    await uploads.receiveFrame(uploadBegins("t7"));
    await uploads.receiveFrame(uploadChunk("t7", "abc"));
    truncateSync(uploadedPathFor(jagentdeskHome, "t7"), 1);
    const ended = await uploads.receiveFrame(uploadEnds("t7"));
    expect(ended?.payload.error).toContain("found 1 on disk");
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects an upload whose file grew before end", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t8");
    await uploads.receiveFrame(uploadBegins("t8"));
    await uploads.receiveFrame(uploadChunk("t8", "abc"));
    appendFileSync(uploadedPathFor(jagentdeskHome, "t8"), "d");
    const ended = await uploads.receiveFrame(uploadEnds("t8"));
    expect(ended?.payload.error).toContain("found 4 on disk");
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects an upload whose file was replaced by a directory", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t9");
    await uploads.receiveFrame(uploadBegins("t9"));
    await uploads.receiveFrame(uploadChunk("t9", "abc"));
    const path = uploadedPathFor(jagentdeskHome, "t9");
    rmSync(path);
    mkdirSync(path);
    const ended = await uploads.receiveFrame(uploadEnds("t9"));
    expect(ended?.payload.error).toContain("not a regular file");
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "rejects an upload whose file was replaced by a symbolic link",
    async () => {
      const { jagentdeskHome, uploads } = setupUpload("t10");
      const target = join(jagentdeskHome, "outside-target.bin");
      writeFileSync(target, "xyz");
      await uploads.receiveFrame(uploadBegins("t10"));
      await uploads.receiveFrame(uploadChunk("t10", "abc"));
      const path = uploadedPathFor(jagentdeskHome, "t10");
      rmSync(path);
      symlinkSync(target, path);
      expect(lstatSync(path).isSymbolicLink()).toBe(true);
      const ended = await uploads.receiveFrame(uploadEnds("t10"));
      expect(ended?.payload.error).toContain("not a regular file");
      expect(uploadEntries(jagentdeskHome)).toEqual([]);
      expect(existsSync(target)).toBe(true);
      expect(readFileSync(target, "utf8")).toBe("xyz");
    },
  );

  it("rejects an upload that received fewer bytes than declared", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t11");
    await uploads.receiveFrame(uploadBegins("t11"));
    await uploads.receiveFrame(uploadChunk("t11", "ab"));
    const ended = await uploads.receiveFrame(uploadEnds("t11"));
    expect(ended?.payload.error).toContain("Upload size mismatch");
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("rejects chunks that arrive before begin", async () => {
    vi.useFakeTimers();
    const { jagentdeskHome, uploads } = setupUpload("t12");
    const chunk = await uploads.receiveFrame(uploadChunk("t12", "abc"));
    const begin = uploads.receiveFrame(uploadBegins("t12"));
    const end = uploads.receiveFrame(uploadEnds("t12"));
    await releaseHeldFrames();
    expect(chunk?.payload).toMatchObject({
      file: null,
      error: "Upload chunks arrived before file begin.",
    });
    await expect(begin).resolves.toBeNull();
    await expect(end).resolves.toBeNull();
    expect(uploadEntries(jagentdeskHome)).toEqual([]);
  });

  it("ignores chunks and a second end after a completed upload", async () => {
    vi.useFakeTimers();
    const { jagentdeskHome, uploads } = setupUpload("t13");
    await uploads.receiveFrame(uploadBegins("t13"));
    await uploads.receiveFrame(uploadChunk("t13", "abc"));
    const ended = await uploads.receiveFrame(uploadEnds("t13"));
    expect(ended?.payload.file).toMatchObject({ size: 3 });
    const lateChunk = uploads.receiveFrame(uploadChunk("t13", "zzz"));
    const lateEnd = uploads.receiveFrame(uploadEnds("t13"));
    await releaseHeldFrames();
    await expect(lateChunk).resolves.toBeNull();
    await expect(lateEnd).resolves.toBeNull();
    expect(readFileSync(uploadedPathFor(jagentdeskHome, "t13"), "utf8")).toBe("abc");
  });

  it("accepts a zero-byte upload with begin then end", async () => {
    const { jagentdeskHome, uploads } = setupUpload("t14", 0);
    await uploads.receiveFrame(uploadBegins("t14"));
    const ended = await uploads.receiveFrame(uploadEnds("t14"));
    expect(ended?.payload.file).toMatchObject({ size: 0 });
    expect(lstatSync(uploadedPathFor(jagentdeskHome, "t14")).isFile()).toBe(true);
  });

  it("holds the upload invariants for every short frame sequence", async () => {
    vi.useFakeTimers();
    const jagentdeskHome = makeJAgentDeskHome();
    const uploads = new FileUploadStore({ jagentdeskHome });
    const violations: string[] = [];
    let runs = 0;
    for (const size of DECLARED_SIZES) {
      for (const steps of sequencesUpTo(MAX_SEQUENCE_LENGTH)) {
        const requestId = `exhaustive-${runs++}`;
        let arrived = "";
        let chunkCount = 0;
        const responses: {
          error: string | null;
          arrived: string;
          disk: { isFile: boolean; size: number; content: string } | null;
        }[] = [];
        const record = (response: FileUploadResponse | null): void => {
          if (!response) return;
          let disk: { isFile: boolean; size: number; content: string } | null = null;
          if (response.payload.error === null) {
            // Snapshot now: a later "tamper" step may legitimately remove the file.
            try {
              const path = uploadedPathFor(jagentdeskHome, requestId);
              const stats = lstatSync(path);
              disk = {
                isFile: stats.isFile(),
                size: stats.size,
                content: readFileSync(path, "utf8"),
              };
            } catch {
              disk = null;
            }
          }
          responses.push({ error: response.payload.error, arrived, disk });
        };
        uploads.beginUpload({
          type: "file.upload.request",
          fileName: "f.bin",
          mimeType: "text/plain",
          size,
          modifiedAt: "2026-05-02T00:00:00.000Z",
          requestId,
        });
        for (const step of steps) {
          if (step === "begin") {
            record(await settled(uploads.receiveFrame(uploadBegins(requestId))));
          }
          if (step === "chunk") {
            const text = String.fromCharCode(97 + chunkCount++);
            arrived += text;
            record(await settled(uploads.receiveFrame(uploadChunk(requestId, text))));
          }
          if (step === "end") {
            record(await settled(uploads.receiveFrame(uploadEnds(requestId))));
          }
          if (step === "tamper") deleteUploadedFile(jagentdeskHome);
        }
        const prefix = `declared=${size} seq=${steps.join(">") || "<empty>"}: `;
        if (responses.length > 1) {
          violations.push(prefix + `more than one response (${responses.length})`);
        }
        const success = responses.find((entry) => entry.error === null);
        if (success) {
          if (!success.disk) {
            violations.push(prefix + "success response names a missing file");
          } else {
            if (!success.disk.isFile) {
              violations.push(prefix + "success response names a non-regular file");
            }
            if (success.disk.size !== size) {
              violations.push(
                prefix + `success response but disk size ${success.disk.size} != declared ${size}`,
              );
            }
            if (success.disk.content !== success.arrived) {
              violations.push(
                prefix + `success response but content != arrival order "${success.arrived}"`,
              );
            }
          }
        }
        if (responses.some((entry) => entry.error !== null)) {
          const entries = uploadEntries(jagentdeskHome);
          if (entries.length) {
            violations.push(prefix + `error response left uploads residue: ${entries.join(",")}`);
          }
        }
        if (steps.includes("end") && responses.length === 0) {
          violations.push(prefix + "end was sent but no response arrived");
        }
        rmSync(join(jagentdeskHome, "uploads"), { recursive: true, force: true });
      }
    }
    expect(runs).toBe(2730);
    expect({ count: violations.length, first: violations.slice(0, 10) }).toEqual({
      count: 0,
      first: [],
    });
  }, 300_000);
});

let uploadCount = 0;

async function uploadNamed(uploads: FileUploadStore, fileName: string) {
  const requestId = `req-named-${uploadCount++}`;
  uploads.beginUpload({
    type: "file.upload.request",
    fileName,
    mimeType: "text/plain",
    size: 11,
    modifiedAt: "2026-05-02T00:00:00.000Z",
    requestId,
  });
  await uploads.receiveFrame(uploadBegins(requestId));
  await uploads.receiveFrame(uploadChunk(requestId, "hello world"));
  const response = await uploads.receiveFrame(uploadEnds(requestId));
  expect(response?.payload.error).toBeNull();
  return response?.payload.file;
}

function makeJAgentDeskHome(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "file-upload-test-")));
  tempDirs.push(root);
  return root;
}

function uploadedPathFor(jagentdeskHome: string, requestId: string): string {
  return join(jagentdeskHome, "uploads", `upload_${requestId}`, "f.bin");
}

function uploadEntries(jagentdeskHome: string): string[] {
  const root = join(jagentdeskHome, "uploads");
  return existsSync(root) ? readdirSync(root) : [];
}

function setupUpload(
  requestId: string,
  size = 3,
): { jagentdeskHome: string; uploads: FileUploadStore } {
  const jagentdeskHome = makeJAgentDeskHome();
  const uploads = new FileUploadStore({ jagentdeskHome });
  uploads.beginUpload({
    type: "file.upload.request",
    fileName: "f.bin",
    mimeType: "text/plain",
    size,
    modifiedAt: "2026-05-02T00:00:00.000Z",
    requestId,
  });
  return { jagentdeskHome, uploads };
}

// Frames for an upload that is no longer pending are held as early frames for
// EARLY_FRAME_WAIT_MS; advancing past that resolves them null instead of hanging the await.
async function releaseHeldFrames(): Promise<void> {
  await vi.advanceTimersByTimeAsync(11_000);
}

async function settled<T>(promise: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(11_000);
  return promise;
}

function deleteUploadedFile(jagentdeskHome: string): void {
  const root = join(jagentdeskHome, "uploads");
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root)) rmSync(join(root, entry, "f.bin"), { force: true });
}

type Step = "begin" | "chunk" | "end" | "tamper";
const STEPS: Step[] = ["begin", "chunk", "end", "tamper"];
const MAX_SEQUENCE_LENGTH = 5;
const DECLARED_SIZES = [0, 2];
function* sequencesUpTo(maxLength: number): Generator<Step[]> {
  let level: Step[][] = [[]];
  yield [];
  for (let length = 1; length <= maxLength; length++) {
    level = level.flatMap((prefix) => STEPS.map((step) => prefix.concat(step)));
    yield* level;
  }
}

function uploadBegins(requestId: string): FileTransferFrame {
  return decodeUploadFrame(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileBegin,
      requestId,
      metadata: {
        mime: "text/plain",
        size: 11,
        encoding: "binary",
        modifiedAt: "2026-05-02T00:00:00.000Z",
        fileName: "notes.txt",
      },
    }),
  );
}

function uploadChunk(requestId: string, text: string): FileTransferFrame {
  return decodeUploadFrame(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileChunk,
      requestId,
      payload: new TextEncoder().encode(text),
    }),
  );
}

function uploadEnds(requestId: string): FileTransferFrame {
  return decodeUploadFrame(
    encodeFileTransferFrame({
      opcode: FileTransferOpcode.FileEnd,
      requestId,
    }),
  );
}

function decodeUploadFrame(bytes: Uint8Array): FileTransferFrame {
  const frame = decodeFileTransferFrame(bytes);
  if (!frame) {
    throw new Error("Expected file transfer frame");
  }
  return frame;
}
