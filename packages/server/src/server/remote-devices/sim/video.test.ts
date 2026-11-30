import { describe, expect, it } from "vitest";
import { arrowPng } from "./live-video.js";
import { SimScreen } from "./screen.js";
import { AnnexBSplitter, SimH264Encoder, simH264Available, type SimAccessUnit } from "./video.js";

const SPS = [0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0x8c];
const PPS = [0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80];
const IDR = [0, 0, 0, 1, 0x65, 0x88, 0x84];
const P = [0, 0, 1, 0x41, 0x9a, 0x24];

describe("AnnexBSplitter", () => {
  it("cuts at an SPS or a new first slice and flushes the last unit", () => {
    const splitter = new AnnexBSplitter();
    const first = splitter.push(Uint8Array.from([...SPS, ...PPS, ...IDR, ...P]));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ keyframe: true, codecString: "avc1.42C01F" });
    expect(splitter.push(Uint8Array.from(P))).toHaveLength(1);
    const last = splitter.flush();
    expect(last?.keyframe).toBe(false);
    expect(Array.from(last!.data)).toEqual(P);
    expect(splitter.flush()).toBeNull();
  });

  it("holds a unit split across reads until it is complete", () => {
    const splitter = new AnnexBSplitter();
    const bytes = Uint8Array.from([...SPS, ...PPS, ...IDR]);
    expect(splitter.push(bytes.subarray(0, 10))).toEqual([]);
    expect(splitter.push(bytes.subarray(10))).toEqual([]);
    expect(splitter.flush()?.keyframe).toBe(true);
  });
});

describe.skipIf(!simH264Available())("SimH264Encoder (ffmpeg + OpenH264)", () => {
  it("turns screen frames into one access unit each, the first an IDR with SPS", async () => {
    const screen = new SimScreen({ width: 640, height: 360, name: "t", saveDir: "/tmp" });
    const units: SimAccessUnit[] = [];
    const encoder = new SimH264Encoder({
      width: 640,
      height: 360,
      fps: 30,
      kbps: 1000,
      onUnit: (unit) => units.push(unit),
    });
    for (let i = 0; i < 5; i++) {
      screen.tick();
      while (!encoder.write(screen.grayFrame(640).pixels))
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const deadline = Date.now() + 10_000;
    while (units.length < 5 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    encoder.close();
    expect(units).toHaveLength(5);
    expect(units[0]).toMatchObject({ keyframe: true });
    expect(units[0]!.codecString).toMatch(/^avc1\.42/);
    expect(units.slice(1).every((unit) => !unit.keyframe)).toBe(true);
  });
});

describe("SimScreen remote-desktop input", () => {
  it("drag-selects with held buttons and copies with Ctrl+C", () => {
    const screen = new SimScreen({ width: 1920, height: 1080, name: "t", saveDir: "/tmp" });
    const copied: string[] = [];
    screen.onClipboard = (text) => copied.push(text);
    const area = screen.textArea;
    screen.apply({ kind: "click", x: area.x + 20, y: area.y + 20, button: "left", count: 1 });
    screen.apply({ kind: "type", text: "hello world" });
    const y = area.y + 14;
    screen.apply({ kind: "button_down", x: area.x + 10, y, button: "left" });
    screen.apply({ kind: "move", x: area.x + 10 + 5 * 12, y });
    screen.apply({ kind: "button_up", x: area.x + 10 + 5 * 12, y, button: "left" });
    screen.apply({ kind: "key", keys: ["ctrl+c"] });
    expect(copied).toEqual(["hello"]);
    screen.setClipboard("X");
    screen.apply({ kind: "key", keys: ["cmd+v"] });
    expect(screen.text).toBe("X world");
  });

  it("two quick presses with held buttons are a double click, as on a desktop", () => {
    const screen = new SimScreen({ width: 1920, height: 1080, name: "t", saveDir: "/tmp" });
    const area = screen.textArea;
    screen.apply({ kind: "click", x: area.x + 20, y: area.y + 20, button: "left", count: 1 });
    screen.apply({ kind: "type", text: "one two" });
    const at = { x: area.x + 10 + 5 * 12, y: area.y + 14, button: "left" as const };
    screen.apply({ kind: "button_down", ...at });
    screen.apply({ kind: "button_up", ...at });
    screen.apply({ kind: "button_down", ...at });
    screen.apply({ kind: "button_up", ...at });
    expect(screen.selectedText).toBe("two");
  });

  it("double-click selects a word; right/middle clicks and scrolls show in the status line", () => {
    const screen = new SimScreen({ width: 1920, height: 1080, name: "t", saveDir: "/tmp" });
    const area = screen.textArea;
    screen.apply({ kind: "click", x: area.x + 20, y: area.y + 20, button: "left", count: 1 });
    screen.apply({ kind: "type", text: "one two" });
    screen.apply({
      kind: "click",
      x: area.x + 10 + 5 * 12,
      y: area.y + 14,
      button: "left",
      count: 2,
    });
    expect(screen.selectedText).toBe("two");
    screen.apply({ kind: "click", x: 5, y: 6, button: "right", count: 1 });
    expect(screen.status).toBe("Right click at 5,6");
    screen.apply({ kind: "scroll", x: 5, y: 6, dx: 0, dy: 1.5, unit: "pixel" });
    expect(screen.status).toBe("Scrolled 1.5");
  });

  it("the pointer image is a PNG", () => {
    expect(Array.from(arrowPng().subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
