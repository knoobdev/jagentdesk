import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, writeFile, chmod } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { CODEX_ASSETS, CODEX_RELEASE_BASE_URL, type CodexAsset } from "../codex/installer.js";

// Codex downloads for tests (spec A48.3b). `startFakeCodexRelease` serves a small archive of the
// same name and layout as the pinned asset, holding a stand-in executable, with its own hash (the
// test passes those assets). `realCodexCache` downloads the REAL pinned asset once from GitHub
// (public, no account) into the OS temp dir, checked against the pinned hash, for the
// transport test that runs the pinned Codex against a local fake Figma MCP.

export interface FakeCodexRelease {
  baseUrl: string;
  assets: Record<string, CodexAsset>;
  requests: string[];
  close(): Promise<void>;
}

const platformKey = `${process.platform}-${process.arch}`;

export function pinnedCodexAsset(): CodexAsset {
  const asset = CODEX_ASSETS[platformKey];
  if (!asset) throw new Error(`No pinned Codex build for ${platformKey}`);
  return asset;
}

async function serve(dir: string, requests: string[], port = 0) {
  const server = http.createServer((req, res) => {
    const name = path.basename(decodeURIComponent((req.url ?? "/").split("?")[0]));
    requests.push(name);
    const file = path.join(dir, name);
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    void readFile(file).then((bytes) => {
      res.writeHead(200, { "content-length": bytes.length });
      res.end(bytes);
      return bytes;
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A tar.gz named like the pinned asset, holding a stand-in `codex` that prints its version. */
export async function startFakeCodexRelease(): Promise<FakeCodexRelease> {
  const pinned = pinnedCodexAsset();
  const dir = await mkdtemp(path.join(os.tmpdir(), "fake-codex-release-"));
  const build = path.join(dir, "build");
  await mkdir(build);
  const binary = path.join(build, pinned.binary);
  await writeFile(binary, "#!/bin/sh\necho 'codex-cli 0.173.0 (test stand-in)'\n");
  await chmod(binary, 0o755);
  const archive = path.join(dir, pinned.file);
  execFileSync("tar", ["-czf", archive, "-C", build, pinned.binary]);
  const sha256 = createHash("sha256")
    .update(await readFile(archive))
    .digest("hex");
  const requests: string[] = [];
  const server = await serve(dir, requests);
  return {
    baseUrl: server.baseUrl,
    assets: { [platformKey]: { ...pinned, sha256 } },
    requests,
    close: server.close,
  };
}

const REAL_CACHE = path.join(os.tmpdir(), "jagentdesk-figcraft-codex-0.173.0");

/** The real pinned Codex archive (downloaded once, hash-checked) served from a local server. */
export async function serveRealCodexRelease(): Promise<{
  baseUrl: string;
  requests: string[];
  close(): Promise<void>;
}> {
  const pinned = pinnedCodexAsset();
  const target = path.join(REAL_CACHE, pinned.file);
  const ok = async () =>
    existsSync(target) &&
    createHash("sha256")
      .update(await readFile(target))
      .digest("hex") === pinned.sha256;
  if (!(await ok())) {
    await mkdir(REAL_CACHE, { recursive: true });
    const response = await fetch(`${CODEX_RELEASE_BASE_URL}/${pinned.file}`);
    if (!response.ok) throw new Error(`Download of ${pinned.file} failed: ${response.status}`);
    await writeFile(`${target}.part`, Buffer.from(await response.arrayBuffer()));
    await rename(`${target}.part`, target);
    if (!(await ok())) throw new Error(`${pinned.file} does not match its pinned hash`);
  }
  const requests: string[] = [];
  const server = await serve(REAL_CACHE, requests);
  return { baseUrl: server.baseUrl, requests, close: server.close };
}
