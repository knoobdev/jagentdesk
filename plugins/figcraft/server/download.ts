import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { execCommand } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// Pinned downloads for the FigCraft built-in (FigCraft itself, spec 48.1; the Codex MCP transport,
// ADR-0086 §2b). An asset streams to disk while it is hashed; a SHA-256 different from the pinned
// one deletes it and installs nothing. Archives extract with bsdtar (macOS, Windows 10+) or, for
// zip on Linux, in process with path checks.

export class PinnedDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PinnedDownloadError";
  }
}

export interface PinnedAsset {
  file: string;
  sha256: string;
}

export async function downloadVerified(input: {
  asset: PinnedAsset;
  baseUrl: string;
  dir: string;
  fetchImpl: typeof fetch;
  onProgress: (received: number, total: number | null) => void;
}): Promise<string> {
  const { asset } = input;
  const target = path.join(input.dir, asset.file);
  let response: Response;
  try {
    response = await input.fetchImpl(`${input.baseUrl}/${asset.file}`, { redirect: "follow" });
  } catch (error) {
    throw new PinnedDownloadError(
      `Could not download ${asset.file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new PinnedDownloadError(`Could not download ${asset.file}: HTTP ${response.status}`);
  }
  const total = Number(response.headers.get("content-length")) || null;
  const hash = createHash("sha256");
  const out = createWriteStream(target);
  let received = 0;
  let lastPublished = 0;
  input.onProgress(0, total);
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.byteLength;
      if (!out.write(value))
        await new Promise<void>((resolve) => out.once("drain", () => resolve()));
      if (received - lastPublished > 1_000_000) {
        lastPublished = received;
        input.onProgress(received, total);
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      out.once("error", reject);
      out.end(resolve);
    });
  }
  const digest = hash.digest("hex");
  if (digest !== asset.sha256) {
    await rm(target, { force: true });
    throw new PinnedDownloadError(
      `${asset.file} does not match the pinned SHA-256 (expected ${asset.sha256}, got ${digest}).`,
    );
  }
  return target;
}

export async function extract(archive: string, into: string, os: string): Promise<void> {
  if (archive.endsWith(".tar.gz")) {
    await runTar(["-xzf", archive, "-C", into]);
    return;
  }
  // bsdtar (macOS, Windows 10+) reads zip; GNU tar does not, so Linux unzips in process.
  if (os === "darwin" || os === "win32") {
    await runTar(["-xf", archive, "-C", into]);
    return;
  }
  const entries = unzipSync(new Uint8Array(await readFile(archive)));
  for (const [name, bytes] of Object.entries(entries)) {
    const target = path.resolve(into, name);
    if (!target.startsWith(path.resolve(into) + path.sep))
      throw new PinnedDownloadError(`Unsafe path in archive: ${name}`);
    if (name.endsWith("/")) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
}

async function runTar(args: string[]): Promise<void> {
  try {
    await execCommand("tar", args, { maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    throw new PinnedDownloadError(
      `Could not extract the archive: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
