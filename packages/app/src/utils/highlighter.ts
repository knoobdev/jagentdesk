import type * as Highlight from "@jagentdesk/highlight";
import { loadHighlightModule } from "./highlight-module";

let loaded: typeof Highlight | null = null;

/** The highlight package; on desktop it is evaluated by the first call (highlight-module.electron.ts). */
export function highlighter(): typeof Highlight {
  loaded ??= loadHighlightModule();
  return loaded;
}
