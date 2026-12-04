import { flushSync } from "react-dom";

/**
 * Commits a reveal step inside the animation frame that computed it, so the frame paints it.
 * Left to the scheduler, the commit lands after that frame and the browser draws one more
 * frame to paint it: on a 120 Hz display a 60 Hz reveal then keeps the page at 120 frames a
 * second.
 */
export function commitRevealFrame(update: () => void): void {
  flushSync(update);
}
