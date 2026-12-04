import { describe, expect, it } from "vitest";
import { connectionStatusLabel } from "./connection-status-label";

describe("connectionStatusLabel", () => {
  it("never shows a raw status on the Connection card", () => {
    expect(connectionStatusLabel("error")).toBe("Offline · Reconnecting…");
    expect(connectionStatusLabel("offline")).toBe("Offline · Reconnecting…");
    expect(connectionStatusLabel("connecting")).toBe("Connecting…");
    expect(connectionStatusLabel(undefined)).toBe("Disconnected");
  });
});
