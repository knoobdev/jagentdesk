import { describe, expect, it } from "vitest";
import {
  classifyTerminalWorkerProtocol,
  isUnsupportedForWorkerProtocol,
  TERMINAL_WORKER_PROTOCOL_VERSION,
} from "./terminal-worker-protocol.js";

describe("classifyTerminalWorkerProtocol", () => {
  it("rejects the unreleased cell protocol without a draining adapter", () => {
    expect(classifyTerminalWorkerProtocol(1, 2)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(2, 3)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(3, 4)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(4, 5)).toBe("obsolete");
  });
  it.each([
    [6, "current"],
    [5, "previous"],
    [4, "obsolete"],
    [-1, "obsolete"],
    [7, "newer"],
    // A version this daemon cannot read comes from a JAgentDesk it does not know.
    ["6", "newer"],
    [4.5, "newer"],
    [Number.NaN, "newer"],
    [undefined, "newer"],
  ])("a worker reporting %s to a daemon at 6 is %s", (reported, fit) => {
    expect(classifyTerminalWorkerProtocol(reported, 6)).toBe(fit);
  });
});

it("drains v5 terminals while v6 adds terminal palette support", () => {
  expect(TERMINAL_WORKER_PROTOCOL_VERSION).toBe(6);
  expect(classifyTerminalWorkerProtocol(5)).toBe("previous");
  expect(classifyTerminalWorkerProtocol(4)).toBe("obsolete");
});

it("drops v6 palette updates for draining v5 workers while keeping other sends", () => {
  const palette = {
    type: "palette" as const,
    defaultColors: { foreground: "#1a1a1e", background: "#ffffff" },
  };
  expect(isUnsupportedForWorkerProtocol({ type: "send", message: palette }, 5)).toBe(true);
  expect(isUnsupportedForWorkerProtocol({ type: "send", message: palette }, 6)).toBe(false);
  expect(
    isUnsupportedForWorkerProtocol({ type: "send", message: { type: "input", data: "hi" } }, 5),
  ).toBe(false);
  expect(
    isUnsupportedForWorkerProtocol(
      { type: "send", message: { type: "resize", rows: 24, cols: 80 } },
      5,
    ),
  ).toBe(false);
});
