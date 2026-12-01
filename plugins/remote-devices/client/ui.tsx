import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Cable,
  Monitor,
  Signal,
  Smartphone,
  Tablet,
  Wifi,
  type LucideIcon,
} from "lucide-react-native";
import { formatTimeAgo, type Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import { deviceStatusKind, userAlsoInUse, type DeviceStatusKind } from "./model";
import type { DeviceStatusReport, RemoteDeviceView } from "./types";

// Small shared pieces of the Devices section: the status chip (spec 38 §4.6 "Chip trạng thái"),
// the device glyph and the owner's consent badge.

export function deviceIcon(device: Pick<RemoteDeviceView, "formFactor">): LucideIcon {
  if (device.formFactor === "phone") return Smartphone;
  if (device.formFactor === "tablet") return Tablet;
  return Monitor;
}

const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const fgTint = (theme: Theme) => ({ color: theme.colors.foreground });

function makeThemed(icon: LucideIcon) {
  return withUnistyles(icon);
}
const themedIcons = new Map<LucideIcon, ReturnType<typeof makeThemed>>();
/** The icon wired to Unistyles so `uniProps` can tint it from the theme. Cached per icon. */
export function themed(icon: LucideIcon) {
  let themedIcon = themedIcons.get(icon);
  if (!themedIcon) {
    themedIcon = makeThemed(icon);
    themedIcons.set(icon, themedIcon);
  }
  return themedIcon;
}

export function DeviceGlyph({
  device,
  size = 16,
  muted = false,
}: {
  device: Pick<RemoteDeviceView, "formFactor">;
  size?: number;
  muted?: boolean;
}) {
  const Icon = themed(deviceIcon(device));
  return <Icon size={size} uniProps={muted ? mutedTint : fgTint} />;
}

export function useStatusLabel(device: RemoteDeviceView): string {
  const { t } = useTranslation();
  return statusLabel(t, device, deviceStatusKind(device));
}

export function statusLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  device: RemoteDeviceView,
  kind: DeviceStatusKind,
): string {
  switch (kind) {
    case "online":
      return t("remoteDevices.status.online");
    case "offline":
      if (device.disconnectedByHost) return t("remoteDevices.status.disconnected");
      return device.lastSeenMs > 0
        ? t("remoteDevices.status.offline", { time: formatTimeAgo(new Date(device.lastSeenMs)) })
        : t("remoteDevices.status.offlineNever");
    case "controlled":
      return t("remoteDevices.status.controlled");
    case "waiting":
      return t("remoteDevices.status.waiting");
    case "in_use":
      return device.inUseBy?.agentTitle
        ? t("remoteDevices.status.in_use", { agent: device.inUseBy.agentTitle })
        : t("remoteDevices.status.inUseUnknown");
  }
}

const CHIP_STYLE: Record<
  DeviceStatusKind,
  "chipSuccess" | "chipMuted" | "chipWarning" | "chipAccent"
> = {
  online: "chipSuccess",
  offline: "chipMuted",
  in_use: "chipAccent",
  controlled: "chipAccent",
  waiting: "chipWarning",
};
const CHIP_TEXT: Record<
  DeviceStatusKind,
  "chipTextSuccess" | "chipTextMuted" | "chipTextWarning" | "chipTextAccent"
> = {
  online: "chipTextSuccess",
  offline: "chipTextMuted",
  in_use: "chipTextAccent",
  controlled: "chipTextAccent",
  waiting: "chipTextWarning",
};

/** The status; with an agent and the person both at work, "In use by you" next to it (ADR-0082 §1). */
export function StatusChip({ device, testID }: { device: RemoteDeviceView; testID?: string }) {
  const { t } = useTranslation();
  const kind = deviceStatusKind(device);
  const label = useStatusLabel(device);
  const chip = (
    <View style={[styles.chip, styles[CHIP_STYLE[kind]]]} testID={testID}>
      <Text style={[styles.chipText, styles[CHIP_TEXT[kind]]]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
  if (!userAlsoInUse(device)) return chip;
  return (
    <>
      {chip}
      <View
        style={[styles.chip, styles[CHIP_STYLE.controlled]]}
        testID={testID ? `${testID}-you` : undefined}
      >
        <Text style={[styles.chipText, styles[CHIP_TEXT.controlled]]} numberOfLines={1}>
          {t("remoteDevices.status.controlled")}
        </Text>
      </View>
    </>
  );
}

export function TextChip({
  label,
  tone = "muted",
  testID,
}: {
  label: string;
  tone?: "muted" | "warning";
  testID?: string;
}) {
  return (
    <View
      style={[styles.chip, tone === "warning" ? styles.chipWarning : styles.chipMuted]}
      testID={testID}
    >
      <Text
        style={[
          styles.chipText,
          tone === "warning" ? styles.chipTextWarning : styles.chipTextMuted,
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

const DOT_STYLE: Record<DeviceStatusKind, "dotOnline" | "dotOffline" | "dotWaiting" | "dotInUse"> =
  {
    online: "dotOnline",
    offline: "dotOffline",
    waiting: "dotWaiting",
    in_use: "dotInUse",
    controlled: "dotInUse",
  };

/** Small dot for dense rows (left column, grid tiles). */
export function StatusDot({ device }: { device: RemoteDeviceView }) {
  return <View style={[styles.dot, styles[DOT_STYLE[deviceStatusKind(device)]]]} />;
}

function batteryIcon(level: number, charging: boolean): LucideIcon {
  if (charging) return BatteryCharging;
  if (level >= 70) return BatteryFull;
  if (level >= 30) return BatteryMedium;
  return BatteryLow;
}

function networkIcon(network: NonNullable<DeviceStatusReport["network"]>): LucideIcon {
  if (network === "wifi") return Wifi;
  if (network === "ethernet") return Cable;
  return Signal;
}

/** Battery and network, when the device reports them. */
export function DeviceVitals({ device }: { device: RemoteDeviceView }) {
  const { t } = useTranslation();
  const battery = device.status?.battery;
  const network = device.status?.network;
  if (!battery && !network) return null;
  const BatteryIcon = battery ? themed(batteryIcon(battery.level, battery.charging)) : null;
  const NetworkIcon = network ? themed(networkIcon(network)) : null;
  return (
    <View style={styles.vitals} testID="remote-device-vitals">
      {battery && BatteryIcon ? (
        <View style={styles.vital}>
          <BatteryIcon size={14} uniProps={mutedTint} />
          <Text style={styles.vitalText}>
            {t(battery.charging ? "remoteDevices.batteryCharging" : "remoteDevices.battery", {
              level: Math.round(battery.level),
            })}
          </Text>
        </View>
      ) : null}
      {network && NetworkIcon ? (
        <View style={styles.vital}>
          <NetworkIcon size={14} uniProps={mutedTint} />
          <Text style={styles.vitalText}>{t(`remoteDevices.network.${network}`)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: 280,
  },
  chipText: { fontSize: 14, fontWeight: theme.fontWeight.medium },
  chipSuccess: { backgroundColor: theme.colors.statusSuccessBackground },
  chipTextSuccess: { color: theme.colors.statusSuccess },
  chipWarning: { backgroundColor: theme.colors.statusWarningBackground },
  chipTextWarning: { color: theme.colors.statusWarning },
  chipMuted: { backgroundColor: theme.colors.surface2 },
  chipTextMuted: { color: theme.colors.foregroundMuted },
  chipAccent: { backgroundColor: theme.colors.surface2 },
  chipTextAccent: { color: theme.colors.accent },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOnline: { backgroundColor: theme.colors.statusSuccess },
  dotOffline: { backgroundColor: theme.colors.foregroundExtraMuted },
  dotWaiting: { backgroundColor: theme.colors.statusWarning },
  dotInUse: { backgroundColor: theme.colors.accent },
  vitals: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  vital: { flexDirection: "row", alignItems: "center", gap: 4 },
  vitalText: { fontSize: 13, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
}));
