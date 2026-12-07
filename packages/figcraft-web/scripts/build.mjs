#!/usr/bin/env node
// Builds FigCraft's editor (vendor/figcraft, apps/figcraft-web) to WebAssembly twice (ADR-0088 §3):
//   dist/threaded  atomics + shared memory, the canvas renders on rayon's pool of Web Workers
//                  (pinned nightly, -Z build-std; wasm-bindgen-rayon)
//   dist/single    the stock single-thread build (FigCraft's own toolchain and flags)
// and writes dist/manifest.json, which the app's loader (plugins/figcraft/client/editor-wasm.ts) and
// the daemon read.
// Usage: node scripts/build.mjs [threaded|single]...  build (both by default), then the manifest
//        node scripts/build.mjs --manifest              only the manifest, from the builds in dist/
//                                                      (CI: after downloading both artefacts)
//
// Inputs (env):
//   CRAFT_FONTS_DIR                  craft-fonts checkout; required (the browser has no system fonts)
//   FIGCRAFT_WEB_NIGHTLY             toolchain of the threaded build (default below)
//   WASM_BINDGEN, WASM_OPT           the tools (default: from PATH); wasm-bindgen must equal the lock
//   FIGCRAFT_WEB_REQUIRE_WASM_OPT=1  fail without wasm-opt (CI); otherwise it is skipped with a warning
//   CARGO_TARGET_DIR                 parent of the per-build target dirs mt/ and st/ (default: target/)
//   CARGO_BUILD_JOBS                 passed through

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(PACKAGE, "../..");
const FIGCRAFT = path.join(REPO, "vendor/figcraft");
const DIST = path.join(PACKAGE, "dist");
// rustc 1.102.0-nightly (5f4effd57 2026-11-13): the nightly the threaded build was proven with.
// build-std flags drift between nightlies; move this only together with a measured build.
const NIGHTLY = process.env.FIGCRAFT_WEB_NIGHTLY || "nightly-2026-11-14";
// figcraft_render::RENDER_STACK: the desktop's render threads get 8 MiB; so do the pool's Workers.
const THREAD_STACK = 8 << 20;
const WASM_OPT_FEATURES = [
  "--enable-bulk-memory",
  "--enable-bulk-memory-opt",
  "--enable-nontrapping-float-to-int",
  "--enable-sign-ext",
  "--enable-reference-types",
  "--enable-multivalue",
  "--enable-simd",
];

const BUILDS = {
  threaded: {
    toolchain: NIGHTLY,
    cargoArgs: ["-Z", "build-std=panic_abort,std"],
    rustflags: [
      "-C target-feature=+atomics,+bulk-memory,+mutable-globals,+simd128",
      // Without these nightly links a memory that isn't shared, and the pool can't start
      // ("#<Memory> could not be cloned").
      "-C link-arg=--shared-memory",
      "-C link-arg=--import-memory",
      "-C link-arg=--max-memory=4294967296",
      "-C link-arg=--export=__wasm_init_tls",
      "-C link-arg=--export=__tls_size",
      "-C link-arg=--export=__tls_align",
      "-C link-arg=--export=__tls_base",
    ].join(" "),
    wasmOpt: [...WASM_OPT_FEATURES, "--enable-threads"],
  },
  single: {
    toolchain: readToolchain(),
    cargoArgs: [],
    rustflags: "",
    wasmOpt: WASM_OPT_FEATURES,
  },
};

function readToolchain() {
  const text = readFileSync(path.join(FIGCRAFT, "rust-toolchain.toml"), "utf8");
  const channel = /channel\s*=\s*"([^"]+)"/.exec(text)?.[1];
  if (!channel) throw new Error("vendor/figcraft/rust-toolchain.toml has no channel");
  return channel;
}

function lockVersion(name) {
  const lock = readFileSync(path.join(FIGCRAFT, "Cargo.lock"), "utf8");
  const version = new RegExp(`name = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1];
  if (!version) throw new Error(`vendor/figcraft/Cargo.lock has no ${name}`);
  return version;
}

function figcraftVersion() {
  const toml = readFileSync(path.join(FIGCRAFT, "Cargo.toml"), "utf8");
  return /\[workspace\.package\][^[]*?version\s*=\s*"([^"]+)"/s.exec(toml)?.[1] ?? "0.0.0";
}

/** FigCraft's version plus the vendor tree's git hash: a patch changes the version (and caches). */
function buildVersion() {
  const result = spawnSync("git", ["-C", REPO, "rev-parse", "--short=12", "HEAD:vendor/figcraft"], {
    encoding: "utf8",
  });
  const tree = result.status === 0 ? result.stdout.trim() : "local";
  const dirty = spawnSync("git", ["-C", REPO, "status", "--porcelain", "--", "vendor/figcraft"], {
    encoding: "utf8",
  }).stdout?.trim();
  return `${figcraftVersion()}+jad.${tree}${dirty ? ".dirty" : ""}`;
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`);
}

function tool(envName, fallback) {
  return process.env[envName] || fallback;
}

function hasTool(command) {
  return spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0;
}

function walk(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full, base);
    return [path.relative(base, full).split(path.sep).join("/")];
  });
}

/** apps/figcraft-web/index.html with the loader Trunk would write (editor-page.ts reads it). */
function indexHtml() {
  const template = readFileSync(path.join(FIGCRAFT, "apps/figcraft-web/index.html"), "utf8");
  const loader = [
    `<script type="module">`,
    `import init, * as bindings from './figcraft-web.js';`,
    `const wasm = await init({ module_or_path: './figcraft-web_bg.wasm' });`,
    `window.wasmBindings = bindings;`,
    `dispatchEvent(new CustomEvent("TrunkApplicationStarted", {detail: {wasm}}));`,
    `</script>`,
  ].join("\n");
  const html = template.replace(/^\s*<link data-trunk rel="rust"[^>]*\/>\s*$/m, loader);
  if (html === template) throw new Error("apps/figcraft-web/index.html has no Trunk rust link");
  return html;
}

/** The pool's Workers start with FigCraft's render stack instead of wasm-bindgen's default. */
function patchWorkerStack(out) {
  const snippets = path.join(out, "snippets");
  const helper = walk(snippets)
    .map((name) => path.join(snippets, name))
    .find((file) => file.endsWith("workerHelpers.no-bundler.js"));
  if (!helper) throw new Error("the threaded build has no wasm-bindgen-rayon worker helper");
  const source = readFileSync(helper, "utf8");
  const call = "await pkg.default(data.module, data.memory);";
  if (!source.includes(call)) throw new Error(`${helper}: worker init call not found`);
  writeFileSync(
    helper,
    source.replace(
      call,
      `await pkg.default({ module_or_path: data.module, memory: data.memory, thread_stack_size: ${THREAD_STACK} }); // JAgentDesk: FigCraft's render stack`,
    ),
  );
}

function buildOne(name, version) {
  const build = BUILDS[name];
  // One target dir per build: their RUSTFLAGS differ, and a shared one would rebuild everything.
  const targetDir = path.join(
    process.env.CARGO_TARGET_DIR || path.join(PACKAGE, "target"),
    name === "threaded" ? "mt" : "st",
  );
  const env = { ...process.env, CARGO_TARGET_DIR: targetDir, RUSTFLAGS: build.rustflags };
  run(
    "cargo",
    [
      `+${build.toolchain}`,
      "build",
      ...build.cargoArgs,
      "--locked",
      "--target",
      "wasm32-unknown-unknown",
      "--profile",
      "web-release",
      "-p",
      "figcraft-web",
    ],
    { cwd: FIGCRAFT, env },
  );
  const wasm = path.join(targetDir, "wasm32-unknown-unknown/web-release/figcraft-web.wasm");
  const out = path.join(DIST, `${name}.tmp`);
  rmSync(out, { recursive: true, force: true });
  run(tool("WASM_BINDGEN", "wasm-bindgen"), [
    "--target",
    "web",
    "--weak-refs",
    "--no-typescript",
    "--out-name",
    "figcraft-web",
    "--out-dir",
    out,
    wasm,
  ]);
  if (name === "threaded") patchWorkerStack(out);
  const wasmOpt = tool("WASM_OPT", "wasm-opt");
  const bg = path.join(out, "figcraft-web_bg.wasm");
  if (hasTool(wasmOpt)) {
    run(wasmOpt, ["-Oz", ...build.wasmOpt, bg, "-o", bg]);
  } else if (process.env.FIGCRAFT_WEB_REQUIRE_WASM_OPT === "1") {
    throw new Error(`${wasmOpt} not found`);
  } else {
    console.warn(`warning: ${wasmOpt} not found; ${name} is not size-optimised`);
  }
  writeFileSync(path.join(out, "index.html"), indexHtml());
  writeFileSync(path.join(out, VERSION_FILE), version);
  const target = path.join(DIST, name);
  rmSync(target, { recursive: true, force: true });
  renameSync(out, target);
}

/** Which vendor tree a build in dist/ came from; not one of its files. */
const VERSION_FILE = ".version";

/** dist/manifest.json from the builds in dist/ of `version` (one of another tree is left out). */
function writeManifest(version) {
  const builds = {};
  for (const name of Object.keys(BUILDS)) {
    const dir = path.join(DIST, name);
    const stamp = path.join(dir, VERSION_FILE);
    if (!existsSync(stamp)) continue;
    if (readFileSync(stamp, "utf8").trim() !== version) {
      console.warn(`warning: dist/${name} is of another vendor tree; left out of the manifest`);
      continue;
    }
    const files = walk(dir)
      .filter((file) => file !== VERSION_FILE)
      .map((file) => {
        const bytes = readFileSync(path.join(dir, file));
        return {
          name: file,
          size: bytes.byteLength,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      });
    builds[name] = { files };
    const wasm = files.find((file) => file.name === "figcraft-web_bg.wasm");
    console.log(`${name}: wasm ${wasm?.size} bytes`);
  }
  if (Object.keys(builds).length === 0) throw new Error("dist/ has no build to list");
  const manifestPath = path.join(DIST, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify({ version, builds }, null, 2)}\n`);
  console.log(`wrote ${path.relative(REPO, manifestPath)} (${version})`);
}

/** Licence texts the builds need beside them: FigCraft's and the embedded fonts' OFL files. */
function copyLicences(fontsDir) {
  const out = path.join(DIST, "licences");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of ["LICENSE-MIT", "LICENSE-APACHE", "NOTICE", "ATTRIBUTION.md"]) {
    if (existsSync(path.join(FIGCRAFT, file)))
      cpSync(path.join(FIGCRAFT, file), path.join(out, file));
  }
  const fonts = path.join(fontsDir, "fonts");
  for (const family of existsSync(fonts) ? readdirSync(fonts) : []) {
    const ofl = path.join(fonts, family, "OFL.txt");
    if (existsSync(ofl)) cpSync(ofl, path.join(out, `OFL-${family}.txt`));
  }
}

function main() {
  const asked = process.argv.slice(2);
  if (asked.includes("--manifest")) {
    if (process.env.CRAFT_FONTS_DIR) copyLicences(process.env.CRAFT_FONTS_DIR);
    writeManifest(buildVersion());
    return;
  }
  const names = asked.length > 0 ? asked : ["threaded", "single"];
  for (const name of names) if (!BUILDS[name]) throw new Error(`unknown build ${name}`);
  const fontsDir = process.env.CRAFT_FONTS_DIR;
  if (!fontsDir || !existsSync(fontsDir) || !statSync(fontsDir).isDirectory())
    throw new Error(
      "CRAFT_FONTS_DIR must point at a craft-fonts checkout (the browser has no system fonts)",
    );
  const bindgen = tool("WASM_BINDGEN", "wasm-bindgen");
  const want = lockVersion("wasm-bindgen");
  const have = execFileSync(bindgen, ["--version"], { encoding: "utf8" }).trim().split(/\s+/).pop();
  if (have !== want)
    throw new Error(`${bindgen} is ${have}; vendor/figcraft/Cargo.lock wants ${want}`);
  mkdirSync(DIST, { recursive: true });
  const version = buildVersion();
  for (const name of names) {
    const started = Date.now();
    buildOne(name, version);
    console.log(`${name}: built in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
  copyLicences(fontsDir);
  writeManifest(version);
}

main();
