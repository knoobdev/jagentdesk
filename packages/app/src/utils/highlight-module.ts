import * as highlight from "@jagentdesk/highlight";

/** The highlight package, evaluated with this module (native, plain web, tests). */
export function loadHighlightModule(): typeof highlight {
  return highlight;
}
