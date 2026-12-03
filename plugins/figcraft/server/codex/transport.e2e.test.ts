import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nativeMcpEnv } from "../../../../packages/server/src/server/plugins/builtin/codex-native-mcp.js";
import { FIGMA_REMOTE_ENDPOINT_ENV, FigmaRemote } from "../figma/remote.js";
import {
  serveRealCodexRelease,
  startFakeCodexRelease,
  type FakeCodexRelease,
} from "../test-support/fake-codex-release.js";
import { startFakeFigmaMcp, type FakeFigmaMcp } from "../test-support/fake-figma-mcp.js";
import { CODEX_VERSION, CodexInstaller } from "./installer.js";

// ADR-0086 §2b / A48.3b: Codex is FigCraft's MCP transport only. The plugin downloads its pinned
// Codex (from a local server here), checks the hash, installs it in its own data dir and always
// runs THAT binary with its own CODEX_HOME — never a `codex` on PATH, never `~/.codex`, never an
// OpenAI key. The last block runs the real pinned Codex 0.173.0 (archive served locally after one
// public download) against a local fake Figma MCP: native MCP methods only, no account, no model.

let root: string;
let fakeRelease: FakeCodexRelease;
const env = { ...process.env };

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figcraft-codex-"));
  fakeRelease = await startFakeCodexRelease();
});

afterAll(async () => {
  await fakeRelease.close();
  process.env = env;
  await rm(root, { recursive: true, force: true });
});

describe("pinned Codex installer", () => {
  it("installs the pinned asset into the plugin's data dir", async () => {
    const installer = new CodexInstaller({
      rootDir: path.join(root, "a"),
      baseUrl: fakeRelease.baseUrl,
      assets: fakeRelease.assets,
    });
    expect((await installer.load()).state).toBe("absent");
    const state = await installer.ensure();
    expect(state.state).toBe("ready");
    const binary = (state as { binary: string }).binary;
    expect(binary.startsWith(path.join(root, "a", CODEX_VERSION) + path.sep)).toBe(true);
    expect(installer.codexHome).toBe(path.join(root, "a", "home"));
    // A second start reads the install without downloading.
    const requests = fakeRelease.requests.length;
    const again = new CodexInstaller({
      rootDir: path.join(root, "a"),
      baseUrl: "http://127.0.0.1:9",
      assets: fakeRelease.assets,
    });
    expect((await again.load()).state).toBe("ready");
    expect(fakeRelease.requests.length).toBe(requests);
  });

  it("refuses an archive whose hash differs from the pinned one and installs nothing", async () => {
    const [key, asset] = Object.entries(fakeRelease.assets)[0];
    const last = asset.sha256.at(-1) === "0" ? "1" : "0";
    const installer = new CodexInstaller({
      rootDir: path.join(root, "b"),
      baseUrl: fakeRelease.baseUrl,
      assets: { [key]: { ...asset, sha256: `${asset.sha256.slice(0, -1)}${last}` } },
    });
    const state = await installer.ensure();
    expect(state).toMatchObject({
      state: "failed",
      error: expect.stringContaining("does not match the pinned SHA-256"),
    });
    expect(existsSync(path.join(root, "b", CODEX_VERSION))).toBe(false);
  });

  it("gives the transport no OpenAI or Codex variables and its own CODEX_HOME", () => {
    const child = nativeMcpEnv(
      {
        PATH: "/usr/bin",
        HOME: "/Users/someone",
        OPENAI_API_KEY: "sk-x",
        CODEX_HOME: "/Users/someone/.codex",
        CODEX_API_KEY: "y",
        ACCESS_TOKEN: "z",
      },
      "/data/figcraft/codex/home",
    );
    expect(child).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/someone",
      CODEX_HOME: "/data/figcraft/codex/home",
    });
  });
});

describe("Allow saving to Figma without a Codex on the host (A48.3b)", () => {
  it("a wrong hash says Unavailable with the reason and never calls a codex on PATH", async () => {
    const userBin = path.join(root, "user-bin");
    await mkdir(userBin, { recursive: true });
    const marker = path.join(root, "user-codex-was-called");
    await writeFile(path.join(userBin, "codex"), `#!/bin/sh\ntouch ${marker}\n`);
    await chmod(path.join(userBin, "codex"), 0o755);
    process.env.PATH = `${userBin}${path.delimiter}${env.PATH ?? ""}`;
    const [key, asset] = Object.entries(fakeRelease.assets)[0];
    const installer = new CodexInstaller({
      rootDir: path.join(root, "c"),
      baseUrl: fakeRelease.baseUrl,
      assets: { [key]: { ...asset, sha256: "0".repeat(64) } },
    });
    const remote = new FigmaRemote({ logger: pino({ level: "silent" }), installer });
    const begun = await remote.begin();
    expect(begun.status.state).toBe("unavailable");
    expect(begun.status.message).toContain("does not match the pinned SHA-256");
    expect(existsSync(marker)).toBe(false);
    process.env.PATH = env.PATH;
  });
});

describe("the real pinned Codex as the MCP transport", () => {
  let figma: FakeFigmaMcp;
  let release: Awaited<ReturnType<typeof serveRealCodexRelease>>;
  let home: string;

  beforeAll(async () => {
    figma = await startFakeFigmaMcp();
    release = await serveRealCodexRelease();
    home = path.join(root, "home");
    await mkdir(path.join(home, ".codex"), { recursive: true });
    process.env.HOME = home;
    process.env[FIGMA_REMOTE_ENDPOINT_ENV] = figma.url;
    process.env.OPENAI_API_KEY = "sk-must-not-reach-codex";
  }, 600_000);

  afterAll(async () => {
    process.env = env;
    await figma.close();
    await release.close();
  });

  it("lists and calls Figma's tools through native MCP methods only", async () => {
    const installer = new CodexInstaller({
      rootDir: path.join(root, "real"),
      baseUrl: release.baseUrl,
    });
    const remote = new FigmaRemote({ logger: pino({ level: "silent" }), installer });
    try {
      const begun = await remote.begin();
      expect(begun.status.state).toBe("ready");
      expect(begun.authorizationUrl).toBeNull();
      const names = remote
        .toolList()
        .map((tool) => tool.name)
        .sort();
      expect(names).toEqual(["get_design_context", "use_figma", "whoami"]);
      const result = await remote.callTool("get_design_context", {
        fileKey: "FileKeySample01",
        nodeId: "1:2",
      });
      expect(result.content[0]).toMatchObject({
        type: "text",
        text: 'Frame "Card" (1:2) in FileKeySample01',
      });
      expect(figma.calls).toEqual([
        { tool: "get_design_context", args: { fileKey: "FileKeySample01", nodeId: "1:2" } },
      ]);
      // Codex kept its state in the plugin's CODEX_HOME; the user's ~/.codex stayed empty.
      expect(readdirSync(installer.codexHome).length).toBeGreaterThan(0);
      expect(readdirSync(path.join(home, ".codex"))).toEqual([]);
    } finally {
      await remote.dispose();
    }
  }, 300_000);
});
