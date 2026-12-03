import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { FigcraftInstaller } from "../installer.js";
import {
  FIGCRAFT_CLI_ASSETS,
  FIGCRAFT_RELEASE_BASE_URL,
  FIGCRAFT_VERSION,
  FIGCRAFT_WEB_ASSET,
  figcraftPlatformKey,
  type FigcraftAsset,
} from "../release.js";

// The real pinned FigCraft release for tests. The public GitHub assets are downloaded once
// (no account) into a cache under the OS temp dir and checked against the pinned hashes; tests
// then install from a local HTTP server serving that cache, so one machine downloads once.

const CACHE = path.join(os.tmpdir(), `jagentdesk-figcraft-release-${FIGCRAFT_VERSION}`);
const INSTALLED = path.join(os.tmpdir(), `jagentdesk-figcraft-installed-${FIGCRAFT_VERSION}`);

export function pinnedCliAsset(): FigcraftAsset {
  const asset = FIGCRAFT_CLI_ASSETS[figcraftPlatformKey()];
  if (!asset) throw new Error(`No pinned FigCraft build for ${figcraftPlatformKey()}`);
  return asset;
}

async function sha256(file: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

async function ensureAsset(asset: FigcraftAsset): Promise<void> {
  const target = path.join(CACHE, asset.file);
  if (existsSync(target) && (await sha256(target)) === asset.sha256) return;
  await mkdir(CACHE, { recursive: true });
  const response = await fetch(`${FIGCRAFT_RELEASE_BASE_URL}/${asset.file}`);
  if (!response.ok) throw new Error(`Download of ${asset.file} failed: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== asset.sha256) throw new Error(`${asset.file} does not match its pinned hash`);
  await writeFile(`${target}.part`, bytes);
  await rename(`${target}.part`, target);
}

/** The real CLI and web archives of the pinned release, cached locally. */
export async function ensureReleaseCache(): Promise<string> {
  await ensureAsset(pinnedCliAsset());
  await ensureAsset(FIGCRAFT_WEB_ASSET);
  return CACHE;
}

export interface ReleaseServer {
  url: string;
  requests: string[];
  close(): Promise<void>;
}

/** Serves the cached release like GitHub's download URLs. */
export async function serveRelease(dir: string, port = 0): Promise<ReleaseServer> {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? "/").split("?")[0].slice(1));
    requests.push(name);
    const file = path.join(dir, path.basename(name));
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    const size = statSync(file).size;
    res.writeHead(200, { "content-length": size, "content-type": "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const bound = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${bound}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * A finished install of the pinned release, shared by the test files: installed once into the
 * temp dir, then linked as `<rootDir>/<version>` so each test keeps its own data folder.
 */
export async function linkInstalledRelease(rootDir: string): Promise<void> {
  const versionDir = path.join(INSTALLED, FIGCRAFT_VERSION);
  if (!existsSync(path.join(versionDir, "installed.json"))) {
    const cache = await ensureReleaseCache();
    const server = await serveRelease(cache);
    try {
      const installer = new FigcraftInstaller({ rootDir: INSTALLED, baseUrl: server.url });
      const status = await installer.ensureInstalled();
      if (status.state !== "ready") throw new Error(`Test install failed: ${status.error}`);
    } finally {
      await server.close();
    }
  }
  await mkdir(rootDir, { recursive: true });
  await symlink(versionDir, path.join(rootDir, FIGCRAFT_VERSION), "dir");
}

export const silentLogger = pino({ level: "silent" });
