import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { parseWorktreeAdds, worktreeAddsOfToolCall } from "./worktree-commands.js";

const HDC = "/work/hdc";
const context = { cwd: HDC, home: "/Users/me" };

function paths(command: string, cwd: string | null = HDC): string[] {
  return parseWorktreeAdds(command, { cwd, home: "/Users/me" }).map((add) => add.path);
}

describe("parseWorktreeAdds", () => {
  it("reads `git -C <repo> worktree add` against the repo folder (A3.18.6)", () => {
    expect(parseWorktreeAdds("git -C repoA worktree add ../.wt/repoA-x -b x", context)).toEqual([
      { path: "/work/hdc/.wt/repoA-x", repoDir: "/work/hdc/repoA" },
    ]);
  });

  it("follows `cd <repo> &&` before the add (A3.18.6)", () => {
    expect(
      parseWorktreeAdds("cd repoB && git worktree add -b y ../.wt/repoB-y main", context),
    ).toEqual([{ path: "/work/hdc/.wt/repoB-y", repoDir: "/work/hdc/repoB" }]);
  });

  it("takes the first argument as the path wherever the options are", () => {
    expect(paths("git worktree add -b feat --lock --reason 'keep it' ../wt-a origin/main")).toEqual(
      ["/work/wt-a"],
    );
    expect(paths("git worktree add ../wt-b -B feat")).toEqual(["/work/wt-b"]);
    expect(paths("git worktree add --detach -- ../-odd")).toEqual(["/work/-odd"]);
  });

  it("keeps absolute paths, quotes and ~", () => {
    expect(paths('git -C /src/app worktree add "/tmp/my wt" -b z')).toEqual(["/tmp/my wt"]);
    expect(paths("git worktree add ~/wts/one", null)).toEqual(["/Users/me/wts/one"]);
  });

  it("applies several -C in order and git's global options", () => {
    expect(
      parseWorktreeAdds("git -c core.hooksPath=/dev/null -C repos -C app worktree add ../wt", {
        cwd: HDC,
        home: null,
      }),
    ).toEqual([{ path: "/work/hdc/repos/wt", repoDir: "/work/hdc/repos/app" }]);
  });

  it("reads every add of a command line and inside `sh -c`", () => {
    expect(
      paths(
        "git -C a worktree add ../.wt/a-1 -b one; cd b && git worktree add ../.wt/b-1 && npm ci",
      ),
    ).toEqual(["/work/hdc/.wt/a-1", "/work/hdc/.wt/b-1"]);
    expect(paths(`bash -lc "cd repoC && git worktree add ../.wt/c-1"`)).toEqual([
      "/work/hdc/.wt/c-1",
    ]);
  });

  it("works with nice/env wrappers and a git path", () => {
    expect(paths("GIT_TRACE=0 nice -n 15 /usr/bin/git worktree add ../w")).toEqual(["/work/w"]);
  });

  it("reads nothing it cannot be sure of", () => {
    expect(paths("git worktree add $WT -b x")).toEqual([]);
    expect(paths("git worktree add ../wt-$(date +%s)")).toEqual([]);
    expect(paths("(cd repoA && git worktree add ../wt)")).toEqual([]);
    expect(paths("git --git-dir=/x/.git worktree add ../wt")).toEqual([]);
    expect(paths("git -C $REPO worktree add ../wt")).toEqual([]);
    expect(paths("cd $REPO && git worktree add ../wt")).toEqual([]);
    expect(paths("git worktree add ../wt", null)).toEqual([]);
  });

  it("ignores other git and worktree commands", () => {
    expect(paths("git worktree list --porcelain")).toEqual([]);
    expect(paths("git worktree remove ../wt")).toEqual([]);
    expect(paths("git add worktree ../x")).toEqual([]);
    expect(paths("echo git worktree add ../wt")).toEqual([]);
    expect(paths("git worktree add -b only-a-branch")).toEqual([]);
  });
});

function shellCall(
  status: "completed" | "failed" | "running",
  command: string,
  extra: { cwd?: string; output?: string } = {},
): AgentTimelineItem {
  return {
    type: "tool_call",
    callId: "c1",
    name: "Bash",
    status,
    error: null,
    detail: { type: "shell", command, ...extra },
  } as AgentTimelineItem;
}

describe("worktreeAddsOfToolCall", () => {
  const agent = { agentCwd: HDC, home: null };

  it("uses the call's own folder, else the agent's", () => {
    expect(
      worktreeAddsOfToolCall(
        shellCall("completed", "git worktree add ../wt", { cwd: "/r/app" }),
        agent,
      ),
    ).toEqual([{ path: "/r/wt", repoDir: "/r/app" }]);
    expect(
      worktreeAddsOfToolCall(shellCall("completed", "git -C a worktree add ../wt"), agent),
    ).toEqual([{ path: "/work/hdc/wt", repoDir: "/work/hdc/a" }]);
  });

  it("skips running calls and failed calls whose git did not prepare the worktree", () => {
    expect(worktreeAddsOfToolCall(shellCall("running", "git worktree add ../wt"), agent)).toEqual(
      [],
    );
    expect(
      worktreeAddsOfToolCall(
        shellCall("failed", "git -C a worktree add ../wt", {
          output: "fatal: '../wt' already exists",
        }),
        agent,
      ),
    ).toEqual([]);
    expect(
      worktreeAddsOfToolCall(
        shellCall("failed", "git -C a worktree add ../wt && npm ci", {
          output: "Preparing worktree (new branch 'wt')\nnpm ERR! missing package.json",
        }),
        agent,
      ),
    ).toEqual([{ path: "/work/hdc/wt", repoDir: "/work/hdc/a" }]);
  });

  it("ignores tool calls that are not shell calls", () => {
    const read = {
      type: "tool_call",
      callId: "r",
      name: "Read",
      status: "completed",
      error: null,
      detail: { type: "read", filePath: "git worktree add ../wt" },
    } as AgentTimelineItem;
    expect(worktreeAddsOfToolCall(read, agent)).toEqual([]);
  });
});
