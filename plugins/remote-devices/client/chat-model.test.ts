import { describe, expect, it } from "vitest";
import {
  DEVICE_AGENT_LABEL,
  deviceAgentTitle,
  deviceContextAttachment,
  deviceContextLine,
  findDeviceAgent,
  type ChatAgentLike,
} from "./chat-model";

// ADR-0074 §3: the device page chat always talks to the device's own agent, and every message
// names the device in a hidden attachment (not in the user's bubble).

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

  it("names id, name and OS in a hidden text attachment", () => {
    expect(deviceContextLine(DEVICE)).toBe(
      '[Device: "Office PC" · id dev_office · Windows 11 — use the device_* tools with device "dev_office"]',
    );
    expect(deviceContextAttachment(DEVICE)).toEqual({
      type: "text",
      mimeType: "text/plain",
      title: "Device",
      text: deviceContextLine(DEVICE),
    });
  });
});

describe("device agent", () => {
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
});
