import { describe, expect, it } from "vitest";
import type { DeviceUiNode } from "@jagentdesk/protocol/remote-devices/wire";
import { sensitiveAtPoint, sensitiveLabel, sensitiveNode } from "./sensitive.js";

function button(id: string, text: string, bounds: [number, number, number, number]): DeviceUiNode {
  return {
    id,
    parentId: "win",
    depth: 1,
    role: "button",
    text,
    bounds: { x: bounds[0], y: bounds[1], width: bounds[2], height: bounds[3] },
    clickable: true,
  };
}

describe("sensitive labels (spec 45.3)", () => {
  it("matches English and Vietnamese labels as whole words", () => {
    expect(sensitiveLabel("Pay now")).toBe("pay");
    expect(sensitiveLabel("Send")).toBe("send");
    expect(sensitiveLabel("Confirm payment")).toBe("confirm payment");
    expect(sensitiveLabel("Thanh toán")).toBe("thanh toán");
    expect(sensitiveLabel("Xoá tin nhắn")).toBe("xoá");
    expect(sensitiveLabel("Chuyển tiền ngay")).toBe("chuyển tiền");
    expect(sensitiveLabel("Payload settings")).toBeNull();
    expect(sensitiveLabel("Sender name")).toBeNull();
    expect(sensitiveLabel("Save")).toBeNull();
  });

  it("finds the control under a point and reports its own text", () => {
    const nodes: DeviceUiNode[] = [
      {
        id: "win",
        parentId: null,
        depth: 0,
        role: "window",
        bounds: { x: 0, y: 0, width: 1000, height: 1000 },
      },
      button("pay", "Pay now", [100, 100, 130, 40]),
      button("save", "Save", [300, 100, 120, 40]),
    ];
    expect(sensitiveAtPoint(nodes, 150, 120)).toEqual({ label: "pay", text: "Pay now" });
    expect(sensitiveAtPoint(nodes, 350, 120)).toBeNull();
    expect(sensitiveAtPoint(nodes, 5, 5)).toBeNull();
    expect(sensitiveNode(nodes[1]!)).toEqual({ label: "pay", text: "Pay now" });
  });
});
