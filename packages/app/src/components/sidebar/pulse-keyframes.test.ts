import { describe, expect, it } from "vitest";
import { INDICATOR_STEP_MS } from "@/components/indicator-motion/steps";
import { buildPulseKeyframes, PULSE_PERIOD_MS } from "./pulse-keyframes";

describe("buildPulseKeyframes", () => {
  it("holds each opacity for one 30 fps indicator step (spec 47.1)", () => {
    const keyframes = buildPulseKeyframes();
    const steps = keyframes.length - 1;
    expect(PULSE_PERIOD_MS / steps).toBeGreaterThanOrEqual(INDICATOR_STEP_MS - 1);
    expect(keyframes.slice(0, -1).every((frame) => frame.easing === "step-end")).toBe(true);
  });

  it("keeps the breath: full at the ends, 65 % in the middle, eased in between", () => {
    const keyframes = buildPulseKeyframes(54);
    expect(keyframes[0]).toMatchObject({ offset: 0, opacity: 1 });
    expect(keyframes[27]).toMatchObject({ offset: 0.5, opacity: 0.65 });
    expect(keyframes[54]).toMatchObject({ offset: 1, opacity: 1 });
    // Ease-in-out: the first step moves less than a linear fade would.
    expect(1 - Number(keyframes[1]?.opacity)).toBeLessThan(0.35 / 27);
  });
});
