import { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import { Portal, PortalHost } from "@gorhom/portal";
import { create } from "zustand";
import { StyleSheet } from "react-native-unistyles";

/** The focused workspace portals its tab switcher into the compact header's title (spec 38 §5). */
export const GUMLOOP_COMPACT_TITLE_HOST = "gumloop-compact-header-title";

// Counts mounted title portals, so the header draws its own title only while no screen owns it.
const useTitleOwners = create<{ owners: number }>(() => ({ owners: 0 }));

export function CompactHeaderTitlePortal({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!enabled) return;
    useTitleOwners.setState((state) => ({ owners: state.owners + 1 }));
    return () => useTitleOwners.setState((state) => ({ owners: state.owners - 1 }));
  }, [enabled]);
  if (!enabled) return null;
  return <Portal hostName={GUMLOOP_COMPACT_TITLE_HOST}>{children}</Portal>;
}

/** The header's title slot: a screen's portaled title when one is mounted, else `fallback`. */
export function CompactHeaderTitleSlot({ fallback }: { fallback: ReactNode }) {
  const owned = useTitleOwners((state) => state.owners > 0);
  return (
    <View style={styles.slot}>
      {owned ? null : fallback}
      <PortalHost name={GUMLOOP_COMPACT_TITLE_HOST} />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
});
