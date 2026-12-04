import type * as Highlight from "@jagentdesk/highlight";

// Spec 47.1 (B2): every grammar of @jagentdesk/highlight is built when the package is evaluated
// (8.6 MB of heap in Node), and the desktop renderer evaluated it at startup through the theme.
// Metro bundles this `require` with the app but runs it on the first highlight, synchronously,
// so code never shows unhighlighted first. Electron only: Vite (browser tests) has no `require`.
export function loadHighlightModule(): typeof Highlight {
  return require("@jagentdesk/highlight") as typeof Highlight;
}
