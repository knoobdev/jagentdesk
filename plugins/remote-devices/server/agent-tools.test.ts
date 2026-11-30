import { describe, expect, it } from "vitest";
import { createDeviceAgentTools } from "./agent-tools.js";
import type { RemoteDevicesService } from "./service.js";
import type { DeviceActor } from "./sessions.js";
import { isChildUsable } from "./types.js";

function releaseAs(title: string | null): Promise<DeviceActor> {
  let seen: DeviceActor | null = null;
  const service = {
    get: (key: string) => (key === "dev_1" ? { key } : null),
    list: () => [],
    release: (_key: string, actor: DeviceActor) => {
      seen = actor;
      return true;
    },
  } as unknown as RemoteDevicesService;
  const tools = createDeviceAgentTools({
    service,
    callerAgentId: "0f6c1d2e-agent-id",
    callerAgentTitle: () => title,
    callerCwd: () => null,
    requestPermission: async () => true,
  });
  const release = tools.find((entry) => entry.name === "device_release")!;
  return release.handler({ device: "dev_1" }, {}).then(() => seen!);
}

describe("device tool caller (spec 45.3)", () => {
  it("names an agent without a title 'Agent', not its id", async () => {
    const actor = await releaseAs(null);
    expect(actor).toEqual({ kind: "agent", agentId: "0f6c1d2e-agent-id", agentTitle: "Agent" });
  });

  it("uses the agent's title when it has one", async () => {
    expect(await releaseAs("  Fix the login form ")).toMatchObject({
      agentTitle: "Fix the login form",
    });
  });
});

describe("iOS host children (spec 45.4)", () => {
  it("keeps a child that only needs re-signing usable", () => {
    expect(isChildUsable({ state: "ready" })).toBe(true);
    expect(isChildUsable({ state: "resign_due" })).toBe(true);
    expect(isChildUsable({ state: "passcode_needed" })).toBe(false);
    expect(isChildUsable({ state: "unavailable" })).toBe(false);
  });
});
