import { memo, useMemo, useState, type ReactElement } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Unlink } from "lucide-react-native";
import { ComposerTrackPill } from "@/composer/tracks";
import { useHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { DetachedView } from "./detached-view";

/**
 * ADR-0073 §7: `{{n}} detached` in the composer's tracker rail when the agent left processes
 * running with `nohup … & disown`. The count comes with the agent payload (recounted every
 * 60 s); opening the pill subscribes, which samples every 15 s. Popover on wide screens, sheet on
 * phones.
 */
export const DetachedTrack = memo(function DetachedTrack({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}): ReactElement | null {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "agentDetached");
  const count = useSessionStore((state) => {
    const session = state.sessions[serverId];
    return (session?.agents.get(agentId) ?? session?.agentDetails.get(agentId))?.progress?.detached;
  });
  const [open, setOpen] = useState(false);
  const label = t("detached.pill", { count: count ?? 0 });
  const segments = useMemo(() => [{ bucket: "running" as const, text: label }], [label]);
  if (!supported || !count) return null;
  return (
    <ComposerTrackPill
      testID="detached-pill"
      panelTitle={t("detached.title")}
      segments={segments}
      accessibilityLabel={t("detached.pillLabel", { count })}
      leading={DETACHED_ICON}
      open={open}
      onOpenChange={setOpen}
    >
      {open ? (
        <View style={styles.panelBody}>
          <DetachedView serverId={serverId} agentId={agentId} />
        </View>
      ) : null}
    </ComposerTrackPill>
  );
});

const ThemedUnlink = withUnistyles(Unlink);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const DETACHED_ICON = <ThemedUnlink size={14} uniProps={muted} />;

const styles = StyleSheet.create((theme) => ({
  panelBody: { paddingHorizontal: theme.spacing[3], paddingBottom: theme.spacing[2] },
}));
