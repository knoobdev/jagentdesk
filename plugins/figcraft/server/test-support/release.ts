import pino from "pino";
import { engineAvailability } from "../engine.js";

// Tests run FigCraft's real engine: `@jagentdesk/figcraft-native` built for this host
// (`npm run build --workspace=@jagentdesk/figcraft-native`, or JAGENTDESK_FIGCRAFT_NATIVE pointing
// at a build). Nothing is downloaded.

/** Fails the suite early, with how to fix it, when the engine module is not built. */
export function requireEngine(): void {
  const engine = engineAvailability();
  if (engine.state !== "ready")
    throw new Error(
      `FigCraft's engine module is not built for this host (${engine.error}). Run npm run build --workspace=@jagentdesk/figcraft-native.`,
    );
}

// COMPAT(figcraft-test-release): added in v0.12.13, remove once the Figma tests (owned by the
// Figma import rewrite) call requireEngine(). There is no release to install any more.
export async function linkInstalledRelease(_rootDir: string): Promise<void> {
  requireEngine();
}

export const silentLogger = pino({ level: "silent" });
