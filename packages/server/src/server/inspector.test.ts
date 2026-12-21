import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const open = vi.fn();

vi.mock("node:inspector", () => ({
  default: {
    open: (...args: unknown[]) => open(...args),
  },
}));

import { maybeOpenInspector } from "./inspector.js";

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
  };
}

describe("maybeOpenInspector", () => {
  beforeEach(() => {
    open.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does nothing when the env is unset (shipped default)", () => {
    const logger = makeLogger();
    vi.stubEnv("JAGENTDESK_INSPECTOR_PORT", "");
    delete process.env.JAGENTDESK_INSPECTOR_PORT;

    maybeOpenInspector(logger);

    expect(open).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("opens on loopback with the default port for JAGENTDESK_INSPECTOR_PORT=1", () => {
    const logger = makeLogger();
    vi.stubEnv("JAGENTDESK_INSPECTOR_PORT", "1");

    maybeOpenInspector(logger);

    expect(open).toHaveBeenCalledWith(9229, "127.0.0.1", false);
    expect(logger.info).toHaveBeenCalledWith(
      { port: 9229, host: "127.0.0.1" },
      "inspector_opened",
    );
  });

  it("opens on the requested port", () => {
    const logger = makeLogger();
    vi.stubEnv("JAGENTDESK_INSPECTOR_PORT", "9333");

    maybeOpenInspector(logger);

    expect(open).toHaveBeenCalledWith(9333, "127.0.0.1", false);
  });

  it("warns and stays off for an invalid port", () => {
    const logger = makeLogger();
    vi.stubEnv("JAGENTDESK_INSPECTOR_PORT", "not-a-port");

    maybeOpenInspector(logger);

    expect(open).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it("continues without the inspector when opening fails", () => {
    const logger = makeLogger();
    vi.stubEnv("JAGENTDESK_INSPECTOR_PORT", "9229");
    open.mockImplementation(() => {
      throw new Error("EADDRINUSE");
    });

    expect(() => maybeOpenInspector(logger)).not.toThrow();
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
