import { readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { writePrivateFileAtomicSync } from "./private-files.js";

/**
 * ADR-0075 §2: how `jagentdesk open` reaches a desktop app that is already running without
 * starting another copy of it. The app's main process listens on loopback while it runs and writes
 * where in `desktop-app.json` (owner-only) in its daemon home. The CLI posts the request there;
 * no file, a dead pid or a refused connection means the app is not running.
 */
export const DESKTOP_HANDOFF_FILE = "desktop-app.json";
export const DESKTOP_HANDOFF_ROUTE = "/open";

export const DesktopHandoffRecordSchema = z.object({
  pid: z.number().int(),
  url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  token: z.string().min(16),
});

export type DesktopHandoffRecord = z.infer<typeof DesktopHandoffRecordSchema>;

export const DesktopHandoffRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project"), path: z.string().min(1) }),
  z.object({ kind: z.literal("agent"), link: z.string().min(1) }),
]);

export type DesktopHandoffRequest = z.infer<typeof DesktopHandoffRequestSchema>;

export type DesktopHandoffResult =
  | { status: "opened" }
  | { status: "not-running" }
  | { status: "rejected"; message: string };

/**
 * The daemon homes a running desktop app may have written its record to: JAGENTDESK_HOME when set
 * (every agent inherits the desktop daemon's), else the desktop app's default home.
 */
export function desktopHandoffHomes(input: {
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homedir?: string;
}): string[] {
  if (input.env.JAGENTDESK_HOME) return [path.resolve(input.env.JAGENTDESK_HOME)];
  const platform = input.platform ?? process.platform;
  const home = input.homedir ?? os.homedir();
  if (platform === "darwin") {
    return [path.join(home, "Library", "Application Support", "JAgentDesk", "daemon")];
  }
  if (platform === "win32") {
    const appData = input.env.APPDATA ?? path.join(home, "AppData", "Roaming");
    return [path.join(appData, "JAgentDesk", "daemon")];
  }
  const config = input.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return [path.join(config, "JAgentDesk", "daemon")];
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function readDesktopHandoffRecord(home: string): DesktopHandoffRecord | null {
  let raw: string;
  try {
    raw = readFileSync(path.join(home, DESKTOP_HANDOFF_FILE), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = DesktopHandoffRecordSchema.safeParse(parsed);
  return record.success && isAlive(record.data.pid) ? record.data : null;
}

export function writeDesktopHandoffRecord(home: string, record: DesktopHandoffRecord): void {
  writePrivateFileAtomicSync(path.join(home, DESKTOP_HANDOFF_FILE), `${JSON.stringify(record)}\n`);
}

/** Removes the record only when it is still this process's. */
export function removeDesktopHandoffRecord(home: string, pid: number): void {
  const file = path.join(home, DESKTOP_HANDOFF_FILE);
  try {
    const current = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown };
    if (current.pid !== pid) return;
    rmSync(file, { force: true });
  } catch {
    // Already gone or unreadable: nothing of ours to remove.
  }
}

/** Sends the request to a running desktop app. Never starts one. */
export async function handOffToDesktopApp(input: {
  request: DesktopHandoffRequest;
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<DesktopHandoffResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  for (const home of desktopHandoffHomes({ env: input.env })) {
    const record = readDesktopHandoffRecord(home);
    if (!record) continue;
    try {
      const response = await fetchImpl(`${record.url}${DESKTOP_HANDOFF_ROUTE}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${record.token}` },
        body: JSON.stringify(input.request),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) return { status: "opened" };
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
      const message = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
      return { status: "rejected", message };
    } catch {
      // The app quit after writing its record: try the next home.
    }
  }
  return { status: "not-running" };
}
