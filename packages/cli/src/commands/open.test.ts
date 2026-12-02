import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopHandoffRequest,
  DesktopHandoffResult,
} from "@jagentdesk/server/desktop-handoff";
import {
  DESKTOP_NOT_RUNNING_MESSAGE,
  mayLaunchDesktop,
  openDesktopWithProject,
  openInDesktop,
  type OpenDesktopDeps,
} from "./open.js";

class FakeDesktop {
  readonly handedOff: DesktopHandoffRequest[] = [];
  readonly launches: string[][] = [];
  constructor(private readonly result: DesktopHandoffResult) {}

  deps(env: NodeJS.ProcessEnv, interactive: boolean): OpenDesktopDeps {
    return {
      env,
      interactive,
      handOff: async (request) => {
        this.handedOff.push(request);
        return this.result;
      },
      launch: (args) => {
        this.launches.push(args);
      },
    };
  }
}

describe("jagentdesk open (ADR-0075 §2)", () => {
  it("only an interactive user outside an agent may start the app", () => {
    expect(mayLaunchDesktop({ env: {}, interactive: true })).toBe(true);
    expect(mayLaunchDesktop({ env: {}, interactive: false })).toBe(false);
    expect(mayLaunchDesktop({ env: { JAGENTDESK_AGENT_ID: "a1" }, interactive: true })).toBe(false);
  });

  it.each([
    ["from an agent", { JAGENTDESK_AGENT_ID: "a1" }, true],
    ["without a TTY", {}, false],
  ])("%s, with the app not running, starts nothing", async (_label, env, interactive) => {
    const desktop = new FakeDesktop({ status: "not-running" });
    await expect(
      openInDesktop({ kind: "project", path: "/p" }, ["/p"], desktop.deps(env, interactive)),
    ).rejects.toThrow(DESKTOP_NOT_RUNNING_MESSAGE);
    expect(desktop.handedOff).toEqual([{ kind: "project", path: "/p" }]);
    expect(desktop.launches).toEqual([]);
  });

  it("from an agent, with the app running, hands the request to it", async () => {
    const desktop = new FakeDesktop({ status: "opened" });
    await openInDesktop(
      { kind: "agent", link: "jagentdesk://agent/x" },
      ["jagentdesk://agent/x"],
      desktop.deps({ JAGENTDESK_AGENT_ID: "a1" }, false),
    );
    expect(desktop.handedOff).toEqual([{ kind: "agent", link: "jagentdesk://agent/x" }]);
    expect(desktop.launches).toEqual([]);
  });

  it("from a user's terminal, starts the app only when it is not running", async () => {
    const running = new FakeDesktop({ status: "opened" });
    await openInDesktop({ kind: "project", path: "/p" }, ["/p"], running.deps({}, true));
    expect(running.launches).toEqual([]);
    const stopped = new FakeDesktop({ status: "not-running" });
    await openInDesktop({ kind: "project", path: "/p" }, ["/p"], stopped.deps({}, true));
    expect(stopped.launches).toEqual([["/p"]]);
  });

  it("reports a request the running app refused", async () => {
    const desktop = new FakeDesktop({ status: "rejected", message: "Not a folder: /p" });
    await expect(
      openInDesktop({ kind: "project", path: "/p" }, ["/p"], desktop.deps({}, true)),
    ).rejects.toThrow("Not a folder: /p");
    expect(desktop.launches).toEqual([]);
  });
});

describe("jagentdesk open from a detached agent process", () => {
  let root: string;
  let saved: NodeJS.ProcessEnv;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "cli-open-"));
    saved = { ...process.env };
  });

  afterEach(() => {
    process.env = saved;
    process.exitCode = undefined;
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it("never runs `open -a JAgentDesk` when the app is not running", async () => {
    // A stand-in `open` first on PATH records what the CLI would have launched; the real
    // /usr/bin/open never runs here.
    const fakeBin = path.join(root, "bin");
    const callLog = path.join(root, "open-calls.log");
    mkdirSync(fakeBin);
    writeFileSync(path.join(fakeBin, "open"), `#!/bin/sh\necho "open $*" >> "${callLog}"\n`, {
      mode: 0o755,
    });
    const workspace = path.join(root, "workspace");
    mkdirSync(workspace);
    process.env.PATH = `${fakeBin}:/usr/bin:/bin`;
    process.env.JAGENTDESK_HOME = path.join(root, "home");
    process.env.JAGENTDESK_AGENT_ID = "11111111-2222-4333-8444-555555555555";
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await openDesktopWithProject(workspace);
    // A launch is a detached spawn; give it time to show up.
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(existsSync(callLog) ? readFileSync(callLog, "utf8") : "").toBe("");
    expect(process.exitCode).toBe(1);
    expect(stderr).toHaveBeenCalledWith(`${DESKTOP_NOT_RUNNING_MESSAGE}\n`);
  });
});
