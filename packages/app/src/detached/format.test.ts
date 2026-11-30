import { beforeAll, describe, expect, it } from "vitest";
import type { AgentDetachedGroup } from "@jagentdesk/protocol/agent-detached";
import { i18n } from "@/i18n/i18next";
import { describeCoders, describeGroupUsage, detachedToOfferStop, formatBytes } from "./format";

const GROUP: AgentDetachedGroup = {
  id: "4242",
  label: "launch.sh",
  command: "zsh launch.sh",
  pid: 4242,
  pgid: 4242,
  startedAt: "2026-11-30T10:00:00.000Z",
  elapsedSeconds: 720,
  cpuPercent: 4.54,
  memoryBytes: 210 * 1024 * 1024,
  processCount: 3,
  coders: [
    {
      pid: 4243,
      cli: "claude",
      command: "node ~/x/claude -p go",
      elapsedSeconds: 719,
      cpuPercent: 4,
    },
  ],
  logFile: "coder.log",
  lastLogLine: "step 3",
  lastLogAt: null,
  processes: [],
};

describe("detached format", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  it("sums up a group's usage on one line", () => {
    expect(describeGroupUsage(GROUP)).toBe("3 processes · running 12 min · CPU 4.5% · 210 MB");
    expect(describeGroupUsage({ ...GROUP, processCount: 1 })).toMatch(/^1 process · /);
  });

  it("names the coder CLIs inside, once each", () => {
    expect(describeCoders(GROUP)).toBe("claude coder");
    expect(describeCoders({ ...GROUP, coders: [] })).toBe("No coder agent inside");
  });

  it("formats memory", () => {
    expect(formatBytes(300 * 1024)).toBe("300 KB");
    expect(formatBytes(1.4 * 1024 * 1024 * 1024)).toBe("1.4 GB");
  });
});

describe("detachedToOfferStop (ADR-0075 §3)", () => {
  it("asks when the agent left processes, the host can stop them all and the setting is on", () => {
    expect(detachedToOfferStop({ count: 2, supported: true, setting: undefined })).toBe(2);
    expect(detachedToOfferStop({ count: 2, supported: true, setting: true })).toBe(2);
  });

  it("asks nothing with the setting off, an older host or nothing detached", () => {
    expect(detachedToOfferStop({ count: 2, supported: true, setting: false })).toBe(0);
    expect(detachedToOfferStop({ count: 2, supported: false, setting: true })).toBe(0);
    expect(detachedToOfferStop({ count: 0, supported: true, setting: true })).toBe(0);
    expect(detachedToOfferStop({ count: undefined, supported: true, setting: true })).toBe(0);
  });
});
