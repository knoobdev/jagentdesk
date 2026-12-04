/** Native commits on its own frame clock; see the web module for why web differs. */
export function commitRevealFrame(update: () => void): void {
  update();
}
