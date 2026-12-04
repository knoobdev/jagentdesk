import { useEffect, useRef, useState } from "react";

import {
  advanceTextReveal,
  beginTextReveal,
  completeTextReveal,
  isTextRevealPacingSupported,
  isTextRevealSettled,
  nextTextRevealFrame,
  retargetTextReveal,
  TEXT_REVEAL_FRAME_INTERVAL_MS,
  type TextRevealState,
  visibleRevealedText,
  withholdPartialClosingFence,
} from "@/agent-stream/text-reveal";
import { commitRevealFrame } from "@/hooks/commit-reveal-frame";

// How long before the next reveal frame is due to ask for an animation frame. Asking later than
// the display frame in between (8.3 ms at 120 Hz) and earlier than the due one gets exactly the
// due frame, so a 60 Hz reveal does not wake every frame of a faster display.
const FRAME_REQUEST_LEAD_MS = 6;

export type MarkdownPhase = "streaming" | "complete";

/**
 * Binds the paced reveal in @/agent-stream/text-reveal to a frame clock.
 *
 * All of the policy — what is revealed when, and where it is safe to cut — lives
 * in that module and is tested there. This hook only owns the requestAnimationFrame
 * wiring, so the rendered behavior is covered end to end by
 * `packages/app/e2e/browser/agent-stream-smoothness.spec.ts`.
 */
export function useRevealedText(text: string, phase: MarkdownPhase): string {
  const pacingSupported = isTextRevealPacingSupported();
  const stateRef = useRef<TextRevealState>(beginTextReveal(text));
  const [, forceRender] = useState(0);
  const frameRef = useRef<number | null>(null);
  const frameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFrameAtRef = useRef<number | null>(null);

  stateRef.current = retargetTextReveal(stateRef.current, text);

  useEffect(() => {
    const settle = () => {
      lastFrameAtRef.current = null;
      const next = completeTextReveal(stateRef.current);
      if (next !== stateRef.current) {
        stateRef.current = next;
        forceRender((tick) => tick + 1);
      }
    };

    if (!pacingSupported || phase !== "streaming") {
      settle();
      return;
    }
    if (isTextRevealSettled(stateRef.current)) {
      lastFrameAtRef.current = null;
      return;
    }
    if (typeof requestAnimationFrame !== "function") {
      settle();
      return;
    }

    const requestFrame = () => {
      frameTimerRef.current = null;
      frameRef.current = requestAnimationFrame(tick);
    };
    // Waits on a timer until shortly before the next reveal frame is due, then asks for it.
    const scheduleFrame = () => {
      const lastFrameAt = lastFrameAtRef.current;
      const wait =
        lastFrameAt === null
          ? 0
          : lastFrameAt + TEXT_REVEAL_FRAME_INTERVAL_MS - FRAME_REQUEST_LEAD_MS - performance.now();
      if (wait > 0) frameTimerRef.current = setTimeout(requestFrame, wait);
      else requestFrame();
    };
    const tick = (timestamp: number) => {
      frameRef.current = null;
      const frame = nextTextRevealFrame(lastFrameAtRef.current, timestamp);
      if (!frame) {
        frameRef.current = requestAnimationFrame(tick);
        return;
      }
      lastFrameAtRef.current = frame.frameAtMs;

      const next = advanceTextReveal(stateRef.current, frame.elapsedMs);
      if (next !== stateRef.current) {
        stateRef.current = next;
        commitRevealFrame(() => forceRender((count) => count + 1));
      }
      if (!isTextRevealSettled(stateRef.current)) scheduleFrame();
    };

    scheduleFrame();
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      if (frameTimerRef.current !== null) {
        clearTimeout(frameTimerRef.current);
        frameTimerRef.current = null;
      }
    };
  }, [text, pacingSupported, phase]);

  if (pacingSupported) {
    return visibleRevealedText(stateRef.current, { streaming: phase === "streaming" });
  }
  // Painted whole as it arrives, an arrival can still end inside a closing fence.
  return phase === "streaming" ? withholdPartialClosingFence(text) : text;
}
