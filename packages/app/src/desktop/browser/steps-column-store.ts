import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Whether the agentic browser's steps column ("Agentic browser": tab title, status, the agent's
 * steps) sits left of the page in a wide browser pane. Stored per client, shared by every browser
 * tab. A pane narrower than `BROWSER_STEPS_INLINE_MIN_WIDTH` ignores it and starts closed
 * (spec 38 §4.5).
 */
interface BrowserStepsColumnState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const BROWSER_STEPS_COLUMN_STORAGE_KEY = "@jagentdesk:browser-steps-column";

export const useBrowserStepsColumnStore = create<BrowserStepsColumnState>()(
  persist(
    (set) => ({
      open: true,
      setOpen: (open) => set({ open }),
    }),
    {
      name: BROWSER_STEPS_COLUMN_STORAGE_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      version: 1,
      partialize: (state) => ({ open: state.open }),
    },
  ),
);
