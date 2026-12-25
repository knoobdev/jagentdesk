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

// ADR-0096 §1/§5: shell and file copy carry the device as a remote target, with the same key
// remote_run uses (`device:<key>`); a decline still throws before anything runs.
describe("remote-machine target on device cards", () => {
  it("tags device_shell and device_file_push with device:<key>", async () => {
    const asked: Array<{ name: string; remoteTarget?: { key: string; label: string } }> = [];
    const service = {
      get: (key: string) => (key === "dev_1" ? { key, name: "Office PC" } : null),
      list: () => [],
    } as unknown as RemoteDevicesService;
    const tools = createDeviceAgentTools({
      service,
      callerAgentId: "agent-1",
      callerAgentTitle: () => null,
      callerCwd: () => "/repo",
      requestPermission: async (ask) => {
        asked.push(ask);
        return false;
      },
    });
    const shell = tools.find((entry) => entry.name === "device_shell")!;
    const push = tools.find((entry) => entry.name === "device_file_push")!;
    await shell.handler({ device: "dev_1", command: "uname -a" }, {});
    await push.handler({ device: "dev_1", from: "a.txt", to: "/tmp/a.txt" }, {});
    expect(asked.map((ask) => [ask.name, ask.remoteTarget])).toEqual([
      ["device_shell", { key: "device:dev_1", label: "Office PC" }],
      ["device_file_push", { key: "device:dev_1", label: "Office PC" }],
    ]);
  });
});
