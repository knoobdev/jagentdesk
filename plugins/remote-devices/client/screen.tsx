import { memo, useCallback, useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { LayoutGrid, List, MonitorSmartphone, Plus } from "lucide-react-native";
import {
  Alert,
  Button,
  PageHeader,
  SegmentedControl,
  useGumloopPageGutterStyle,
  useHostFeature,
  useHostRuntimeIsConnected,
  useIsCompactFormFactor,
  useLocalSearchParams,
  type PageHeaderPrimaryAction,
  type SegmentedControlOption,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { AddDeviceSheet } from "./add-device-sheet";
import { DevicePage } from "./device-page";
import { DevicesGrid } from "./grid-view";
import type { RemoteDevicesApi } from "./api";
import {
  groupDevices,
  osLine,
  type DeviceGroup,
  type DeviceListRow,
  type DeviceTab,
} from "./model";
import { firstParam, openDevice, useAddDeviceSheet } from "./nav";
import {
  refreshDevices,
  setDevicesView,
  useDevice,
  useDeviceList,
  useHostDevices,
  useRemoteDevicesSync,
} from "./store";
import { DeviceGlyph, StatusChip, TextChip, themed } from "./ui";

const EmptyGlyph = themed(MonitorSmartphone);

function renderListIcon({ color, size }: { color: string; size: number }) {
  return <List color={color} size={size} />;
}

function renderGridIcon({ color, size }: { color: string; size: number }) {
  return <LayoutGrid color={color} size={size} />;
}
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

// The Devices page (spec 45.1, 45.2). Without a selected device: the list (or the grid of live
// thumbnails) with "Add device"; on a phone this list is the way in, and a device opens full
// screen. With `?device=<key>`: the device page.

function rowStyle({ hovered }: { hovered?: boolean }) {
  return [styles.row, hovered ? styles.rowHover : null];
}

const DeviceTableRow = memo(function DeviceTableRow({
  row,
  compact,
}: {
  row: DeviceListRow;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const { device } = row;
  const open = useCallback(() => openDevice(device.key), [device.key]);
  return (
    <Pressable
      style={rowStyle}
      onPress={open}
      accessibilityRole="button"
      testID={`remote-device-list-${device.key}`}
    >
      <View style={[styles.deviceCell, row.depth ? styles.child : null]}>
        <View style={styles.iconCircle}>
          <DeviceGlyph device={device} />
        </View>
        <View style={styles.nameBlock}>
          <Text style={styles.name} numberOfLines={1}>
            {device.name}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {osLine(device)}
          </Text>
        </View>
      </View>
      <View style={styles.statusCell}>
        <StatusChip device={device} />
      </View>
      {compact ? null : (
        <View style={styles.modeCell}>
          <TextChip
            label={t(
              `remoteDevices.mode.${device.policy.mode === "unattended" ? "unattended" : "ask"}`,
            )}
          />
        </View>
      )}
      {compact ? null : (
        <Text style={styles.versionCell} numberOfLines={1}>
          {device.agentVersion}
        </Text>
      )}
    </Pressable>
  );
});

function DeviceTable({ rows, groups }: { rows: number; groups: DeviceGroup[] }) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  if (rows === 0) return <Text style={styles.muted}>{t("remoteDevices.empty.noMatch")}</Text>;
  return (
    <ScrollView contentContainerStyle={styles.table} testID="remote-devices-list">
      {groups.map((group, index) => (
        <View key={group.id}>
          <Text style={[styles.groupLabel, index === 0 ? styles.firstGroup : null]}>
            {t(`remoteDevices.groups.${group.id}`)}
          </Text>
          {group.rows.map((row) => (
            <DeviceTableRow key={row.device.key} row={row} compact={compact} />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function EmptyDevices({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.empty} testID="remote-devices-empty">
      <EmptyGlyph size={32} uniProps={mutedTint} />
      <Text style={styles.emptyTitle}>{t("remoteDevices.empty.title")}</Text>
      <Text style={styles.emptyBody}>{t("remoteDevices.empty.body")}</Text>
      <Button variant="default" leftIcon={Plus} onPress={onAdd} testID="remote-devices-empty-add">
        {t("remoteDevices.addDevice")}
      </Button>
    </View>
  );
}

function OverviewBody({
  api,
  supported,
  error,
  empty,
  layout,
  rows,
  groups,
  focused,
  onAdd,
  onRetry,
}: {
  api: RemoteDevicesApi | null;
  supported: boolean;
  error: string | null;
  empty: boolean;
  layout: "list" | "grid";
  rows: DeviceListRow[];
  groups: DeviceGroup[];
  focused: boolean;
  onAdd: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (!supported)
    return (
      <Text style={styles.muted} testID="remote-devices-unsupported">
        {t("remoteDevices.updateHost")}
      </Text>
    );
  if (error)
    return (
      <Alert variant="error" title={t("remoteDevices.loadFailed", { error })}>
        <Button size="sm" variant="outline" onPress={onRetry}>
          {t("remoteDevices.retry")}
        </Button>
      </Alert>
    );
  if (empty) return <EmptyDevices onAdd={onAdd} />;
  if (layout === "grid") return <DevicesGrid api={api} rows={rows} active={focused} />;
  return <DeviceTable rows={rows.length} groups={groups} />;
}

export function RemoteDevicesScreen({
  serverId,
  focused = true,
}: {
  serverId: string;
  focused?: boolean;
}) {
  const { t } = useTranslation();
  const gutter = useGumloopPageGutterStyle();
  const hostConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "remoteDevices");
  const api = useRemoteDevicesSync(serverId, supported);
  const params = useLocalSearchParams<{ device?: string; tab?: string }>();
  const selectedKey = firstParam(params.device) ?? null;
  const tab = (firstParam(params.tab) as DeviceTab | undefined) ?? null;
  const selected = useDevice(serverId, selectedKey);
  const devices = useDeviceList(serverId);
  const { loaded, error, query, filter, layout } = useHostDevices(serverId, (state) => ({
    loaded: state.loaded,
    error: state.error,
    query: state.query,
    filter: state.filter,
    layout: state.layout,
  }));
  const groups = useMemo(() => groupDevices(devices, { query, filter }), [devices, filter, query]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const addServerId = useAddDeviceSheet((state) => state.serverId);
  const openAdd = useCallback(() => useAddDeviceSheet.getState().open(serverId), [serverId]);
  const closeAdd = useCallback(() => useAddDeviceSheet.getState().close(), []);
  const retry = useCallback(() => {
    if (api) void refreshDevices(serverId, api);
  }, [api, serverId]);
  const setLayout = useCallback(
    (value: "list" | "grid") => setDevicesView(serverId, { layout: value }),
    [serverId],
  );
  const layoutOptions = useMemo<SegmentedControlOption<"list" | "grid">[]>(
    () => [
      {
        value: "list",
        label: t("remoteDevices.layout.list"),
        icon: renderListIcon,
        testID: "remote-devices-layout-list",
      },
      {
        value: "grid",
        label: t("remoteDevices.layout.grid"),
        icon: renderGridIcon,
        testID: "remote-devices-layout-grid",
      },
    ],
    [t],
  );
  const primaryAction = useMemo<PageHeaderPrimaryAction | null>(
    () =>
      supported
        ? {
            icon: Plus,
            label: t("remoteDevices.addDevice"),
            onPress: openAdd,
            testID: "remote-devices-add",
          }
        : null,
    [openAdd, supported, t],
  );

  const hasDevices = devices.length > 0;
  const layoutToggle = useMemo(
    () =>
      hasDevices ? (
        <SegmentedControl
          options={layoutOptions}
          value={layout}
          onValueChange={setLayout}
          size="sm"
          testID="remote-devices-layout"
        />
      ) : null,
    [hasDevices, layout, layoutOptions, setLayout],
  );

  const sheet = (
    <AddDeviceSheet
      api={api}
      serverId={serverId}
      visible={addServerId === serverId}
      onClose={closeAdd}
    />
  );

  if (selected) {
    return (
      <View style={styles.root} testID="remote-devices-screen">
        <DevicePage api={api} serverId={serverId} device={selected} tab={tab} focused={focused} />
        {sheet}
      </View>
    );
  }

  return (
    <View style={styles.root} testID="remote-devices-screen">
      <PageHeader
        icon={MonitorSmartphone}
        title={t("remoteDevices.title")}
        description={t("remoteDevices.description")}
        actions={layoutToggle}
        primaryAction={primaryAction}
      />
      <View style={[styles.body, gutter ?? styles.compactGutter]}>
        {hostConnected ? null : <Alert variant="warning" title={t("remoteDevices.offline")} />}
        <OverviewBody
          api={api}
          supported={supported}
          error={error}
          empty={loaded && !hasDevices}
          layout={layout}
          rows={rows}
          groups={groups}
          focused={focused}
          onAdd={openAdd}
          onRetry={retry}
        />
      </View>
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, backgroundColor: theme.colors.surface0 },
  body: { flex: 1, minHeight: 0, gap: theme.spacing[3], paddingTop: theme.spacing[2] },
  compactGutter: { paddingHorizontal: theme.spacing[4] },
  muted: { fontSize: 14, color: theme.colors.foregroundMuted },
  table: { paddingBottom: theme.spacing[6] },
  groupLabel: {
    marginTop: theme.spacing[4],
    marginBottom: theme.spacing[1],
    paddingHorizontal: theme.spacing[1],
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  firstGroup: { marginTop: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 56,
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowHover: { backgroundColor: theme.colors.surfaceSidebarHover },
  deviceCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  child: { paddingLeft: 28 },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  nameBlock: { flex: 1, minWidth: 0 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  sub: { fontSize: 12, color: theme.colors.foregroundMuted },
  statusCell: { width: { xs: 150, md: 220 }, alignItems: "flex-start", gap: theme.spacing[1] },
  modeCell: { width: 170, alignItems: "flex-start" },
  versionCell: {
    width: 80,
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  empty: { alignItems: "center", gap: theme.spacing[3], paddingVertical: theme.spacing[12] },
  emptyTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  emptyBody: {
    fontSize: 14,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
    maxWidth: 460,
  },
}));
