import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

// Spec 47.1: the main process loads at launch only what the first window needs. Features a
// session may never use load at first use through `import()`. Production runs the emitted
// modules unbundled, so the graph is read with tree-shaking off: an unused import still costs
// its whole tree. A dynamic `import()` ends the eager graph.
const LAZY_MODULES: Array<[name: string, pattern: RegExp]> = [
  // Agentic-browser automation: snapshot engine, CDP input, screencast (browser-automation/lazy-ipc.ts)
  [
    "browser automation",
    /\/features\/browser-automation\/(?:ipc|service|snapshot-engine|screencast|trusted-input|actionability|aria-snapshot-script)\.ts$/,
  ],
  // Exit-IP geolocation: DB-IP reader and timezone table (main.ts loadIpGeo)
  ["IP geolocation", /\/features\/browser-geo\//],
  // Browser proxy tunnel: wire schemas, relay E2EE (proxy-manager.ts)
  ["proxy tunnel transport", /\/features\/browser-proxy\/internal\/tunnel-transport\.ts$/],
  ["wire schemas", /\/protocol\/(?:src|dist)\/messages\.[jt]s$/],
  ["relay E2EE", /\/relay\/(?:src|dist)\/(?:e2ee|secure-channel|encrypted-channel)\.[jt]s$/],
];
const LAZY_PACKAGES = new Set(["mmdb-lib", "@photostructure/tz-lookup", "@noble/curves", "tweetnacl"]);

test("desktop main loads lazy features only at first use", async () => {
  const { files, packages } = await eagerGraph(new URL("./main.ts", import.meta.url));
  for (const [name, pattern] of LAZY_MODULES) {
    expect(
      files.filter((file) => pattern.test(file)),
      `${name} is in the eager graph`,
    ).toEqual([]);
  }
  expect(packages.filter((name) => LAZY_PACKAGES.has(name))).toEqual([]);
});

async function eagerGraph(entry: URL): Promise<{ files: string[]; packages: string[] }> {
  const { build } = await import("esbuild");
  const packages = new Set<string>();
  const result = await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    write: false,
    metafile: true,
    treeShaking: false,
    platform: "node",
    conditions: ["source"],
    format: "esm",
    outdir: "out",
    logLevel: "silent",
    plugins: [
      {
        name: "eager-graph",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path, kind }) => {
            if (kind === "dynamic-import") {
              return { path, external: true };
            }
            if (isAbsolute(path) || path.startsWith(".") || path.startsWith("@jagentdesk/")) {
              return undefined;
            }
            // Vendor packages: recorded by name, not followed.
            const parts = path.split("/");
            packages.add(path.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]);
            return { path, external: true };
          });
        },
      },
    ],
  });
  const files = Object.keys(result.metafile.inputs);
  expect(files.length).toBeGreaterThan(50);
  return { files, packages: [...packages] };
}
