import { describe, expect, it } from "vitest";
import { decideSenderOpen } from "./message-sender";

const HOSTS = [
  { serverId: "srv_pc", label: "pc" },
  { serverId: "srv_laptop", label: "laptop" },
];

function decide(serverId: string | undefined, status: "online" | "offline" | "error" | null) {
  return decideSenderOpen({
    sender: { id: "planner", title: "Planner", ...(serverId ? { serverId } : {}) },
    chatServerId: "srv_pc",
    hosts: HOSTS,
    hostStatus: () => status,
  });
}

describe("decideSenderOpen", () => {
  it.each([undefined, "srv_pc"])("opens a sender of the chat's own host there (%s)", (serverId) => {
    expect(decide(serverId, "offline")).toEqual({ kind: "open", serverId: "srv_pc" });
  });

  it("opens a sender on another host on that host", () => {
    expect(decide("srv_laptop", "online")).toEqual({ kind: "open", serverId: "srv_laptop" });
  });

  it.each(["offline", "error", null] as const)(
    "names the sender's host instead of opening a cached copy when it is %s",
    (status) => {
      expect(decide("srv_laptop", status)).toEqual({ kind: "unavailable", hostLabel: "laptop" });
    },
  );

  it("offers nothing for a host this app has never connected to", () => {
    expect(decide("srv_other", "online")).toEqual({ kind: "unknown-host" });
  });
});
