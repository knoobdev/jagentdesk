import { createInstance } from "i18next";
import { beforeAll, describe, expect, test } from "vitest";
import { en } from "@/i18n/resources/en";
import {
  formatBytes,
  milestoneText,
  processIconKind,
  progressFraction,
  progressLabel,
  statusChipLabel,
  usageLine,
} from "./present";

let t: (key: string, options?: Record<string, unknown>) => string;

beforeAll(async () => {
  const instance = createInstance();
  await instance.init({ lng: "en", resources: { en: { translation: en } } });
  t = (key, options) => instance.t(key, options);
});

describe("progress", () => {
  test("a bar only for a clear N/M or percentage", () => {
    expect(progressFraction({ current: 45, total: 120, unit: "tests" })).toBeCloseTo(0.375);
    expect(progressFraction({ percent: 62 })).toBe(0.62);
    expect(progressFraction({ current: 3 })).toBeNull();
    expect(progressFraction(undefined)).toBeNull();
  });

  test("labels", () => {
    expect(progressLabel(t, { current: 45, total: 120, unit: "tests" })).toBe("45 / 120 tests");
    expect(progressLabel(t, { percent: 61.6 })).toBe("62%");
    expect(progressLabel(t, { current: 2, total: 5, unit: "chunks" })).toBe("2 / 5 chunks");
  });
});

describe("milestoneText", () => {
  const at = "2026-11-29T12:04:00.000Z";
  test.each([
    [{ at, kind: "phase", phase: "install" }, "Installing dependencies"],
    [{ at, kind: "tests", passed: 45, failed: 2 }, "Tests: 45 passed, 2 failed"],
    [{ at, kind: "tests", passed: 2, failed: 1, unit: "packages" }, "Packages: 2 passed, 1 failed"],
    [{ at, kind: "error", text: "Error: boom" }, "First error: Error: boom"],
    [{ at, kind: "build", status: "ok" }, "Build succeeded"],
    [{ at, kind: "install", total: 120 }, "Installed 120 packages"],
    [{ at, kind: "end", status: "finished", exitCode: 0 }, "Finished"],
    [{ at, kind: "end", status: "failed", exitCode: 1 }, "Failed · exit 1"],
  ])("%j", (milestone, text) => {
    expect(milestoneText(t, milestone)).toBe(text);
  });

  test("unknown kinds and phases are skipped", () => {
    expect(milestoneText(t, { at, kind: "future" })).toBeNull();
    expect(milestoneText(t, { at, kind: "phase", phase: "deploy" })).toBeNull();
  });
});

describe("cards", () => {
  const base = {
    pid: 1,
    parentPid: null,
    name: "npm",
    executable: "node",
    command: "npm test",
    state: "running",
    exitCode: null,
    cpuPercent: 12.34,
    memoryBytes: 48 * 1024 * 1024,
    startedAt: "2026-11-29T12:00:00.000Z",
    endedAt: null,
  };
  const now = Date.parse("2026-11-29T12:01:05.000Z");

  test("usage line while running and after", () => {
    expect(usageLine(t, base, now)).toBe("12% CPU · 48 MB · 1m 5s");
    expect(
      usageLine(t, { ...base, state: "exited", endedAt: "2026-11-29T12:00:03.000Z" }, now),
    ).toBe("ran 3s");
  });

  test("chips", () => {
    expect(statusChipLabel(t, "failed", 2)).toBe("Failed · exit 2");
    expect(statusChipLabel(t, "waiting", null)).toBe("Waiting");
  });

  test("icons and sizes", () => {
    expect(processIconKind({ name: "vitest", executable: "node" })).toBe("node");
    expect(processIconKind({ name: "pytest", executable: "python3.12" })).toBe("python");
    expect(processIconKind({ name: "git", executable: "git" })).toBe("git");
    expect(processIconKind({ name: "zsh", executable: "zsh" })).toBe("shell");
    expect(processIconKind({ name: "sleep", executable: "sleep" })).toBe("other");
    expect(formatBytes(512)).toBe("1 KB");
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe("3.0 GB");
  });
});
