import { describe, expect, it } from "vitest";
import { isHostOffline, resolveAgentLoadingView } from "./agent-offline-state";

describe("isHostOffline", () => {
  it("counts every status but online and idle as offline", () => {
    expect(isHostOffline("online")).toBe(false);
    expect(isHostOffline("idle")).toBe(false);
    expect(isHostOffline("connecting")).toBe(true);
    expect(isHostOffline("offline")).toBe(true);
    expect(isHostOffline("error")).toBe(true);
  });
});

describe("resolveAgentLoadingView", () => {
  it("keeps the short spinner while the local cache can still answer", () => {
    for (const connectionStatus of ["offline", "connecting", "online"] as const) {
      expect(
        resolveAgentLoadingView({
          connectionStatus,
          wait: { waitingFor: "history", source: "cache" },
        }),
      ).toBe("spinner");
    }
  });

  it("shows the offline placeholder, not a spinner, once only an offline host can answer", () => {
    for (const waitingFor of ["agent", "history"] as const) {
      for (const connectionStatus of ["offline", "error", "connecting"] as const) {
        expect(
          resolveAgentLoadingView({ connectionStatus, wait: { waitingFor, source: "host" } }),
        ).toBe("offline");
      }
    }
  });

  it("waits on a connected host with the spinner", () => {
    expect(
      resolveAgentLoadingView({
        connectionStatus: "online",
        wait: { waitingFor: "history", source: "host" },
      }),
    ).toBe("spinner");
  });
});
