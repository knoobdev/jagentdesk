import { createRequire } from "node:module";

type Ssh2Module = typeof import("ssh2");

// ssh2 loads on first use. Requiring it instantiates a poly1305 WebAssembly module with a
// 16 MB heap, which an idle daemon without SSH servers would carry forever. ssh2 is CommonJS,
// so a synchronous require keeps every caller synchronous.
const require = createRequire(import.meta.url);
let loaded: Ssh2Module | undefined;

export function ssh2(): Ssh2Module {
  loaded ??= require("ssh2") as Ssh2Module;
  return loaded;
}
