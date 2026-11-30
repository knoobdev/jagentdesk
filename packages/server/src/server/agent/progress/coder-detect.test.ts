import { describe, expect, test } from "vitest";
import { coderCliOfProcess, detectCoders } from "./coder-detect.js";

const context = { cwd: "/work/repo", home: "/Users/me" };

describe("detectCoders", () => {
  test("a backgrounded claude -p with its output redirected and a prompt file", () => {
    const [coder] = detectCoders({
      ...context,
      command: 'claude -p "$(cat /tmp/briefs/api-tests.md)" > /tmp/logA 2>&1 &',
    });
    expect(coder).toMatchObject({
      cli: "claude",
      logPath: "/tmp/logA",
      promptFile: "/tmp/briefs/api-tests.md",
      workdir: "/work/repo",
    });
  });

  test("two coders in one command, each with its own log and folder", () => {
    const coders = detectCoders({
      ...context,
      command:
        "cd ../wt-a && nohup claude -p 'Fix the login form' > a.log 2>&1 &\n" +
        "codex exec -C /work/wt-b --full-auto < prompts/b.md >> /tmp/b.log 2>&1 &",
    });
    expect(coders).toHaveLength(2);
    expect(coders[0]).toMatchObject({
      cli: "claude",
      workdir: "/work/wt-a",
      logPath: "/work/wt-a/a.log",
      prompt: "Fix the login form",
    });
    expect(coders[1]).toMatchObject({
      cli: "codex",
      workdir: "/work/wt-b",
      logPath: "/tmp/b.log",
      promptFile: "/work/repo/prompts/b.md",
    });
  });

  test("opencode run, gemini -p, ccs profiles and a tee'd log", () => {
    expect(
      detectCoders({ ...context, command: "opencode run 'add tests' | tee -a ~/x.log" })[0],
    ).toMatchObject({ cli: "opencode", logPath: "/Users/me/x.log" });
    expect(detectCoders({ ...context, command: "gemini -p hi > g.log" })[0]).toMatchObject({
      cli: "gemini",
      logPath: "/work/repo/g.log",
    });
    expect(detectCoders({ ...context, command: "ccs glm -p task > c.log &" })[0]).toMatchObject({
      cli: "claude",
    });
  });

  test("interactive runs and other commands are not coders", () => {
    expect(detectCoders({ ...context, command: "claude --version" })).toEqual([]);
    expect(detectCoders({ ...context, command: "codex login" })).toEqual([]);
    expect(detectCoders({ ...context, command: "npm test > t.log" })).toEqual([]);
    expect(detectCoders({ ...context, command: "echo 'claude -p x'" })).toEqual([]);
  });

  test("a heredoc prompt does not hide the redirect", () => {
    const [coder] = detectCoders({
      ...context,
      command: "claude -p > /tmp/h.log 2>&1 <<'EOF'\nDo the thing & more\nEOF\necho started",
    });
    expect(coder).toMatchObject({ cli: "claude", logPath: "/tmp/h.log" });
  });

  test("a variable redirect target is not resolved", () => {
    const [coder] = detectCoders({ ...context, command: 'claude -p x > "$LOG" &' });
    expect(coder.logPath).toBeNull();
  });
});

describe("coderCliOfProcess", () => {
  test("reads the CLI a live process runs, through its interpreter", () => {
    expect(coderCliOfProcess("/opt/homebrew/bin/node /tmp/fake/claude -p apply the plan")).toBe(
      "claude",
    );
    expect(
      coderCliOfProcess("node /usr/lib/node_modules/@openai/codex/bin/codex.js exec fix"),
    ).toBe("codex");
    expect(coderCliOfProcess("/Users/me/.local/bin/claude --print --model x")).toBe("claude");
    expect(coderCliOfProcess("opencode run hello")).toBe("opencode");
  });

  test("is null for interactive runs and other programs", () => {
    expect(coderCliOfProcess("claude")).toBeNull();
    expect(coderCliOfProcess("zsh runs/launch-apply.sh X")).toBeNull();
    expect(coderCliOfProcess("sleep 120")).toBeNull();
  });
});
