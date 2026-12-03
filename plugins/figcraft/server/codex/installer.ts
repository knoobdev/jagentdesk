import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { downloadVerified, extract, type PinnedAsset } from "../download.js";

// The Codex the FigCraft built-in uses as its MCP transport (ADR-0086 §2b, spec 48.2b): never a
// provider, never the user's Codex. The plugin downloads this pinned openai/codex release
// (Apache-2.0), checks the SHA-256 copied from the release (each asset downloaded and compared on
// 2026-12-04; they equal GitHub's published digests), and installs it under
// `<home>/builtin-plugins/figcraft/codex/<version>/`. It always runs that binary with its own
// CODEX_HOME, so the user's installed `codex` and `~/.codex` are never used or touched.

export const CODEX_VERSION = "0.173.0";
export const CODEX_TAG = "rust-v0.173.0";
export const CODEX_RELEASE_BASE_URL = `https://github.com/openai/codex/releases/download/${CODEX_TAG}`;
/** Tests point downloads at a local server; the hashes still have to match. */
export const CODEX_RELEASE_URL_ENV = "JAGENTDESK_FIGCRAFT_CODEX_RELEASE_URL";

export interface CodexAsset extends PinnedAsset {
  /** The executable inside the archive. */
  binary: string;
}

/** Per `${process.platform}-${process.arch}`. */
export const CODEX_ASSETS: Readonly<Record<string, CodexAsset>> = {
  "darwin-arm64": {
    file: "codex-aarch64-apple-darwin.tar.gz",
    sha256: "b86f5558ea21fbbbbd17bab6144484ef22988cc9cefb3e58e2d438b463ad949e",
    binary: "codex-aarch64-apple-darwin",
  },
  "darwin-x64": {
    file: "codex-x86_64-apple-darwin.tar.gz",
    sha256: "3e12f3da9e9fadfabaf1985b27dc7fd6f320a015f5f807670d71cdc4d033f3db",
    binary: "codex-x86_64-apple-darwin",
  },
  "linux-x64": {
    file: "codex-x86_64-unknown-linux-musl.tar.gz",
    sha256: "9f2e6e3cc1979d74c262aab702db9c1140d3c7480594e7bc02955544ccd24619",
    binary: "codex-x86_64-unknown-linux-musl",
  },
  "linux-arm64": {
    file: "codex-aarch64-unknown-linux-musl.tar.gz",
    sha256: "a85c2cbc13783d191e1828c2474e86099a6d9350dddff42aa5fd88b6d07c39cc",
    binary: "codex-aarch64-unknown-linux-musl",
  },
  "win32-x64": {
    file: "codex-x86_64-pc-windows-msvc.exe.zip",
    sha256: "ed468a3dd2e32167bfe9b15908bd7d1ca1644ea6ba75dea033cd0aafc535b664",
    binary: "codex-x86_64-pc-windows-msvc.exe",
  },
  "win32-arm64": {
    file: "codex-aarch64-pc-windows-msvc.exe.zip",
    sha256: "9be48e162f257b82caed109946d9dc59badd48c790afff8b4948e8e6f6b19dfd",
    binary: "codex-aarch64-pc-windows-msvc.exe",
  },
};

export type CodexInstallState =
  | { state: "absent" }
  | { state: "preparing"; receivedBytes: number; totalBytes: number | null }
  | { state: "ready"; binary: string }
  | { state: "failed"; error: string }
  | { state: "unsupported"; error: string };

export interface CodexInstallerOptions {
  /** `<home>/builtin-plugins/figcraft/codex`. */
  rootDir: string;
  platform?: string;
  arch?: string;
  assets?: Readonly<Record<string, CodexAsset>>;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  onChange?: (state: CodexInstallState) => void;
}

interface Marker {
  version: string;
  sha256: string;
  binary: string;
}

export class CodexInstaller {
  private state: CodexInstallState = { state: "absent" };
  private installing: Promise<CodexInstallState> | null = null;
  private readonly asset: CodexAsset | null;
  private readonly os: string;

  constructor(private readonly options: CodexInstallerOptions) {
    this.os = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    this.asset = (options.assets ?? CODEX_ASSETS)[`${this.os}-${arch}`] ?? null;
    if (!this.asset)
      this.state = { state: "unsupported", error: `No Codex build for ${this.os}/${arch}.` };
  }

  get versionDir(): string {
    return path.join(this.options.rootDir, CODEX_VERSION);
  }

  /** The private CODEX_HOME the transport runs with (never `~/.codex`). */
  get codexHome(): string {
    return path.join(this.options.rootDir, "home");
  }

  get workDir(): string {
    return path.join(this.options.rootDir, "work");
  }

  current(): CodexInstallState {
    return this.state;
  }

  private set(state: CodexInstallState): CodexInstallState {
    this.state = state;
    this.options.onChange?.(state);
    return state;
  }

  /** Reads a finished install without downloading. */
  async load(): Promise<CodexInstallState> {
    if (!this.asset || this.state.state === "ready") return this.state;
    try {
      const marker = JSON.parse(
        await readFile(path.join(this.versionDir, "installed.json"), "utf8"),
      ) as Marker;
      const binary = path.join(this.versionDir, marker.binary);
      if (
        marker.version === CODEX_VERSION &&
        marker.sha256 === this.asset.sha256 &&
        existsSync(binary)
      )
        return this.set({ state: "ready", binary });
    } catch {
      // not installed yet
    }
    return this.state;
  }

  /** Installs once (concurrent callers share it); a failure can be retried. */
  ensure(): Promise<CodexInstallState> {
    if (this.state.state === "ready" || this.state.state === "unsupported")
      return Promise.resolve(this.state);
    if (!this.installing)
      this.installing = this.install().finally(() => {
        this.installing = null;
      });
    return this.installing;
  }

  private async install(): Promise<CodexInstallState> {
    const loaded = await this.load();
    if (loaded.state === "ready") return loaded;
    const asset = this.asset as CodexAsset;
    const downloads = path.join(this.options.rootDir, "downloads");
    const staging = path.join(this.options.rootDir, `staging-${randomBytes(6).toString("hex")}`);
    try {
      await mkdir(downloads, { recursive: true });
      await mkdir(staging, { recursive: true });
      this.set({ state: "preparing", receivedBytes: 0, totalBytes: null });
      const archive = await downloadVerified({
        asset,
        baseUrl: (
          this.options.baseUrl ??
          process.env[CODEX_RELEASE_URL_ENV] ??
          CODEX_RELEASE_BASE_URL
        ).replace(/\/+$/, ""),
        dir: downloads,
        fetchImpl: this.options.fetchImpl ?? fetch,
        onProgress: (receivedBytes, totalBytes) =>
          this.set({ state: "preparing", receivedBytes, totalBytes }),
      });
      await extract(archive, staging, this.os);
      const binary = path.join(staging, asset.binary);
      if (!existsSync(binary)) throw new Error(`The Codex archive has no ${asset.binary}.`);
      if (this.os !== "win32") await chmod(binary, 0o755);
      const marker: Marker = { version: CODEX_VERSION, sha256: asset.sha256, binary: asset.binary };
      await writeFile(path.join(staging, "installed.json"), JSON.stringify(marker, null, 2));
      await rm(this.versionDir, { recursive: true, force: true });
      await rename(staging, this.versionDir);
      await rm(downloads, { recursive: true, force: true });
      return this.set({ state: "ready", binary: path.join(this.versionDir, asset.binary) });
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      return this.set({
        state: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
