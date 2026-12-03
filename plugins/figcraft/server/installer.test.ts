import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FigcraftInstaller } from "./installer.js";
import { FIGCRAFT_VERSION, figcraftPlatformKey } from "./release.js";
import {
  ensureReleaseCache,
  pinnedCliAsset,
  serveRelease,
  type ReleaseServer,
} from "./test-support/release.js";

// A48.1: turning FigCraft on downloads the pinned release, checks its SHA-256 and installs it;
// one changed byte in a pinned hash installs nothing and reports why.

let server: ReleaseServer;
const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "figcraft-install-"));
  roots.push(root);
  return root;
}

beforeAll(async () => {
  server = await serveRelease(await ensureReleaseCache());
}, 600_000);

afterAll(async () => {
  await server.close();
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

describe("FigcraftInstaller", () => {
  it("installs the pinned release and reports ready with the web build's files", async () => {
    const root = await tempRoot();
    const states: string[] = [];
    const installer = new FigcraftInstaller({
      rootDir: root,
      baseUrl: server.url,
      onProgress: (status) => states.push(status.state),
    });
    const status = await installer.ensureInstalled();
    expect(status.state).toBe("ready");
    expect(status.error).toBeNull();
    expect(status.version).toBe(FIGCRAFT_VERSION);
    expect(states).toContain("downloading");
    expect(states).toContain("verifying");
    expect(status.webFiles.map((file) => file.name)).toEqual(
      expect.arrayContaining(["index.html", expect.stringMatching(/_bg\.wasm$/)]),
    );
    const binary = installer.binaryPath();
    expect(binary).not.toBeNull();
    expect(
      execFileSync(binary as string, ["--version"])
        .toString()
        .trim(),
    ).toBe(`figcraft-cli ${FIGCRAFT_VERSION}`);
    // Downloads are removed once installed.
    expect(existsSync(path.join(root, "downloads"))).toBe(false);
    // A second daemon start reads the install without downloading again.
    const again = new FigcraftInstaller({ rootDir: root, baseUrl: "http://127.0.0.1:9/never" });
    expect(await again.loadInstalled()).toBe(true);
    expect(again.current().state).toBe("ready");
  }, 600_000);

  it("refuses an archive whose SHA-256 differs from the pinned value by one byte", async () => {
    const root = await tempRoot();
    const pinned = pinnedCliAsset();
    const last = pinned.sha256.at(-1) === "0" ? "1" : "0";
    const tampered = { ...pinned, sha256: `${pinned.sha256.slice(0, -1)}${last}` };
    const installer = new FigcraftInstaller({
      rootDir: root,
      baseUrl: server.url,
      cliAssets: { [figcraftPlatformKey()]: tampered },
    });
    const status = await installer.ensureInstalled();
    expect(status.state).toBe("failed");
    expect(status.error).toContain("does not match the pinned SHA-256");
    expect(installer.binaryPath()).toBeNull();
    expect(existsSync(path.join(root, FIGCRAFT_VERSION))).toBe(false);
    // Nothing half-installed is left behind.
    expect((await readdir(root)).filter((name) => name.startsWith("staging-"))).toEqual([]);
  }, 600_000);

  it("reports a host without a FigCraft build as unsupported, without downloading", async () => {
    const root = await tempRoot();
    const before = server.requests.length;
    const installer = new FigcraftInstaller({
      rootDir: root,
      baseUrl: server.url,
      platform: "freebsd",
      arch: "riscv64",
    });
    const status = await installer.ensureInstalled();
    expect(status.state).toBe("unsupported");
    expect(status.os).toBe("freebsd");
    expect(server.requests.length).toBe(before);
  });

  it("reports an unreachable release server as a failed install that can be retried", async () => {
    const root = await tempRoot();
    const installer = new FigcraftInstaller({ rootDir: root, baseUrl: "http://127.0.0.1:9" });
    const status = await installer.ensureInstalled();
    expect(status.state).toBe("failed");
    expect(status.error).toMatch(/Could not download/);
  });
});
