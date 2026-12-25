import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";

// Mounted workspace screens, oldest first.
let mountedScreens: readonly symbol[] = [];
const listeners = new Set<() => void>();

function setMountedScreens(next: readonly symbol[]): void {
  mountedScreens = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * False on a workspace screen covered by a newer copy of itself. Every copy resolves the workspace
 * open now, not the one it was opened on, so a covered copy would repeat each render, request and
 * subscription of the chat on screen. A covered screen draws again when the newer one closes.
 */
export function useIsNewestWorkspaceScreen(): boolean {
  const [id] = useState(() => Symbol("workspace-screen"));
  useLayoutEffect(() => {
    setMountedScreens([...mountedScreens, id]);
    return () => setMountedScreens(mountedScreens.filter((entry) => entry !== id));
  }, [id]);
  const isNewest = useCallback(
    () => !mountedScreens.includes(id) || mountedScreens.at(-1) === id,
    [id],
  );
  return useSyncExternalStore(subscribe, isNewest, isNewest);
}
