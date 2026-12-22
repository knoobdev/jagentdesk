import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ ScrollView: "NativeScrollView" }));

describe("host ScrollView", () => {
  it("falls back to React Native's ScrollView when the host does not export one", async () => {
    vi.resetModules();
    vi.doMock("@jagentdesk/plugin/client/ui", () => ({}));
    expect((await import("./host-scroll")).ScrollView).toBe("NativeScrollView");
  });

  it("uses the host ScrollView when it exists", async () => {
    vi.resetModules();
    vi.doMock("@jagentdesk/plugin/client/ui", () => ({ ScrollView: "HostScrollView" }));
    expect((await import("./host-scroll")).ScrollView).toBe("HostScrollView");
  });
});
