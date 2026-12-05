"use strict";
// Where this OS/arch's prebuilt module is, without loading it (index.js loads it; the daemon's
// status check only asks whether it is there). Layout like better-sqlite3's prebuilds:
// prebuilds/<platform>-<arch>/figcraft-native.node. JAGENTDESK_FIGCRAFT_NATIVE points at another
// build (tests).
const fs = require("node:fs");
const path = require("node:path");

const TARGETS = new Set([
  "darwin-arm64",
  "darwin-x64",
  "win32-x64",
  "win32-arm64",
  "linux-x64",
  "linux-arm64",
]);

function isMusl() {
  if (process.platform !== "linux") return false;
  const report =
    typeof process.report?.getReport === "function" ? process.report.getReport() : null;
  return !report?.header?.glibcVersionRuntime;
}

function locate() {
  const override = process.env.JAGENTDESK_FIGCRAFT_NATIVE;
  if (override) return override;
  const target = `${process.platform}-${process.arch}`;
  if (!TARGETS.has(target) || isMusl()) {
    const error = new Error(
      `FigCraft is not available for ${process.platform}/${process.arch}${isMusl() ? " (musl)" : ""}.`,
    );
    error.code = "FIGCRAFT_UNSUPPORTED_PLATFORM";
    throw error;
  }
  const file = path.join(__dirname, "prebuilds", target, "figcraft-native.node");
  // Inside app.asar, Electron loads .node files from app.asar.unpacked (electron-builder unpacks
  // **/*.node); `existsSync` sees through the asar too.
  if (!fs.existsSync(file)) {
    const error = new Error(`FigCraft's engine is missing from this build (${target}).`);
    error.code = "FIGCRAFT_NATIVE_MISSING";
    throw error;
  }
  return file;
}

module.exports = { locate, TARGETS };
