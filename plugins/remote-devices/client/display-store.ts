import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// The display the person last chose for each device (ADR-0082 §2), kept across app restarts.
// Keyed by host and device: one host's "Display 2" says nothing about another's.

interface DisplayChoiceState {
  chosen: Record<string, string>;
  choose: (serverId: string, deviceKey: string, displayId: string) => void;
}

export function displayChoiceKey(serverId: string, deviceKey: string): string {
  return `${serverId}|${deviceKey}`;
}

export const useDisplayChoiceStore = create<DisplayChoiceState>()(
  persist(
    (set) => ({
      chosen: {},
      choose: (serverId, deviceKey, displayId) =>
        set((state) => ({
          chosen: { ...state.chosen, [displayChoiceKey(serverId, deviceKey)]: displayId },
        })),
    }),
    {
      name: "@jagentdesk:remote-devices-display",
      storage: createJSONStorage(() => AsyncStorage),
      version: 1,
    },
  ),
);

export function useChosenDisplay(serverId: string, deviceKey: string): string | undefined {
  return useDisplayChoiceStore((state) => state.chosen[displayChoiceKey(serverId, deviceKey)]);
}
