import { describe, expect, it } from "vitest";
import { forDevice, mergeLiveFeedback, mergeLiveOptions } from "./service.js";

const h264 = { videoEncoders: [{ codec: "h264", api: "openh264", hardware: false }] };

describe("mergeLiveOptions (ADR-0076)", () => {
  it("asks for H.264 only when the device encodes it and every viewer decodes it", () => {
    expect(mergeLiveOptions([{ maxFps: 30, codecs: ["h264", "jpeg"] }], h264).codec).toBe("h264");
    expect(mergeLiveOptions([{ maxFps: 30, codecs: ["h264", "jpeg"] }], undefined).codec).toBe(
      "jpeg",
    );
    expect(
      mergeLiveOptions(
        [
          { maxFps: 30, codecs: ["h264", "jpeg"] },
          { maxFps: 0.5, codecs: ["jpeg"] },
        ],
        h264,
      ).codec,
    ).toBe("jpeg");
  });

  it("caps the rate per codec and takes the lowest bitrate ceiling", () => {
    const video = mergeLiveOptions(
      [
        { maxFps: 60, codecs: ["h264"], maxKbps: 4000 },
        { maxFps: 30, codecs: ["h264"], maxKbps: 2000 },
      ],
      h264,
    );
    expect(video).toMatchObject({ codec: "h264", maxFps: 60, maxKbps: 2000 });
    expect(mergeLiveOptions([{ maxFps: 60 }], h264).maxFps).toBe(20);
  });

  it("pointer, clipboard and display only when the device has them", () => {
    const want = { maxFps: 30, cursor: true, clipboard: true, display: "2" };
    expect(mergeLiveOptions([want], undefined)).toMatchObject({ cursor: false, clipboard: false });
    expect(mergeLiveOptions([want], undefined).display).toBeUndefined();
    expect(
      mergeLiveOptions([want], { cursor: true, clipboardText: true, displays: true }),
    ).toMatchObject({ cursor: true, clipboard: true, display: "2" });
  });
});

describe("mergeLiveFeedback", () => {
  it("passes the worst of every viewer", () => {
    expect(
      mergeLiveFeedback([
        { latencyMs: 80, fps: 30, kbps: 3000, dropped: 1 },
        { latencyMs: 200, fps: 12, dropped: 2, queuedBytes: 1000 },
      ]),
    ).toEqual({ latencyMs: 200, fps: 12, kbps: 3000, dropped: 3, queuedBytes: 1000 });
  });
});

describe("forDevice", () => {
  it("refuses held buttons on devices without pointerButtons", () => {
    const down = { kind: "button_down" as const, x: 1, y: 2, button: "left" as const };
    expect(() => forDevice(down, undefined)).toThrow("cannot hold a mouse button");
    expect(forDevice(down, { pointerButtons: true })).toBe(down);
  });

  it("turns pixel scrolling into notches for devices without pixelScroll", () => {
    const scroll = { kind: "scroll" as const, x: 0, y: 0, dx: 0, dy: 250, unit: "pixel" as const };
    expect(forDevice(scroll, undefined)).toEqual({ kind: "scroll", x: 0, y: 0, dx: 0, dy: 2.5 });
    expect(forDevice(scroll, { pixelScroll: true })).toBe(scroll);
  });
});
