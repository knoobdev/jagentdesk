import { describe, expect, it } from "vitest";
import {
  DEVICE_AGENT_LABEL,
  deviceAgentTitle,
  deviceContextLine,
  findDeviceAgent,
  pickableAgents,
  resolveChatTarget,
  withDeviceContext,
  type ChatAgentLike,
} from "./chat-model";

// ADR-0074 §3: the device page composer talks to the device's own agent by default, can pick
// another one, and every message names the device.

const DEVICE = {
  key: "dev_office",
  name: "Office PC",
  platform: "windows",
  osVersion: "11",
  model: null,
};

function agent(id: string, minutesAgo: number, extra: Partial<ChatAgentLike> = {}): ChatAgentLike {
  return {
    id,
    title: id,
    archivedAt: null,
    lastActivityAt: new Date(Date.UTC(2026, 10, 30, 12, 0) - minutesAgo * 60_000),
    labels: {},
    ...extra,
  };
}

const ofDevice = (key: string) => ({ labels: { [DEVICE_AGENT_LABEL]: key } });

describe("device composer context", () => {
  it("names the device agent after the device", () => {
    expect(deviceAgentTitle({ name: "Office PC" })).toBe("Office PC agent");
  });

  it("puts id, name and OS in front of the message", () => {
    expect(deviceContextLine(DEVICE)).toBe(
      '[Device: "Office PC" · id dev_office · Windows 11 — use the device_* tools with device "dev_office"]',
    );
    expect(withDeviceContext(DEVICE, "open Chrome")).toBe(
      `${deviceContextLine(DEVICE)}\n\nopen Chrome`,
    );
  });

  it("sends slash commands as typed", () => {
    expect(withDeviceContext(DEVICE, "/compact")).toBe("/compact");
  });
});

describe("device composer target", () => {
  const agents = [
    agent("old-device-agent", 30, ofDevice("dev_office")),
    agent("device-agent", 5, ofDevice("dev_office")),
    agent("archived-device-agent", 1, { ...ofDevice("dev_office"), archivedAt: new Date() }),
    agent("other-device-agent", 2, ofDevice("dev_laptop")),
    agent("coder", 3),
  ];

  it("finds the latest live agent of this device", () => {
    expect(findDeviceAgent(agents, "dev_office")?.id).toBe("device-agent");
    expect(findDeviceAgent(agents, "dev_phone")).toBeNull();
  });

  it("defaults to the device agent, or none so the first send creates it", () => {
    expect(
      resolveChatTarget({ agents, deviceKey: "dev_office", pickedAgentId: null }),
    ).toMatchObject({ agent: { id: "device-agent" }, isDeviceAgent: true });
    expect(resolveChatTarget({ agents, deviceKey: "dev_phone", pickedAgentId: null })).toEqual({
      agent: null,
      isDeviceAgent: true,
    });
  });

  it("uses the picked agent while it exists", () => {
    expect(
      resolveChatTarget({ agents, deviceKey: "dev_office", pickedAgentId: "coder" }),
    ).toMatchObject({ agent: { id: "coder" }, isDeviceAgent: false });
    expect(
      resolveChatTarget({
        agents,
        deviceKey: "dev_office",
        pickedAgentId: "archived-device-agent",
      }),
    ).toMatchObject({ agent: { id: "device-agent" }, isDeviceAgent: true });
  });

  it("offers the other live agents, newest first", () => {
    expect(pickableAgents(agents, "device-agent").map((entry) => entry.id)).toEqual([
      "other-device-agent",
      "coder",
      "old-device-agent",
    ]);
  });
});
