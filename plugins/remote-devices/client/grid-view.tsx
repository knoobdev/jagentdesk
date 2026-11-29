import { memo, useCallback, useMemo } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { type Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import type { RemoteDevicesApi } from "./api";
import { frameUri, GRID_FPS, useLiveFrames } from "./live";
import { osLine, type DeviceListRow } from "./model";
import { openDevice } from "./nav";
import type { RemoteDeviceView } from "./types";
import { DeviceGlyph, StatusDot, useStatusLabel } from "./ui";

// Grid of many devices (spec 45.2): one small live picture per device, refreshed every 2 s
// (`GRID_FPS`), only while the grid is on screen. A tile opens the device page.

function tileStyle({ hovered }: { hovered?: boolean }) {
  return [styles.tile, hovered ? styles.tileHover : null];
}

const DeviceTile = memo(function DeviceTile({
  api,
  device,
  active,
}: {
  api: RemoteDevicesApi | null;
  device: RemoteDeviceView;
  active: boolean;
}) {
  const { t } = useTranslation();
  const status = useStatusLabel(device);
  const canWatch = device.online && device.capabilities.includes("live");
  const live = useLiveFrames(api, device.key, GRID_FPS, active && canWatch);
  const open = useCallback(() => openDevice(device.key, "screen"), [device.key]);
  const uri = live.frame ? frameUri(live.frame) : null;
  const source = useMemo(() => (uri ? { uri } : null), [uri]);
  let placeholder = status;
  if (canWatch) placeholder = "";
  else if (device.online) placeholder = t("remoteDevices.grid.noScreen");
  return (
    <Pressable
      style={tileStyle}
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={device.name}
      testID={`remote-device-tile-${device.key}`}
    >
      <View style={styles.thumb}>
        {source ? (
          <Image
            source={source}
            style={styles.image}
            resizeMode="contain"
            fadeDuration={0}
            testID={`remote-device-tile-frame-${device.key}`}
          />
        ) : (
          <View style={styles.placeholder}>
            <DeviceGlyph device={device} size={28} muted />
            <Text style={styles.placeholderText}>{placeholder}</Text>
          </View>
        )}
      </View>
      <View style={styles.caption}>
        <StatusDot device={device} />
        <Text style={styles.name} numberOfLines={1}>
          {device.name}
        </Text>
      </View>
      <Text style={styles.meta} numberOfLines={1}>
        {`${status} · ${osLine(device)}`}
      </Text>
    </Pressable>
  );
});

export function DevicesGrid({
  api,
  rows,
  active,
}: {
  api: RemoteDevicesApi | null;
  rows: readonly DeviceListRow[];
  active: boolean;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) return <Text style={styles.empty}>{t("remoteDevices.grid.empty")}</Text>;
  return (
    <ScrollView contentContainerStyle={styles.grid} testID="remote-devices-grid">
      {rows.map((row) => (
        <DeviceTile key={row.device.key} api={api} device={row.device} active={active} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[4],
    paddingBottom: theme.spacing[6],
  },
  tile: {
    width: { xs: "100%", md: 280 },
    gap: 6,
    padding: theme.spacing[2],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  tileHover: { borderColor: theme.colors.foregroundExtraMuted },
  thumb: {
    height: 170,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: theme.colors.surface2,
  },
  image: { width: "100%", height: "100%" },
  placeholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.spacing[2] },
  placeholderText: { fontSize: 13, color: theme.colors.foregroundMuted },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: 4,
  },
  name: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  meta: { fontSize: 12, color: theme.colors.foregroundMuted, paddingHorizontal: 4 },
  empty: { fontSize: 14, color: theme.colors.foregroundMuted },
}));
