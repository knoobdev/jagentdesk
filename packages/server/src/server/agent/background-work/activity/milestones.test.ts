import { describe, expect, test } from "vitest";
import {
  isErrorLine,
  MilestoneTracker,
  parseResultLine,
  parseProgress,
  parseTestSummary,
  phaseOfCommand,
} from "./milestones.js";

// Output shaped like what each tool really prints (non-TTY, as a background task writes it).

describe("parseProgress", () => {
  test.each([
    ["Running test 2/4: test/b.test.js", { current: 2, total: 4, unit: "tests" }],
    ["Step 3 of 7: Installing dependencies", { current: 3, total: 7, unit: "steps" }],
    ["[3/12] Linking CXX executable app", { current: 3, total: 12, unit: "steps" }],
    [
      "    Building [=======>          ] 45/120: serde_json",
      { current: 45, total: 120, unit: "steps" },
    ],
    ["Processed 30/90 files", { current: 30, total: 90, unit: "files" }],
    ["tests/test_api.py::test_login PASSED                               [ 45%]", { percent: 45 }],
    ["<s> [webpack.Progress] 62% building 12/30 entries 40/90 dependencies", { percent: 62 }],
    ["62% building 12/30 entries", { percent: 62 }],
    ["Downloading 30%", { percent: 30 }],
  ])("%s", (line, expected) => {
    expect(parseProgress(line)).toEqual(expected);
  });

  test.each([
    "All files |   85.3 |    70.1 |   90.2 |   85.3 |",
    "Released on 11/29 with 3 fixes",
    "Tests: 4 passed, 0 failed",
    " ✓ test/a.test.ts (3 tests) 4ms",
    "copied 5/3 items",
  ])("no progress in %s", (line) => {
    expect(parseProgress(line)).toBeNull();
  });
});

describe("parseTestSummary", () => {
  test("jest", () => {
    expect(parseTestSummary("Tests:       2 failed, 45 passed, 47 total")).toEqual({
      counts: { failed: 2, passed: 45, total: 47 },
      partial: false,
    });
    expect(parseTestSummary("Test Suites: 1 failed, 2 passed, 3 total")).toBeNull();
  });

  test("vitest", () => {
    expect(parseTestSummary("      Tests  45 passed | 2 failed (47)")).toEqual({
      counts: { passed: 45, failed: 2, total: 47 },
      partial: false,
    });
    expect(parseTestSummary(" Test Files  2 passed (2)")).toBeNull();
  });

  test("pytest", () => {
    expect(
      parseTestSummary(
        "=================== 45 passed, 2 failed, 1 skipped in 1.23s ===================",
      ),
    ).toEqual({ counts: { passed: 45, failed: 2, skipped: 1 }, partial: false });
  });

  test("cargo", () => {
    expect(
      parseTestSummary(
        "test result: FAILED. 45 passed; 2 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.20s",
      ),
    ).toEqual({ counts: { passed: 45, failed: 2, skipped: 1 }, partial: false });
  });

  test("go test packages", () => {
    expect(parseTestSummary("ok  \texample.com/app/store\t0.123s")).toEqual({
      counts: { passed: 1, unit: "packages" },
      partial: true,
    });
    expect(parseTestSummary("FAIL\texample.com/app/api\t0.045s")?.counts).toEqual({
      failed: 1,
      unit: "packages",
    });
  });

  test("mocha and node --test footers", () => {
    expect(parseTestSummary("  45 passing (2s)")?.counts).toEqual({ passed: 45 });
    expect(parseTestSummary("  2 failing")?.counts).toEqual({ failed: 2 });
    expect(parseTestSummary("# pass 4")?.counts).toEqual({ passed: 4 });
    expect(parseTestSummary("ℹ fail 0")?.counts).toEqual({ failed: 0 });
  });

  test("plain summary a script prints", () => {
    expect(parseTestSummary("Tests: 4 passed, 0 failed")?.counts).toEqual({
      passed: 4,
      failed: 0,
    });
  });
});

describe("parseResultLine", () => {
  test.each([
    ["webpack 5.90.3 compiled successfully in 1234 ms", { kind: "build", status: "ok" }],
    ["webpack 5.90.3 compiled with 2 errors in 812 ms", { kind: "build", status: "failed" }],
    ["✓ built in 1.23s", { kind: "build", status: "ok" }],
    ["Failed to compile.", { kind: "build", status: "failed" }],
    ["added 120 packages, and audited 121 packages in 3s", { kind: "install", total: 120 }],
    ["up to date, audited 121 packages in 612ms", { kind: "install", total: 0 }],
  ])("%s", (line, expected) => {
    expect(parseResultLine(line)).toEqual(expected);
  });

  test("vite's other lines are not results", () => {
    expect(parseResultLine("✓ 34 modules transformed.")).toBeNull();
    expect(parseResultLine("dist/assets/index-4f1c.js   143.36 kB │ gzip: 46.10 kB")).toBeNull();
  });
});

describe("isErrorLine", () => {
  test.each([
    "Error: Cannot find module './missing'",
    "TypeError: Cannot read properties of undefined (reading 'id')",
    "FAIL test/b.test.js",
    "npm ERR! code ELIFECYCLE",
    "npm error Lifecycle script `test` failed with error:",
    "error[E0308]: mismatched types",
    "ERROR in ./src/index.ts 3:0-21",
    "--- FAIL: TestLogin (0.00s)",
    "E       assert 1 == 2",
    "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "Traceback (most recent call last):",
  ])("%s", (line) => {
    expect(isErrorLine(line)).toBe(true);
  });

  test.each(["PASS test/a.test.js", "0 errors, 0 warnings", "ok 1 - adds", "  45 passing (2s)"])(
    "not %s",
    (line) => {
      expect(isErrorLine(line)).toBe(false);
    },
  );
});

describe("phaseOfCommand", () => {
  test.each([
    ["npm install", "install"],
    ["npm ci --no-audit", "install"],
    ["pip install -r requirements.txt", "install"],
    ["npm run build", "build"],
    ["node /repo/node_modules/.bin/tsc -p .", "build"],
    ["cargo build --release", "build"],
    ["npm test", "test"],
    ["node /repo/node_modules/vitest/vitest.mjs run", "test"],
    ["python -m pytest -x", "test"],
    ["go test ./...", "test"],
    ["node /repo/node_modules/.bin/eslint .", "lint"],
  ])("%s", (command, phase) => {
    expect(phaseOfCommand(command)).toBe(phase);
  });

  test("an unknown command has no phase", () => {
    expect(phaseOfCommand("sleep 30")).toBeNull();
  });
});

describe("MilestoneTracker", () => {
  function tracker() {
    let now = Date.parse("2026-11-29T12:00:00.000Z");
    const milestones = new MilestoneTracker(() => now);
    return { milestones, advance: (ms: number) => (now += ms) };
  }

  test("a sequential test run: progress grows, phases, summary and first error", () => {
    const { milestones, advance } = tracker();
    milestones.observeCommands(["sh -c npm test", "npm test"]);
    milestones.pushOutput("redirect:0", "> sample@1.0.0 test\n> node scripts/run-tests.js\n\n");
    milestones.pushOutput("redirect:0", "Running test 1/3: test/a.test.js\nok\nRunning te");
    expect(milestones.progress).toEqual({ current: 1, total: 3, unit: "tests" });
    advance(2000);
    milestones.pushOutput("redirect:0", "st 2/3: test/b.test.js\nError: expected 2 to be 3\n");
    expect(milestones.progress).toEqual({ current: 2, total: 3, unit: "tests" });
    milestones.pushOutput("redirect:0", "Running test 3/3: test/c.test.js\nError: second\n");
    advance(2000);
    milestones.pushOutput("redirect:0", "Tests: 2 passed, 1 failed\n");
    milestones.finish({ status: "failed", exitCode: 1 });
    expect(milestones.milestones).toEqual([
      { at: "2026-11-29T12:00:00.000Z", kind: "phase", phase: "test" },
      { at: "2026-11-29T12:00:02.000Z", kind: "error", text: "Error: expected 2 to be 3" },
      { at: "2026-11-29T12:00:04.000Z", kind: "tests", passed: 2, failed: 1 },
      { at: "2026-11-29T12:00:04.000Z", kind: "end", status: "failed", exitCode: 1 },
    ]);
  });

  test("ANSI colors and carriage-return redraws", () => {
    const { milestones } = tracker();
    milestones.pushOutput("provider", "\u001b[32m 10% building\r 55% building\r\u001b[0m");
    milestones.pushOutput("provider", " 80% building\n");
    expect(milestones.progress).toEqual({ percent: 80 });
  });

  test("mocha footers merge into one summary", () => {
    const { milestones } = tracker();
    milestones.pushOutput("provider", "\n  45 passing (2s)\n  1 pending\n  2 failing\n\n  1) a\n");
    expect(milestones.milestones.filter((item) => item.kind === "tests")).toEqual([
      { at: expect.any(String), kind: "tests", passed: 45, skipped: 1, failed: 2 },
    ]);
  });

  test("go test package lines add up", () => {
    const { milestones } = tracker();
    milestones.pushOutput(
      "provider",
      "ok  \texample.com/a\t0.1s\nok  \texample.com/b\t(cached)\nFAIL\texample.com/c\t0.2s\n",
    );
    expect(milestones.milestones.filter((item) => item.kind === "tests")).toEqual([
      { at: expect.any(String), kind: "tests", passed: 2, failed: 1, unit: "packages" },
    ]);
  });

  test("the error line is masked", () => {
    const { milestones } = tracker();
    milestones.pushOutput("provider", "Error: login failed for --token abc123\n");
    expect(milestones.milestones[0]).toMatchObject({
      kind: "error",
      text: "Error: login failed for --token ••••",
    });
  });

  test("the revision moves only on a change", () => {
    const { milestones } = tracker();
    const start = milestones.revision;
    milestones.pushOutput("provider", "plain line\n");
    expect(milestones.revision).toBe(start);
    milestones.pushOutput("provider", "Step 1 of 2\n");
    expect(milestones.revision).toBe(start + 1);
    milestones.pushOutput("provider", "Step 1 of 2 again\n");
    expect(milestones.revision).toBe(start + 1);
  });
});
