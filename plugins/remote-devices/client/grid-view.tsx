import { memo, useCallback, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { type Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import type { RemoteDevicesApi } from "./api";
import { frameUri, GRID_FPS, useLiveFrames } from "./live";
import { displayOptions, osLine, type DeviceListRow } from "./model";
import { openDevice } from "./nav";
import type { RemoteDeviceView } from "./types";
import { DeviceGlyph, StatusDot, useStatusLabel } from "./ui";

// Grid of many devices (spec 45.2): one small live picture per device (its primary display),
// refreshed every 2 s (`GRID_FPS`), only while the grid is on screen. A tile opens the device page.

function tileStyle(width: { width: number } | null) {
  return ({ hovered }: { hovered?: boolean }) => [
    styles.tile,
    width,
    hovered ? styles.tileHover : null,
  ];
}

/** Tiles are at least this wide; columns share the row so the grid spans the page. */
const MIN_TILE_WIDTH = 260;
const GAP = 16;

export function gridColumns(width: number): { columns: number; tileWidth: number } {
  if (width <= 0) return { columns: 1, tileWidth: 0 };
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_TILE_WIDTH + GAP)));
  return { columns, tileWidth: Math.floor((width - GAP * (columns - 1)) / columns) };
}

const DeviceTile = memo(function DeviceTile({
  api,
  device,
  active,
  width,
}: {
  api: RemoteDevicesApi | null;
  device: RemoteDeviceView;
  active: boolean;
  width: number;
}) {
  const { t } = useTranslation();
  const status = useStatusLabel(device);
  const canWatch = device.online && device.capabilities.includes("live");
  const live = useLiveFrames(api, device.key, GRID_FPS, active && canWatch);
  const open = useCallback(() => openDevice(device.key, "screen"), [device.key]);
  const uri = live.frame ? frameUri(live.frame) : null;
  const source = useMemo(() => (uri ? { uri } : null), [uri]);
  const sized = useMemo(() => (width > 0 ? { width } : null), [width]);
  const pressStyle = useMemo(() => tileStyle(sized), [sized]);
  // The tile shows the primary display; "2 displays" says there is more (ADR-0082 §4).
  const displayCount = displayOptions(device).filter((option) => option.n > 0).length;
  let placeholder = status;
  if (canWatch) placeholder = "";
  else if (device.online) placeholder = t("remoteDevices.grid.noScreen");
  return (
    <Pressable
      style={pressStyle}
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
      <Text style={styles.meta} numberOfLines={1} testID={`remote-device-tile-meta-${device.key}`}>
        {[
          status,
          osLine(device),
          displayCount > 1 ? t("remoteDevices.grid.displays", { count: displayCount }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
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
  const [width, setWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const { tileWidth } = gridColumns(width);
  if (rows.length === 0) return <Text style={styles.empty}>{t("remoteDevices.grid.empty")}</Text>;
  return (
    <ScrollView
      contentContainerStyle={styles.grid}
      onLayout={onLayout}
      testID="remote-devices-grid"
    >
      {rows.map((row) => (
        <DeviceTile
          key={row.device.key}
          api={api}
          device={row.device}
          active={active}
          width={tileWidth}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GAP,
    paddingBottom: theme.spacing[6],
  },
  tile: {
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
