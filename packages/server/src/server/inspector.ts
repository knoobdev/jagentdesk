import inspector from "node:inspector";

interface LoggerLike {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

const DEFAULT_INSPECTOR_PORT = 9229;

/**
 * Opens the V8 inspector on loopback only when the launch environment asks for it
 * (JAGENTDESK_INSPECTOR_PORT=<port> or =1). Default off: the shipped daemon has no
 * debug surface. Used to take live heap snapshots when diagnosing long-run memory.
 */
export function maybeOpenInspector(
  logger: LoggerLike | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const raw = env.JAGENTDESK_INSPECTOR_PORT?.trim();
  if (!raw) return;

  let port = DEFAULT_INSPECTOR_PORT;
  if (raw !== "1" && raw !== "true") {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      logger?.warn(
        { raw },
        "JAGENTDESK_INSPECTOR_PORT is set but not a valid port; inspector stays off",
      );
      return;
    }
    port = parsed;
  }

  try {
    inspector.open(port, "127.0.0.1", false);
    logger?.info({ port, host: "127.0.0.1" }, "inspector_opened");
  } catch (error) {
    logger?.warn(
      { err: error instanceof Error ? error.message : String(error), port },
      "Failed to open inspector; continuing without it",
    );
  }
}
