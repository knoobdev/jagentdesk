import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleChange, snapshotBundle, startBundleWatch } from "./bundle-watch";

function plist(version: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>JAgentDesk</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict></plist>`;
}

describe("bundle watch (ADR-0075 §4)", () => {
  let root: string;
  let app: string;
  let exe: string;

  function install(version: string, into = app): void {
    mkdirSync(path.join(into, "Contents", "MacOS"), { recursive: true });
    writeFileSync(path.join(into, "Contents", "MacOS", "JAgentDesk"), "binary", { mode: 0o755 });
    writeFileSync(path.join(into, "Contents", "Info.plist"), plist(version));
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "bundle-watch-"));
    app = path.join(root, "JAgentDesk.app");
    exe = path.join(app, "Contents", "MacOS", "JAgentDesk");
    install("0.12.5");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("sees nothing while the bundle that started is in place", () => {
    const start = snapshotBundle(exe, "darwin");
    expect(start.version).toBe("0.12.5");
    expect(bundleChange(start, snapshotBundle(exe, "darwin"))).toBeNull();
  });

  it("sees the app deleted", () => {
    const start = snapshotBundle(exe, "darwin");
    rmSync(app, { recursive: true, force: true });
    expect(bundleChange(start, snapshotBundle(exe, "darwin"))).toBe("executable removed");
  });

  it("sees the app deleted and a new version installed at the same path", () => {
    const start = snapshotBundle(exe, "darwin");
    const staged = path.join(root, "staged", "JAgentDesk.app");
    install("0.12.6", staged);
    rmSync(app, { recursive: true, force: true });
    renameSync(staged, app);
    expect(bundleChange(start, snapshotBundle(exe, "darwin"))).toBe("executable replaced");
  });

  it("sees a version change on disk even when the executable inode is kept", () => {
    const start = snapshotBundle(exe, "darwin");
    writeFileSync(path.join(app, "Contents", "Info.plist"), plist("0.12.6"));
    expect(bundleChange(start, snapshotBundle(exe, "darwin"))).toBe(
      "version on disk 0.12.6, running 0.12.5",
    );
  });

  it("calls back once when the bundle changes", async () => {
    const reasons: string[] = [];
    const stop = startBundleWatch({
      exePath: exe,
      platform: "darwin",
      intervalMs: 20,
      onChange: (reason) => reasons.push(reason),
    });
    rmSync(app, { recursive: true, force: true });
    await new Promise((resolve) => setTimeout(resolve, 120));
    stop();
    expect(reasons).toEqual(["executable removed"]);
  });
});
