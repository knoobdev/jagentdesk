import AsyncStorage from "@react-native-async-storage/async-storage";
import { BrowserAutomationBrowserIdSchema } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  applyBrowserPatch,
  type BrowserIndexState,
  type BrowserRecord,
  type BrowserRecordPatch,
  type BrowserRoutingMode,
  type BrowserTabOpener,
  createBrowserRecord,
  normalizeBrowserUrl,
  removeBrowserFromIndex,
  sanitizeBrowsersForPersist,
  trimNonEmpty,
} from "./state";

export { resolveBrowserRoutingMode } from "./state";
export type { BrowserRecord, BrowserRoutingMode, BrowserTabOpener } from "./state";

interface BrowserStoreState extends BrowserIndexState {
  createBrowser: (input?: {
    initialUrl?: string;
    openedBy?: BrowserTabOpener;
    routingMode?: BrowserRoutingMode;
  }) => string;
  /** Keeps a record for a live webview whose record was lost, so a tab can show it again. */
  ensureBrowser: (input: { browserId: string; url: string; title: string }) => void;
  updateBrowser: (browserId: string, patch: BrowserRecordPatch) => void;
  setBrowserRoutingMode: (browserId: string, routingMode: BrowserRoutingMode) => void;
  removeBrowser: (browserId: string) => void;
}

function createBrowserId(): string {
  let browserId: string;
  if (typeof globalThis.crypto?.randomUUID === "function") {
    browserId = globalThis.crypto.randomUUID();
  } else {
    const randomSuffix = Math.random().toString(16).slice(2) || "0";
    browserId = `${Date.now()}-${randomSuffix}`;
  }
  return BrowserAutomationBrowserIdSchema.parse(browserId);
}

export const useBrowserStore = create<BrowserStoreState>()(
  persist(
    (set) => ({
      browsersById: {},
      createBrowser: (input) => {
        const browserId = createBrowserId();
        const record = createBrowserRecord({
          browserId,
          initialUrl: input?.initialUrl,
          now: Date.now(),
          ...(input?.openedBy ? { openedBy: input.openedBy } : {}),
          ...(input?.routingMode ? { routingMode: input.routingMode } : {}),
        });

        set((state) => ({
          browsersById: {
            ...state.browsersById,
            [browserId]: record,
          },
        }));

        return browserId;
      },
      ensureBrowser: (input) => {
        set((state) => {
          if (state.browsersById[input.browserId]) {
            return state;
          }
          const record = createBrowserRecord({
            browserId: input.browserId,
            initialUrl: input.url,
            now: Date.now(),
          });
          return {
            browsersById: {
              ...state.browsersById,
              [input.browserId]: { ...record, title: input.title },
            },
          };
        });
      },
      updateBrowser: (browserId, patch) => {
        set((state) => applyBrowserPatch(state, browserId, patch));
      },
      setBrowserRoutingMode: (browserId, routingMode) => {
        set((state) => applyBrowserPatch(state, browserId, { routingMode }));
      },
      removeBrowser: (browserId) => {
        set((state) => removeBrowserFromIndex(state, browserId));
      },
    }),
    {
      name: "workspace-browser-store",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => sanitizeBrowsersForPersist(state),
    },
  ),
);

export function getBrowserRecord(browserId: string): BrowserRecord | null {
  const normalizedBrowserId = trimNonEmpty(browserId);
  if (!normalizedBrowserId) {
    return null;
  }
  return useBrowserStore.getState().browsersById[normalizedBrowserId] ?? null;
}

export function createWorkspaceBrowser(input?: {
  initialUrl?: string;
  openedBy?: BrowserTabOpener;
  routingMode?: BrowserRoutingMode;
}): {
  browserId: string;
  url: string;
} {
  const browserId = useBrowserStore.getState().createBrowser(input);
  const record = getBrowserRecord(browserId);
  return {
    browserId,
    url: record?.url ?? normalizeBrowserUrl(input?.initialUrl),
  };
}

export function normalizeWorkspaceBrowserUrl(value: string | null | undefined): string {
  return normalizeBrowserUrl(value);
}
