import type * as LucideIcons from "lucide-react-native";

// The full Lucide set (~1,640 icon modules, 1.3 MiB) is an async chunk on web: host code imports
// single icons (babel/lucide-icon-imports.cjs), and only icons a plugin names by string need
// the set. It loads the first time such an icon draws and stays loaded.

export type LucideIconSet = typeof LucideIcons;

let loaded: LucideIconSet | null = null;
let loading: Promise<LucideIconSet> | null = null;
const listeners = new Set<() => void>();

export function getLucideIconSet(): LucideIconSet | null {
  return loaded;
}

export function loadLucideIconSet(): Promise<LucideIconSet> {
  loading ??= import("lucide-react-native").then(
    (set) => {
      loaded = set;
      for (const listener of Array.from(listeners)) listener();
      return set;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

export function subscribeLucideIconSet(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
