import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopHandoffRequest } from "@jagentdesk/server/desktop-handoff";
import { startDesktopHandoffServer, type DesktopHandoffServer } from "./desktop-handoff-server";

function post(input: {
  url: string;
  token: string;
  body: unknown;
  host?: string;
}): Promise<{ status: number; body: string }> {
  const target = new URL(`${input.url}/open`);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: "POST",
        headers: {
          host: input.host ?? target.host,
          authorization: `Bearer ${input.token}`,
          "content-type": "application/json",
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(input.body));
  });
}

describe("desktop hand-off server (ADR-0075 §2)", () => {
  let home: string;
  let server: DesktopHandoffServer | null = null;
  const requests: DesktopHandoffRequest[] = [];

  beforeEach(async () => {
    home = mkdtempSync(path.join(os.tmpdir(), "handoff-server-"));
    requests.length = 0;
    server = await startDesktopHandoffServer({
      home,
      onRequest: async (request) => {
        requests.push(request);
        return request.kind === "project" && request.path === "/missing"
          ? { ok: false, message: "Not a folder: /missing" }
          : { ok: true };
      },
    });
  });

  afterEach(() => {
    server?.close();
    rmSync(home, { recursive: true, force: true });
  });

  function record(): { pid: number; url: string; token: string } {
    return JSON.parse(readFileSync(path.join(home, "desktop-app.json"), "utf8"));
  }

  it("takes a project or agent link from the CLI with the token from its record", async () => {
    const { url, token, pid } = record();
    expect(pid).toBe(process.pid);
    expect(url).toBe(server!.url);
    expect((await post({ url, token, body: { kind: "project", path: "/work" } })).status).toBe(200);
    const link = "jagentdesk://agent/abc";
    expect((await post({ url, token, body: { kind: "agent", link } })).status).toBe(200);
    expect(requests).toEqual([
      { kind: "project", path: "/work" },
      { kind: "agent", link },
    ]);
  });

  it("refuses a wrong token, a rebound Host and a malformed body; passes on app errors", async () => {
    const { url, token } = record();
    const body = { kind: "project", path: "/work" };
    expect((await post({ url, token: "x".repeat(48), body })).status).toBe(401);
    expect((await post({ url, token, body, host: "evil.test" })).status).toBe(403);
    expect((await post({ url, token, body: { kind: "shell" } })).status).toBe(400);
    const refused = await post({ url, token, body: { kind: "project", path: "/missing" } });
    expect(refused).toEqual({
      status: 400,
      body: JSON.stringify({ ok: false, message: "Not a folder: /missing" }),
    });
    expect(requests).toEqual([{ kind: "project", path: "/missing" }]);
  });

  it("removes its record when closed", () => {
    server!.close();
    server = null;
    expect(() => readFileSync(path.join(home, "desktop-app.json"), "utf8")).toThrow();
  });
});
