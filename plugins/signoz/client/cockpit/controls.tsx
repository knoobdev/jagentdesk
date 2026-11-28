import { useCallback } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react-native";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownTrigger,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { RANGE_PRESETS, type RangePreset, type TimeRange } from "./model";
import { useCockpitActions, useCockpitView } from "./store";
import { ToneChip, type ChipTone } from "./ui";

const ThemedClock = withUnistyles(Clock);
const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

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
  return (
    <DropdownMenuItem onSelect={pick} selected={selected} testID={`signoz-range-${preset}`}>
      {t(`signozCockpit.range.${preset}`)}
    </DropdownMenuItem>
  );
}

/** "Last 15m / 1h / 6h / 24h / 7d" (spec 43.3). */
export function TimeRangePicker({
  serverId,
  fullWidth,
}: {
  serverId: string;
  fullWidth?: boolean;
}) {
  const { t } = useTranslation();
  const { range } = useCockpitView(serverId);
  const { setPreset } = useCockpitActions(serverId);
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={[styles.trigger, fullWidth ? styles.triggerFull : null]}
        testID="signoz-range"
        accessibilityLabel={t("signozCockpit.range.label")}
      >
        <ThemedClock size={14} uniProps={mutedIcon} />
        <Text style={styles.triggerText} numberOfLines={1}>
          {t(rangeLabelKey(range))}
        </Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start" width={200}>
        {RANGE_PRESETS.map((preset) => (
          <PresetItem
            key={preset}
            preset={preset}
            selected={range.kind === "preset" && range.preset === preset}
            onPick={setPreset}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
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
          style={[styles.trigger, styles.triggerFull]}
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
  trigger: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  triggerFull: { alignSelf: "stretch" },
  triggerText: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  connection: { gap: theme.spacing[2] },
  connectionName: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  connectionMeta: { flexDirection: "row", gap: theme.spacing[2], flexWrap: "wrap" },
}));
