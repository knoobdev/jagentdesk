import { useCallback, useMemo, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Clock, RefreshCw } from "lucide-react-native";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  AdaptiveModalSheet,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownTrigger,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import {
  RANGE_PRESETS,
  formatDateTime,
  utcOffsetLabel,
  type RangePreset,
  type TimeRange,
} from "./model";
import { useCockpitActions, useCockpitView } from "./store";
import { ToneChip, type ChipTone } from "./ui";

const ThemedClock = withUnistyles(Clock);
const ThemedRefresh = withUnistyles(RefreshCw);
const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/** The long label ("Last 1 hour") of the current window. */
export function rangeLabelKey(range: TimeRange): string {
  return range.kind === "preset"
    ? `signozCockpit.range.${range.preset}`
    : "signozCockpit.range.custom";
}

function PresetItem({
  preset,
  selected,
  onPick,
}: {
  preset: RangePreset;
  selected: boolean;
  onPick: (preset: RangePreset) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(preset), [onPick, preset]);
  const code = useMemo(() => <Text style={styles.code}>{preset}</Text>, [preset]);
  return (
    <DropdownMenuItem
      onSelect={pick}
      selected={selected}
      leading={code}
      testID={`signoz-range-${preset}`}
    >
      {t(`signozCockpit.range.${preset}`)}
    </DropdownMenuItem>
  );
}

/** Parses "YYYY-MM-DD HH:mm[:ss]" in local time. */
function parseLocal(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const date = new Date(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? 0),
  );
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function CustomRangeSheet({
  serverId,
  visible,
  onClose,
}: {
  serverId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { setCustomRange } = useCockpitActions(serverId);
  const now = Date.now();
  const [start, setStart] = useState(() => formatDateTime(now - 3_600_000).slice(0, 16));
  const [end, setEnd] = useState(() => formatDateTime(now).slice(0, 16));
  const startMs = parseLocal(start);
  const endMs = parseLocal(end);
  const valid = startMs !== null && endMs !== null && startMs < endMs;
  const apply = useCallback(() => {
    if (startMs === null || endMs === null) return;
    setCustomRange(startMs, endMs);
    onClose();
  }, [endMs, onClose, setCustomRange, startMs]);
  const header = useMemo(() => ({ title: t("signozCockpit.range.customTitle") }), [t]);
  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={onClose}
      desktopMaxWidth={420}
      testID="signoz-custom-range"
    >
      <View style={styles.customBody}>
        <Text style={styles.customLabel}>{t("signozCockpit.range.start")}</Text>
        <ThemedInput
          value={start}
          onChangeText={setStart}
          style={styles.customInput}
          autoCapitalize="none"
          testID="signoz-custom-start"
        />
        <Text style={styles.customLabel}>{t("signozCockpit.range.end")}</Text>
        <ThemedInput
          value={end}
          onChangeText={setEnd}
          style={styles.customInput}
          autoCapitalize="none"
          testID="signoz-custom-end"
        />
        <Text style={styles.customHint}>
          {t("signozCockpit.range.customHint", { zone: utcOffsetLabel(now) })}
        </Text>
        <Button variant="default" onPress={apply} disabled={!valid} testID="signoz-custom-apply">
          {t("signozCockpit.range.apply")}
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}
const ThemedInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

/**
 * SigNoz's time picker: the relative code ("1h"), the window ("Last 1 hour"), the viewer's UTC
 * offset; relative presets and a custom start/end. The cockpit's only time control.
 */
export function TimeRangePicker({ serverId, compact }: { serverId: string; compact?: boolean }) {
  const { t } = useTranslation();
  const { range } = useCockpitView(serverId);
  const { setPreset } = useCockpitActions(serverId);
  const [custom, setCustom] = useState(false);
  const openCustom = useCallback(() => setCustom(true), []);
  const closeCustom = useCallback(() => setCustom(false), []);
  // Phones show the clock times only, so the refresh control still fits on the row.
  const label =
    range.kind === "preset"
      ? t(`signozCockpit.range.${range.preset}`)
      : `${formatDateTime(range.start_ms).slice(compact ? 11 : 0, 16)} – ${formatDateTime(range.end_ms).slice(compact ? 11 : 0, 16)}`;
  return (
    <>
      <DropdownMenu>
        <DropdownTrigger
          style={styles.picker}
          testID="signoz-range"
          accessibilityLabel={t("signozCockpit.range.label")}
        >
          <ThemedClock size={14} uniProps={mutedIcon} />
          <Text style={styles.code}>{range.kind === "preset" ? range.preset : "custom"}</Text>
          <Text style={styles.pickerText} numberOfLines={1}>
            {label}
          </Text>
          {compact ? null : <Text style={styles.zone}>{utcOffsetLabel(Date.now())}</Text>}
        </DropdownTrigger>
        <DropdownMenuContent align="end" width={260} scrollable maxHeight={460}>
          {RANGE_PRESETS.map((preset) => (
            <PresetItem
              key={preset}
              preset={preset}
              selected={range.kind === "preset" && range.preset === preset}
              onPick={setPreset}
            />
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={openCustom}
            selected={range.kind === "custom"}
            testID="signoz-range-custom"
          >
            {t("signozCockpit.range.customItem")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {custom ? (
        <CustomRangeSheet serverId={serverId} visible={custom} onClose={closeCustom} />
      ) : null}
    </>
  );
}

const REFRESH_CHOICES = [0, 10_000, 30_000, 60_000, 300_000] as const;

function RefreshItem({
  ms,
  selected,
  onPick,
}: {
  ms: number;
  selected: boolean;
  onPick: (ms: number) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(ms), [ms, onPick]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected} testID={`signoz-refresh-${ms}`}>
      {ms === 0
        ? t("signozCockpit.refreshOff")
        : t("signozCockpit.refreshEvery", { seconds: ms / 1000 })}
    </DropdownMenuItem>
  );
}

/** Refresh now, plus SigNoz's auto-refresh interval menu. */
export function RefreshControl({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { refreshMs } = useCockpitView(serverId);
  const { refresh, setRefreshMs } = useCockpitActions(serverId);
  return (
    <View style={styles.refresh}>
      <Button
        size="sm"
        variant="secondary"
        leftIcon={RefreshCw}
        onPress={refresh}
        accessibilityLabel={t("signozCockpit.refresh")}
        testID="signoz-refresh"
      />
      <DropdownMenu>
        <DropdownTrigger
          style={styles.refreshMenu}
          testID="signoz-refresh-menu"
          accessibilityLabel={t("signozCockpit.autoRefresh")}
        >
          {refreshMs > 0 ? (
            <Text style={styles.code}>{`${refreshMs / 1000}s`}</Text>
          ) : (
            <ThemedRefresh size={12} uniProps={mutedIcon} />
          )}
        </DropdownTrigger>
        <DropdownMenuContent align="end" width={200}>
          {REFRESH_CHOICES.map((ms) => (
            <RefreshItem key={ms} ms={ms} selected={refreshMs === ms} onPick={setRefreshMs} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

export function statusTone(status: string): ChipTone {
  if (status === "connected") return "success";
  if (status === "checking") return "muted";
  if (status === "sign_in_again" || status === "unauthorized") return "warning";
  return "danger";
}

export function roleKey(role: string | null): string {
  if (role === "viewer" || role === "editor" || role === "admin")
    return `signoz.settings.role.${role}`;
  return "signoz.settings.role.unknown";
}

function ConnectionItem({
  connection,
  selected,
  onPick,
}: {
  connection: SignozConnection;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(connection.id), [connection.id, onPick]);
  const parts = [
    t(roleKey(connection.role)),
    t(`signoz.settings.status.${connection.status}`, connection.status),
  ];
  if (connection.isDefault) parts.push(t("signoz.settings.default"));
  return (
    <DropdownMenuItem
      onSelect={pick}
      selected={selected}
      description={parts.join(" · ")}
      testID={`signoz-connection-${connection.id}`}
    >
      {connection.name}
    </DropdownMenuItem>
  );
}

/** Which SigNoz connection the cockpit reads; shows its role and status. */
export function ConnectionPicker({
  serverId,
  connections,
  connection,
}: {
  serverId: string;
  connections: readonly SignozConnection[];
  connection: SignozConnection;
}) {
  const { t } = useTranslation();
  const { setConnection } = useCockpitActions(serverId);
  return (
    <View style={styles.connection}>
      <DropdownMenu>
        <DropdownTrigger
          style={[styles.picker, styles.pickerFull]}
          testID="signoz-connection-picker"
          accessibilityLabel={t("signozCockpit.connection")}
        >
          <Text style={styles.connectionName} numberOfLines={1}>
            {connection.name}
          </Text>
        </DropdownTrigger>
        <DropdownMenuContent align="start" width={280}>
          {connections.map((entry) => (
            <ConnectionItem
              key={entry.id}
              connection={entry}
              selected={entry.id === connection.id}
              onPick={setConnection}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <View style={styles.connectionMeta}>
        <ToneChip
          label={t(roleKey(connection.role))}
          tone="muted"
          testID="signoz-connection-role"
        />
        <ToneChip
          label={t(`signoz.settings.status.${connection.status}`, connection.status)}
          tone={statusTone(connection.status)}
          testID="signoz-connection-status"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  picker: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  pickerFull: { alignSelf: "stretch" },
  pickerText: { fontSize: 13, color: theme.colors.foreground, flexShrink: 1 },
  code: {
    fontSize: 11,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
  },
  zone: {
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
  },
  refresh: { flexDirection: "row", alignItems: "center", gap: 4 },
  refreshMenu: {
    height: 32,
    minWidth: 32,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  customBody: { gap: theme.spacing[2], padding: theme.spacing[4] },
  customLabel: { fontSize: 12, color: theme.colors.foregroundMuted },
  customInput: {
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: 13,
  },
  customHint: { fontSize: 12, color: theme.colors.foregroundMuted, marginBottom: theme.spacing[2] },
  connection: { gap: theme.spacing[2] },
  connectionName: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  connectionMeta: { flexDirection: "row", gap: theme.spacing[2], flexWrap: "wrap" },
}));
