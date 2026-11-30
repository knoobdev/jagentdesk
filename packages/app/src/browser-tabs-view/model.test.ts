import { describe, expect, it } from "vitest";
import { containedFrameBox, framePoint, gestureFromTouch, projectFilePath } from "./model";

describe("projectFilePath", () => {
  it("returns the path inside the workspace relative to its root", () => {
    expect(projectFilePath("/w/app/docs/report.html", "/w/app")).toBe("docs/report.html");
    expect(projectFilePath("/w/app/docs/report.html", "/w/app/")).toBe("docs/report.html");
  });

  it("treats files outside the project and look-alike roots as web pages", () => {
    expect(projectFilePath("/w/other/report.html", "/w/app")).toBeNull();
    expect(projectFilePath("/w/app-two/report.html", "/w/app")).toBeNull();
    expect(projectFilePath(undefined, "/w/app")).toBeNull();
    expect(projectFilePath("/w/app/report.html", null)).toBeNull();
  });
});

describe("live view gestures", () => {
  // A 1280 × 800 frame contained in a 390 × 600 view: 390 × 243.75 at top 178.125.
  const box = containedFrameBox({
    viewWidth: 390,
    viewHeight: 600,
    frameWidth: 1280,
    frameHeight: 800,
  });

  it("letterboxes the frame in the view", () => {
    expect(box).toEqual({ left: 0, top: 178.125, width: 390, height: 243.75 });
  });

  it("maps a tap to a fraction of the frame and ignores taps on the letterbox", () => {
    expect(framePoint(box, { x: 195, y: 300 })).toEqual({ x: 0.5, y: 0.5 });
    expect(framePoint(box, { x: 195, y: 50 })).toBeNull();
  });

  it("turns a short touch into a tap and a swipe up into scrolling down", () => {
    expect(gestureFromTouch({ box, start: { x: 195, y: 300 }, end: { x: 198, y: 302 } })).toEqual({
      kind: "tap",
      x: 0.5,
      y: 0.5,
    });
    const swipe = gestureFromTouch({ box, start: { x: 195, y: 400 }, end: { x: 195, y: 278.125 } });
    expect(swipe).toMatchObject({ kind: "scroll", deltaX: 0, deltaY: 0.5 });
  });
});
