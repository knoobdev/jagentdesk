import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import type { FigcraftStatus, FigcraftWebFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { execCommand } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  FIGCRAFT_CLI_ASSETS,
  FIGCRAFT_RELEASE_BASE_URL,
  FIGCRAFT_RELEASE_URL_ENV,
  FIGCRAFT_VERSION,
  FIGCRAFT_WEB_ASSET,
  FIGCRAFT_WEB_ROOT,
  figcraftPlatformKey,
  type FigcraftAsset,
} from "./release.js";

// Downloads the pinned FigCraft release into the daemon data dir (spec 48.1, ADR-0086 §1):
// `<home>/builtin-plugins/figcraft/<version>/{cli,web}`. Each archive is hashed while it streams
// to disk and compared with the pinned SHA-256 before anything is extracted; a mismatch removes
// the download and installs nothing. Extraction goes to a staging folder renamed into place, so
// a half-written install never looks ready. `installed.json` marks a finished install.

export class FigcraftInstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigcraftInstallError";
  }
}

export interface FigcraftInstallerOptions {
  /** `<home>/builtin-plugins/figcraft`. */
  rootDir: string;
  platform?: string;
  arch?: string;
  /** Overrides the pinned assets (tests change one byte of a hash). */
  cliAssets?: Readonly<Record<string, FigcraftAsset>>;
  webAsset?: FigcraftAsset;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (status: FigcraftStatus) => void;
}

interface InstalledMarker {
  version: string;
  cliSha256: string;
  webSha256: string;
  binary: string;
  webFiles: FigcraftWebFile[];
}

export class FigcraftInstaller {
  readonly version = FIGCRAFT_VERSION;
  readonly os: string;
  readonly arch: string;
  private readonly cliAsset: FigcraftAsset | null;
  private readonly webAsset: FigcraftAsset;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private status: FigcraftStatus;
  private installing: Promise<FigcraftStatus> | null = null;
  private marker: InstalledMarker | null = null;

  constructor(private readonly options: FigcraftInstallerOptions) {
    this.os = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.cliAsset =
      (options.cliAssets ?? FIGCRAFT_CLI_ASSETS)[figcraftPlatformKey(this.os, this.arch)] ?? null;
    this.webAsset = options.webAsset ?? FIGCRAFT_WEB_ASSET;
    this.baseUrl = (
      options.baseUrl ??
      process.env[FIGCRAFT_RELEASE_URL_ENV] ??
      FIGCRAFT_RELEASE_BASE_URL
    ).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.status = this.makeStatus(this.cliAsset ? "idle" : "unsupported");
  }

  get versionDir(): string {
    return path.join(this.options.rootDir, this.version);
  }

  get designsDir(): string {
    return path.join(this.options.rootDir, "Designs");
  }

  get webDir(): string {
    return path.join(this.versionDir, "web", FIGCRAFT_WEB_ROOT);
  }

  /** Absolute path of `figcraft-cli`, once installed. */
  binaryPath(): string | null {
    return this.marker ? path.join(this.versionDir, "cli", this.marker.binary) : null;
  }

  current(): FigcraftStatus {
    return this.status;
  }

  private makeStatus(
    state: string,
    patch: Partial<Omit<FigcraftStatus, "state">> = {},
  ): FigcraftStatus {
    return {
      state,
      version: this.version,
      os: this.os,
      arch: this.arch,
      receivedBytes: null,
      totalBytes: null,
      error: null,
      webFiles: this.marker?.webFiles ?? [],
      designsDir: this.designsDir,
      ...patch,
    };
  }

  private publish(status: FigcraftStatus): FigcraftStatus {
    this.status = status;
    this.options.onProgress?.(status);
    return status;
  }

  /** Reads a finished install; true when the pinned version is ready on disk. */
  async loadInstalled(): Promise<boolean> {
    if (!this.cliAsset) return false;
    try {
      const marker = JSON.parse(
        await readFile(path.join(this.versionDir, "installed.json"), "utf8"),
      ) as InstalledMarker;
      if (
        marker.version !== this.version ||
        marker.cliSha256 !== this.cliAsset.sha256 ||
        marker.webSha256 !== this.webAsset.sha256 ||
        !existsSync(path.join(this.versionDir, "cli", marker.binary))
      )
        return false;
      this.marker = marker;
      this.publish(this.makeStatus("ready"));
      return true;
    } catch {
      return false;
    }
  }

  /** Installs once; concurrent callers share the attempt. A failure can be retried. */
  ensureInstalled(): Promise<FigcraftStatus> {
    if (this.status.state === "ready" || this.status.state === "unsupported")
      return Promise.resolve(this.status);
    if (!this.installing) {
      this.installing = this.install().finally(() => {
        this.installing = null;
      });
    }
    return this.installing;
  }

  private async install(): Promise<FigcraftStatus> {
    if (await this.loadInstalled()) return this.status;
    const cli = this.cliAsset;
    if (!cli?.binary) return this.publish(this.makeStatus("unsupported"));
    const downloads = path.join(this.options.rootDir, "downloads");
    const staging = path.join(this.options.rootDir, `staging-${randomBytes(6).toString("hex")}`);
    try {
      await mkdir(downloads, { recursive: true });
      await mkdir(this.designsDir, { recursive: true });
      const cliArchive = await this.download(cli, downloads);
      const webArchive = await this.download(this.webAsset, downloads);
      this.publish(this.makeStatus("verifying"));
      await mkdir(path.join(staging, "cli"), { recursive: true });
      await mkdir(path.join(staging, "web"), { recursive: true });
      await extract(cliArchive, path.join(staging, "cli"), this.os);
      await extract(webArchive, path.join(staging, "web"), this.os);
      const binary = path.join(staging, "cli", cli.binary);
      if (!existsSync(binary))
        throw new FigcraftInstallError(`The archive has no ${path.basename(cli.binary)}.`);
      if (this.os !== "win32") await chmod(binary, 0o755);
      const webFiles = await listWebFiles(path.join(staging, "web", FIGCRAFT_WEB_ROOT));
      const marker: InstalledMarker = {
        version: this.version,
        cliSha256: cli.sha256,
        webSha256: this.webAsset.sha256,
        binary: cli.binary,
        webFiles,
      };
      await writeFile(path.join(staging, "installed.json"), JSON.stringify(marker, null, 2));
      await rm(this.versionDir, { recursive: true, force: true });
      await rename(staging, this.versionDir);
      await rm(downloads, { recursive: true, force: true });
      this.marker = marker;
      return this.publish(this.makeStatus("ready"));
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      const reason = error instanceof Error ? error.message : String(error);
      return this.publish(this.makeStatus("failed", { error: reason }));
    }
  }

  /** Streams one asset to disk, hashing as it goes; a wrong hash deletes it and throws. */
  private async download(asset: FigcraftAsset, dir: string): Promise<string> {
    const target = path.join(dir, asset.file);
    const url = `${this.baseUrl}/${asset.file}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { redirect: "follow" });
    } catch (error) {
      throw new FigcraftInstallError(
        `Could not download ${asset.file}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new FigcraftInstallError(`Could not download ${asset.file}: HTTP ${response.status}`);
    }
    const total = Number(response.headers.get("content-length")) || null;
    const hash = createHash("sha256");
    const out = createWriteStream(target);
    let received = 0;
    let lastPublished = 0;
    this.publish(this.makeStatus("downloading", { receivedBytes: 0, totalBytes: total }));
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
          this.publish(
            this.makeStatus("downloading", { receivedBytes: received, totalBytes: total }),
          );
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
      throw new FigcraftInstallError(
        `${asset.file} does not match the pinned SHA-256 (expected ${asset.sha256}, got ${digest}).`,
      );
    }
    return target;
  }
}

async function extract(archive: string, into: string, os: string): Promise<void> {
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
      throw new FigcraftInstallError(`Unsafe path in archive: ${name}`);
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
    throw new FigcraftInstallError(
      `Could not extract the archive: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Every file of the web build the editor page loads, with its size and hash. */
async function listWebFiles(root: string): Promise<FigcraftWebFile[]> {
  const files: FigcraftWebFile[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!/\.(html|js|wasm)$/.test(entry.name)) continue;
      const bytes = await readFile(full);
      files.push({
        name: path.relative(root, full).split(path.sep).join("/"),
        size: (await stat(full)).size,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  }
  await walk(root);
  return files.sort((a, b) => a.name.localeCompare(b.name));
}
