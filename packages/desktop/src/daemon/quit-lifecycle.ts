import type { DesktopSettingsStore } from "../settings/desktop-settings.js";

interface QuitLifecycleSettings {
  daemon: {
    keepRunningAfterQuit: boolean;
  };
}

interface BeforeQuitEvent {
  preventDefault(): void;
}

interface BeforeQuitApp {
  exit(code: number): void;
}

interface QuitLifecycle {
  handleBeforeQuit(event: BeforeQuitEvent): void;
  /** The next quit uses this mode; call before `app.quit()`. */
  setQuitMode(mode: QuitMode): void;
}

export interface StopOnQuitDeps {
  settingsStore: Pick<DesktopSettingsStore, "get">;
  isDesktopManagedDaemonRunning: () => boolean;
  stopDaemon: () => Promise<unknown>;
  showShutdownFeedback: () => void;
}

/**
 * How the app is quitting. `quit` follows the keep-running setting; `quit-and-stop` is the menu
 * item that always stops the managed daemon; `bundle-replaced` is ADR-0075 §4, when the app found
 * its own bundle removed or replaced while it ran.
 */
export type QuitMode = "quit" | "quit-and-stop" | "bundle-replaced";

export function shouldStopDesktopManagedDaemonOnQuit(
  settings: QuitLifecycleSettings,
  mode: QuitMode = "quit",
): boolean {
  return mode !== "quit" || !settings.daemon.keepRunningAfterQuit;
}

export async function stopDesktopManagedDaemonOnQuitIfNeeded(
  deps: StopOnQuitDeps,
  mode: QuitMode = "quit",
): Promise<boolean> {
  const settings = await deps.settingsStore.get();
  if (!shouldStopDesktopManagedDaemonOnQuit(settings, mode)) {
    return false;
  }

  if (!deps.isDesktopManagedDaemonRunning()) {
    return false;
  }

  deps.showShutdownFeedback();
  await deps.stopDaemon();
  return true;
}

export function createQuitLifecycle({
  app,
  closeTransportSessions,
  stopDesktopManagedDaemonIfNeeded,
  onStopError,
}: {
  app: BeforeQuitApp;
  closeTransportSessions: () => void;
  stopDesktopManagedDaemonIfNeeded: (mode: QuitMode) => Promise<boolean>;
  onStopError: (error: unknown) => void;
}): QuitLifecycle {
  let quitting = false;
  let quitMode: QuitMode = "quit";

  function handleBeforeQuit(event: BeforeQuitEvent): void {
    closeTransportSessions();
    if (quitting) {
      return;
    }

    quitting = true;
    event.preventDefault();

    void (async () => {
      try {
        await stopDesktopManagedDaemonIfNeeded(quitMode);
      } catch (error) {
        onStopError(error);
      }
      app.exit(0);
    })();
  }

  function setQuitMode(mode: QuitMode): void {
    if (!quitting) quitMode = mode;
  }

  return { handleBeforeQuit, setQuitMode };
}
