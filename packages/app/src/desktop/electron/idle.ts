const DESKTOP_SYSTEM_IDLE_COMMAND = "desktop_get_system_idle_time";

export type DesktopIpcInvoker = <T>(command: string) => Promise<T>;

function isValidIdleTimeMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * The periodic heartbeat waits for this reading. A desktop main process too busy to answer (a
 * host at load 300) must not hold the heartbeat back, so past this the reading is null.
 */
const IDLE_READ_TIMEOUT_MS = 2_000;

export async function readDesktopSystemIdleTimeMs(
  invoke: DesktopIpcInvoker,
): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), IDLE_READ_TIMEOUT_MS);
  });
  try {
    const idleTimeMs = await Promise.race([invoke<unknown>(DESKTOP_SYSTEM_IDLE_COMMAND), timeout]);
    if (idleTimeMs === "timeout") {
      console.warn("[DesktopIdle] System idle time did not arrive in time");
      return null;
    }
    if (!isValidIdleTimeMs(idleTimeMs)) {
      console.warn("[DesktopIdle] Invalid system idle time", idleTimeMs);
      return null;
    }
    return idleTimeMs;
  } catch (error) {
    console.warn("[DesktopIdle] Failed to read system idle time", error);
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
