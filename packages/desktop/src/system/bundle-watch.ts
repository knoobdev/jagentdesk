import { readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * ADR-0075 §4: the running app notices when its own bundle is removed or replaced (the user
 * deleted the app and installed a new one while it ran). It then stops the daemon it manages and
 * quits, so an old daemon never keeps running against a replaced binary.
 */

export interface BundleSnapshot {
  /** Inode of the executable, null when it is gone. */
  ino: number | null;
  /** CFBundleShortVersionString of the bundle's Info.plist on macOS; null elsewhere or unreadable. */
  version: string | null;
}

/** `Contents/Info.plist` next to `Contents/MacOS/<exe>`. */
export function infoPlistPath(exePath: string, platform: NodeJS.Platform): string | null {
  if (platform !== "darwin") return null;
  return path.resolve(path.dirname(exePath), "..", "Info.plist");
}

export function readPlistVersion(plistPath: string | null): string | null {
  if (!plistPath) return null;
  try {
    const xml = readFileSync(plistPath, "utf8");
    const match = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(xml);
    return match?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

export function snapshotBundle(exePath: string, platform: NodeJS.Platform): BundleSnapshot {
  let ino: number | null = null;
  try {
    ino = statSync(exePath).ino;
  } catch {
    ino = null;
  }
  return { ino, version: readPlistVersion(infoPlistPath(exePath, platform)) };
}

/** Why the bundle no longer is the one that started, or null while it still is. */
export function bundleChange(start: BundleSnapshot, now: BundleSnapshot): string | null {
  if (now.ino === null) return "executable removed";
  if (start.ino !== null && now.ino !== start.ino) return "executable replaced";
  if (start.version && now.version !== start.version) {
    return `version on disk ${now.version ?? "unreadable"}, running ${start.version}`;
  }
  return null;
}

export function startBundleWatch(input: {
  exePath: string;
  platform?: NodeJS.Platform;
  intervalMs?: number;
  onChange: (reason: string) => void;
}): () => void {
  const platform = input.platform ?? process.platform;
  const start = snapshotBundle(input.exePath, platform);
  if (start.ino === null) return () => undefined;
  let fired = false;
  const timer = setInterval(() => {
    if (fired) return;
    const reason = bundleChange(start, snapshotBundle(input.exePath, platform));
    if (!reason) return;
    fired = true;
    clearInterval(timer);
    input.onChange(reason);
  }, input.intervalMs ?? 10_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
