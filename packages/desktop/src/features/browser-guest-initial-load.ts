import log from "electron-log";
import type { IdentityOutcome } from "./browser-stealth.js";
import { isGuestGone, runWhenGuestSettled } from "./guest-teardown.js";

/** How long a held first load waits for the identity before the timeout policy applies (spec 04 §27d.3). */
export const IDENTITY_LOAD_TIMEOUT_MS = 10_000;
/** Held loads after the first one that a renderer exit interrupted; a renderer that keeps dying gets no more. */
export const MAX_HELD_LOAD_RESTARTS = 2;
/** A load can fail just before Electron reports the renderer gone; look again after this long. */
export const RENDERER_EXIT_SETTLE_MS = 300;

export interface HeldGuestContents {
  readonly id: number;
  isDestroyed(): boolean;
  isCrashed(): boolean;
  loadURL(url: string): Promise<void>;
  readonly navigationHistory?: {
    length(): number;
    getEntryAtIndex(index: number): { url: string } | null | undefined;
    removeEntryAtIndex(index: number): boolean;
  };
}

/**
 * browser-stealth.ts loads `about:blank` to give a held guest a renderer. Once the held URL
 * has loaded, that entry goes, so Back from the agent's first page does not show a blank tab.
 */
function dropRendererStartEntry(contents: HeldGuestContents): void {
  const history = contents.navigationHistory;
  if (!history || history.length() < 2 || history.getEntryAtIndex(0)?.url !== "about:blank") {
    return;
  }
  history.removeEntryAtIndex(0);
}

/**
 * Run `task` if the guest's renderer is gone: now, or after {@link RENDERER_EXIT_SETTLE_MS}
 * when the failed load was reported first. A load that failed with a live renderer shows
 * Chromium's error page and reloads normally; nothing to do then.
 */
function whenRendererExited(contents: HeldGuestContents, task: () => void): void {
  runWhenGuestSettled(contents, () => {
    if (contents.isCrashed()) {
      task();
      return;
    }
    setTimeout(() => {
      if (!isGuestGone(contents) && contents.isCrashed()) {
        task();
      }
    }, RENDERER_EXIT_SETTLE_MS).unref?.();
  });
}

/**
 * Load a guest's held first URL once its identity is applied (ADR-0026: the first request
 * carries the identity).
 *
 * - The guest closed: nothing; it must not be touched (guest-teardown.ts).
 * - The identity could not be applied, or is still pending after `timeoutMs`: with a
 *   profile or the legacy stealth toggle the URL stays held (fail-closed) and the error is
 *   logged; without one the session's plain Chrome UA is the whole identity, so it loads.
 *   A held URL still loads if the identity lands after the timeout.
 * - The renderer exits while the held URL loads (the load fails, the guest is left on the
 *   blank page that started its renderer): `reapplyIdentity` starts a renderer and applies
 *   the identity again, then the held URL loads again (spec 04 §27d.3). Without this the tab
 *   stayed blank for good and a reload reloaded the blank page.
 */
export function loadHeldGuestUrlAfterIdentity(input: {
  contents: HeldGuestContents;
  initialUrl: string | null;
  identity: Promise<IdentityOutcome>;
  identityProtected: () => boolean;
  /** Start a renderer for the guest and apply its identity again (browser-stealth.ts). */
  reapplyIdentity?: () => Promise<IdentityOutcome>;
  /** Marks the tab "Not responding" in the open browser tabs list (spec 04 §27d.1/§27d.3). */
  setNotResponding?: (notResponding: boolean) => void;
  timeoutMs?: number;
}): void {
  const { contents, initialUrl, identity, identityProtected } = input;
  const setNotResponding = input.setNotResponding ?? (() => {});
  if (!initialUrl) {
    return;
  }
  let timedOut = false;
  const webContentsId = contents.id;
  let settled = false;
  let restarts = 0;
  const startLoad = () => {
    runWhenGuestSettled(contents, () => {
      contents.loadURL(initialUrl).then(
        () => runWhenGuestSettled(contents, () => dropRendererStartEntry(contents)),
        (error: unknown) => {
          // ERR_ABORTED: the page navigated again before the first load finished.
          if (error instanceof Error && error.message.includes("ERR_ABORTED")) return;
          log.warn("[browser-stealth] initial guest load failed", {
            webContentsId,
            error: error instanceof Error ? error.message : String(error),
          });
          whenRendererExited(contents, restartAfterRendererExit);
        },
      );
    });
  };
  const restartAfterRendererExit = () => {
    const reapply = input.reapplyIdentity;
    if (!reapply) {
      return;
    }
    if (restarts >= MAX_HELD_LOAD_RESTARTS) {
      log.error(
        "[browser-stealth] the tab's renderer kept exiting; its first page stays unloaded",
        {
          webContentsId,
        },
      );
      return;
    }
    restarts += 1;
    log.warn("[browser-stealth] renderer exited during the held first load; loading it again", {
      webContentsId,
      restart: restarts,
    });
    reapply().then(loadAfterReapply, () => undefined);
  };
  const loadAfterReapply = (outcome: IdentityOutcome): void => {
    if (outcome === "closed" || isGuestGone(contents)) {
      return;
    }
    if (outcome !== "applied" && identityProtected()) {
      log.error("[browser-stealth] identity could not be applied again; not loading the tab", {
        webContentsId,
        outcome,
      });
      return;
    }
    startLoad();
  };
  const load = () => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    startLoad();
  };
  const timer = setTimeout(() => {
    if (settled || isGuestGone(contents)) {
      return;
    }
    timedOut = true;
    log.warn("[browser-stealth] identity apply timed out", { webContentsId });
    setNotResponding(true);
    if (!identityProtected()) {
      log.warn("[browser-stealth] identity still pending; loading with the session identity", {
        webContentsId,
      });
      load();
      return;
    }
    log.error("[browser-stealth] identity still pending; the tab's first load stays held", {
      webContentsId,
    });
  }, input.timeoutMs ?? IDENTITY_LOAD_TIMEOUT_MS);
  timer.unref?.();
  const onOutcome = (outcome: IdentityOutcome) => {
    if (timedOut && outcome !== "closed") {
      setNotResponding(false);
    }
    if (settled) {
      return;
    }
    if (outcome === "closed") {
      settled = true;
      clearTimeout(timer);
      return;
    }
    if (outcome === "unavailable" && identityProtected()) {
      settled = true;
      clearTimeout(timer);
      log.error("[browser-stealth] identity could not be applied; not loading the tab", {
        webContentsId,
      });
      return;
    }
    load();
  };
  identity.then(onOutcome, () => onOutcome("failed"));
}
