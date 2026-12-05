import { describe, expect, it } from "vitest";
import {
  hostBuilds,
  parseManifest,
  resolveEditorBuild,
  threadCounts,
  type FigcraftWebManifest,
} from "./editor-wasm";

// The loader runs the threaded editor where a shared memory reaches a Worker and the
// single-thread one elsewhere, from the app bundle when it has them (ADR-0088 §3).

const file = (name: string) => ({ name, size: 10, sha256: "ab".repeat(32) });
const buildFiles = [file("index.html"), file("figcraft-web.js"), file("figcraft-web_bg.wasm")];
const manifest: FigcraftWebManifest = {
  version: "0.19.0+jad.abc",
  builds: { threaded: buildFiles, single: buildFiles },
};
const hostFiles = [
  ...buildFiles.map((f) => file(`threaded/${f.name}`)),
  ...buildFiles.map((f) => file(`single/${f.name}`)),
];

describe("resolveEditorBuild", () => {
  it("runs the bundled threaded build where threads work", () => {
    const build = resolveEditorBuild({
      manifest,
      hostFiles,
      hostVersion: "h",
      threads: true,
      cores: 8,
    });
    expect(build).toMatchObject({ build: "threaded", source: "bundle", version: manifest.version });
    expect(build?.threads?.bands).toBeLessThan(8);
    expect(build?.files.map((f) => f.hostName)).toContain("threaded/figcraft-web_bg.wasm");
  });

  it("falls back to the single-thread build without shared memory or with one core", () => {
    for (const [threads, cores] of [
      [false, 8],
      [true, 1],
    ] as const) {
      const build = resolveEditorBuild({ manifest, hostFiles, hostVersion: "h", threads, cores });
      expect(build).toMatchObject({ build: "single", source: "bundle", threads: null });
    }
  });

  it("uses the host's copy when the bundle has none", () => {
    const build = resolveEditorBuild({
      manifest: null,
      hostFiles,
      hostVersion: "h",
      threads: true,
      cores: 8,
    });
    expect(build).toMatchObject({ build: "threaded", source: "host", version: "h" });
    expect(build?.files.find((f) => f.file.name === "figcraft-web_bg.wasm")?.hostName).toBe(
      "threaded/figcraft-web_bg.wasm",
    );
  });

  it("treats a host's unprefixed files as its single-thread build", () => {
    const legacy = buildFiles.map((f) => file(f.name));
    expect(hostBuilds(legacy).single?.map((f) => f.hostName)).toEqual(legacy.map((f) => f.name));
    const build = resolveEditorBuild({
      manifest: null,
      hostFiles: legacy,
      hostVersion: "h",
      threads: true,
      cores: 8,
    });
    expect(build).toMatchObject({ build: "single", source: "host" });
  });

  it("has nothing to run when only a threaded build exists and threads don't work", () => {
    const threadedOnly = { ...manifest, builds: { threaded: buildFiles } };
    const host = hostFiles.filter((f) => f.name.startsWith("threaded/"));
    expect(
      resolveEditorBuild({
        manifest: threadedOnly,
        hostFiles: host,
        hostVersion: "h",
        threads: false,
        cores: 8,
      }),
    ).toBeNull();
  });
});

describe("parseManifest", () => {
  it("refuses names that leave the build directory and builds without a page", () => {
    // dist/manifest.json: `builds.<build>.files`.
    const parsed = (files: unknown[]) =>
      parseManifest({ version: "v", builds: { single: { files } } });
    expect(parsed([...buildFiles, file("../secret")])).toBeNull();
    expect(parsed([file("figcraft-web.js")])).toBeNull();
    expect(parsed(buildFiles)?.builds.single).toHaveLength(3);
  });
});

describe("threadCounts", () => {
  it("leaves the page thread a core and adds the two render loops to the pool", () => {
    for (const cores of [2, 4, 8, 16, 64]) {
      const counts = threadCounts(cores);
      expect(counts?.pool).toBe((counts?.bands ?? 0) + 2);
      expect(counts?.bands).toBeLessThanOrEqual(Math.max(2, cores - 1));
    }
    expect(threadCounts(1)).toBeNull();
    expect(threadCounts(undefined)).toBeNull();
  });
});
