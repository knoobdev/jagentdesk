import { createRequire } from "node:module";
import type forge from "node-forge";

// Spec 47.1: node-forge (~3 MB of daemon heap) is only for signing and certificates, so it loads
// with the first sideload that needs it. It is CommonJS, so a synchronous require keeps the
// callers synchronous.
const require = createRequire(import.meta.url);
let loaded: typeof forge | null = null;

export function nodeForge(): typeof forge {
  loaded ??= require("node-forge") as typeof forge;
  return loaded;
}
