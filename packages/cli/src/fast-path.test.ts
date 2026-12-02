import { afterEach, describe, expect, it, vi } from "vitest";
import { runFastPath } from "./fast-path";
import { resolveCliVersion } from "./version";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runFastPath", () => {
  it("prints the version without the command tree", async () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await runFastPath(["--version"])).toBe(0);
    expect(await runFastPath(["-v"])).toBe(0);
    expect(write).toHaveBeenCalledWith(`${resolveCliVersion()}\n`);
  });

  it("runs hooks without a hook target as a no-op", async () => {
    vi.stubEnv("JAGENTDESK_TERMINAL_ID", "");
    expect(await runFastPath(["hooks", "claude", "Stop"])).toBe(0);
    vi.unstubAllEnvs();
  });

  it("leaves every other invocation to the full CLI", async () => {
    expect(await runFastPath([])).toBeNull();
    expect(await runFastPath(["ls"])).toBeNull();
    expect(await runFastPath(["plugin", "update", "x", "--version", "1.2.0"])).toBeNull();
    expect(await runFastPath(["--version", "--json"])).toBeNull();
  });
});
