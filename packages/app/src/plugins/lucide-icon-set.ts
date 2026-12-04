import * as LucideIcons from "lucide-react-native";

// Native bundles have no async chunks: the set is part of the app, available synchronously.
// The web build loads it on first use (lucide-icon-set.web.ts).

export type LucideIconSet = typeof LucideIcons;

export function getLucideIconSet(): LucideIconSet | null {
  return LucideIcons;
}

export function loadLucideIconSet(): Promise<LucideIconSet> {
  return Promise.resolve(LucideIcons);
}

export function subscribeLucideIconSet(_listener: () => void): () => void {
  return () => {};
}
