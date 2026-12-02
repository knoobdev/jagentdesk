import { getIndicatorSteps } from "@/components/indicator-motion/steps";

const PULSE_HALF_PERIOD_MS = 900;
const PULSE_MIN_OPACITY = 0.65;
export const PULSE_PERIOD_MS = PULSE_HALF_PERIOD_MS * 2;

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/**
 * One breath of the web busy dot (fade to 65 %, back to full), one keyframe per step of the shared
 * indicator grid (`indicator-motion/steps.ts`), each held until the next (`step-end`). Spec 47.1:
 * a smooth infinite animation makes the compositor draw at the display rate (120 Hz on a ProMotion
 * Mac) for as long as an agent runs; held steps cost thirty frames a second and keep the eased look.
 */
export function buildPulseKeyframes(
  steps: number = getIndicatorSteps(PULSE_PERIOD_MS),
): Keyframe[] {
  const keyframes: Keyframe[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const offset = index / steps;
    const half = offset <= 0.5 ? offset * 2 : (1 - offset) * 2;
    const opacity = 1 - (1 - PULSE_MIN_OPACITY) * easeInOut(half);
    keyframes.push({ offset, opacity: Math.round(opacity * 1000) / 1000, easing: "step-end" });
  }
  return keyframes;
}
