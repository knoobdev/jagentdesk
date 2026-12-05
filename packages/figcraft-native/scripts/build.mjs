// Builds the addon for this host (or `--target <rust triple>`) and copies it into
// prebuilds/<platform>-<arch>/figcraft-native.node, the layout index.js loads. CI runs this once
// per target (.github/workflows/figcraft-native.yml).
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const all = process.argv.slice(2);
const split = all.indexOf("--");
// Everything after `--` goes to cargo as is (CI: --locked --offline).
const args = split >= 0 ? all.slice(0, split) : all;
const passthrough = split >= 0 ? all.slice(split + 1) : [];
const debug = args.includes("--debug");
const targetIndex = args.indexOf("--target");
const triple = targetIndex >= 0 ? args[targetIndex + 1] : null;
// `--zig`: cargo-zigbuild with a glibc version suffix (linux targets, glibc <= 2.28).
const zig = args.includes("--zig");

const NODE_TARGET = {
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-apple-darwin": "darwin-x64",
  "x86_64-pc-windows-msvc": "win32-x64",
  "aarch64-pc-windows-msvc": "win32-arm64",
  "x86_64-unknown-linux-gnu": "linux-x64",
  "aarch64-unknown-linux-gnu": "linux-arm64",
};

const bareTriple = triple?.replace(/\.\d+\.\d+$/, "") ?? null;
const nodeTarget = bareTriple ? NODE_TARGET[bareTriple] : `${process.platform}-${process.arch}`;
if (!nodeTarget) throw new Error(`unknown target ${triple}`);
const platform = nodeTarget.split("-")[0];

const cargoArgs = [zig ? "zigbuild" : "build", ...(debug ? [] : ["--release"])];
if (triple) cargoArgs.push("--target", triple);
cargoArgs.push(...passthrough);
const result = spawnSync("cargo", cargoArgs, { cwd: root, stdio: "inherit" });
if (result.status !== 0) process.exit(result.status ?? 1);

const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(root, "target");
const outDir = path.join(
  targetDir,
  ...(bareTriple ? [bareTriple] : []),
  debug ? "debug" : "release",
);
const built = {
  darwin: "libfigcraft_native.dylib",
  linux: "libfigcraft_native.so",
  win32: "figcraft_native.dll",
}[platform];
const dest = path.join(root, "prebuilds", nodeTarget, "figcraft-native.node");
mkdirSync(path.dirname(dest), { recursive: true });
copyFileSync(path.join(outDir, built), dest);
console.log(dest);
