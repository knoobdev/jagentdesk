import { lazyComponent } from "@/utils/lazy-component";

// xterm and its addons load with the first terminal shown, not with the app (spec 47.1). The
// pane writes output only after `onRendererReadyChange`, so the load delay loses nothing.
const TerminalEmulator = lazyComponent(() =>
  import("./terminal-emulator").then((module) => module.default),
);
export default TerminalEmulator;
export type { TerminalEmulatorHandle } from "./terminal-emulator";
