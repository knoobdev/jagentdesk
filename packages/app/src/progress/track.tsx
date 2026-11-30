import { memo, useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ListChecks } from "lucide-react-native";
import { ComposerTrackPill } from "@/composer/tracks";
import { composerPillStyles } from "@/composer/pill-styles";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { ProgressView } from "./progress-view";

/**
 * ADR-0073 §5: `Progress {{done}}/{{total}}` in the composer's tracker rail, from the agent
 * payload's summary — so it appears as soon as the agent reports. Wide screens open the
 * inspector's Progress tab; phones open a sheet. With only inferred parts it reads "Progress".
 */
export const ProgressTrack = memo(function ProgressTrack({
  serverId,
  agentId,
  onOpenInspector,
}: {
  serverId: string;
  agentId: string;
  onOpenInspector: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const supported = useHostFeature(serverId, "agentProgress");
  const summary = useSessionStore((state) => {
    const session = state.sessions[serverId];
    return (session?.agents.get(agentId) ?? session?.agentDetails.get(agentId))?.progress;
  });
  const [open, setOpen] = useState(false);
  const hasBoard = Boolean(summary?.updatedAt);
  const label = hasBoard
    ? t("progress.pill", { done: summary?.done ?? 0, total: summary?.total ?? 0 })
    : t("progress.pillInferred");
  const accessibilityLabel = hasBoard
    ? t("progress.pillLabel", { done: summary?.done ?? 0, total: summary?.total ?? 0 })
    : label;
  const segments = useMemo(() => [{ bucket: null, text: label }], [label]);
  if (!supported || !summary || (!hasBoard && !summary.inferred && !summary.detached)) return null;
  if (!isCompact) {
    return (
      <InspectorPill
        label={label}
        accessibilityLabel={accessibilityLabel}
        onPress={onOpenInspector}
      />
    );
  }
  return (
    <ComposerTrackPill
      testID="progress-pill"
      panelTitle={t("progress.title")}
      segments={segments}
      accessibilityLabel={accessibilityLabel}
      leading={PROGRESS_ICON}
      open={open}
      onOpenChange={setOpen}
    >
      {open ? (
        <View style={styles.sheetBody}>
          <ProgressView serverId={serverId} agentId={agentId} scroll={false} />
        </View>
      ) : null}
    </ComposerTrackPill>
  );
});

const ThemedListChecks = withUnistyles(ListChecks);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const PROGRESS_ICON = <ThemedListChecks size={14} uniProps={muted} />;

function InspectorPill({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}): ReactElement {
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const bodyStyle = useMemo(
    () => [composerPillStyles.body, hovered && composerPillStyles.bodyActive],
    [hovered],
  );
  return (
    <Pressable
      testID="progress-pill"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={bodyStyle}
    >
      {PROGRESS_ICON}
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  sheetBody: { paddingHorizontal: theme.spacing[3], paddingBottom: theme.spacing[4] },
}));
