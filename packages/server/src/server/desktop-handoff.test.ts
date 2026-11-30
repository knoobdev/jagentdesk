import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DESKTOP_HANDOFF_FILE,
  desktopHandoffHomes,
  handOffToDesktopApp,
  readDesktopHandoffRecord,
  removeDesktopHandoffRecord,
  writeDesktopHandoffRecord,
} from "./desktop-handoff.js";

const TOKEN = "0123456789abcdef0123456789abcdef";

describe("desktop hand-off (ADR-0075 §2)", () => {
  let home: string;
  let server: Server | null = null;
  const received: { authorization: string | undefined; body: unknown }[] = [];

  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), "desktop-handoff-"));
    received.length = 0;
  });

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    rmSync(home, { recursive: true, force: true });
  });

  async function listen(status = 200): Promise<string> {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        received.push({ authorization: req.headers.authorization, body: JSON.parse(raw) });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(status === 200 ? { ok: true } : { message: "Not a folder" }));
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("hands a request to the app that wrote the record", async () => {
    writeDesktopHandoffRecord(home, { pid: process.pid, url: await listen(), token: TOKEN });
    expect(statSync(path.join(home, DESKTOP_HANDOFF_FILE)).mode & 0o777).toBe(0o600);
    const result = await handOffToDesktopApp({
      request: { kind: "project", path: "/work/repo" },
      env: { JAGENTDESK_HOME: home },
    });
    expect(result).toEqual({ status: "opened" });
    expect(received).toEqual([
      { authorization: `Bearer ${TOKEN}`, body: { kind: "project", path: "/work/repo" } },
    ]);
  });

  it("passes on what the app refused", async () => {
    writeDesktopHandoffRecord(home, { pid: process.pid, url: await listen(400), token: TOKEN });
    const result = await handOffToDesktopApp({
      request: { kind: "project", path: "/nope" },
      env: { JAGENTDESK_HOME: home },
    });
    expect(result).toEqual({ status: "rejected", message: "Not a folder" });
  });

  it("is not running with no record, a dead pid or a closed port", async () => {
    const env = { JAGENTDESK_HOME: home };
    const request = { kind: "project" as const, path: "/p" };
    expect(await handOffToDesktopApp({ request, env })).toEqual({ status: "not-running" });

    // A pid that cannot exist on any supported platform.
    writeFileSync(
      path.join(home, DESKTOP_HANDOFF_FILE),
      JSON.stringify({ pid: 2 ** 22 + 7, url: "http://127.0.0.1:1", token: TOKEN }),
    );
    expect(readDesktopHandoffRecord(home)).toBeNull();
    expect(await handOffToDesktopApp({ request, env })).toEqual({ status: "not-running" });

    const url = await listen();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    writeDesktopHandoffRecord(home, { pid: process.pid, url, token: TOKEN });
    expect(await handOffToDesktopApp({ request, env })).toEqual({ status: "not-running" });
  });

  it("removes only its own record", () => {
    writeDesktopHandoffRecord(home, { pid: process.pid, url: "http://127.0.0.1:9", token: TOKEN });
    removeDesktopHandoffRecord(home, process.pid + 1);
    expect(readDesktopHandoffRecord(home)).not.toBeNull();
    removeDesktopHandoffRecord(home, process.pid);
    expect(readDesktopHandoffRecord(home)).toBeNull();
  });

  it("looks in JAGENTDESK_HOME, else the desktop app's own home", () => {
    expect(desktopHandoffHomes({ env: { JAGENTDESK_HOME: "/h" } })).toEqual(["/h"]);
    expect(desktopHandoffHomes({ env: {}, platform: "darwin", homedir: "/Users/u" })).toEqual([
      "/Users/u/Library/Application Support/JAgentDesk/daemon",
    ]);
    expect(desktopHandoffHomes({ env: {}, platform: "linux", homedir: "/home/u" })).toEqual([
      "/home/u/.config/JAgentDesk/daemon",
    ]);
  });
});
