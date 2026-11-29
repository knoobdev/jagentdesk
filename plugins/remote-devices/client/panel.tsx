import { memo, useCallback, useMemo } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Plus, Search } from "lucide-react-native";
import {
  Button,
  GumloopRow,
  useGlobalSearchParams,
  useHostFeature,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { DEVICE_FILTERS, filterCounts, groupDevices, osLine, type DeviceFilter } from "./model";
import { firstParam, openDevice, useAddDeviceSheet } from "./nav";
import { setDevicesView, useDeviceList, useHostDevices, useRemoteDevicesSync } from "./store";
import type { RemoteDeviceView } from "./types";
import { deviceIcon, StatusDot, useStatusLabel } from "./ui";

// The Devices section's own left column (spec 45.1, 38 §4.3): + Add device, search, the
// Online / Offline / In use filter and the device list grouped as computers (an iOS host with its
// iPhones under it) then phones. On phones it is the drawer's drill-in.

const ThemedSearch = withUnistyles(Search);
const ThemedTextInput = withUnistyles(TextInput);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const placeholderTint = (theme: Theme) => ({ placeholderTextColor: theme.colors.foregroundMuted });

const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;

const DeviceRow = memo(function DeviceRow({
  device,
  depth,
  selected,
}: {
  device: RemoteDeviceView;
  depth: number;
  selected: boolean;
}) {
  const status = useStatusLabel(device);
  const open = useCallback(() => openDevice(device.key), [device.key]);
  const line = device.online ? status : `${status} · ${osLine(device)}`;
  const secondLine = useMemo(
    () => (
      <Text style={styles.secondLine} numberOfLines={1}>
        {line}
      </Text>
    ),
    [line],
  );
  return (
    <View style={depth ? styles.childRow : null}>
      <GumloopRow
        icon={deviceIcon(device)}
        label={device.name}
        selected={selected}
        onPress={open}
        secondLine={secondLine}
        testID={`remote-device-row-${device.key}`}
      >
        <View style={styles.trailing}>
          <StatusDot device={device} />
        </View>
      </GumloopRow>
    </View>
  );
});

function FilterChip({
  filter,
  active,
  count,
  onPick,
}: {
  filter: DeviceFilter;
  active: boolean;
  count: number;
  onPick: (filter: DeviceFilter) => void;
}) {
  const { t } = useTranslation();
  const press = useCallback(() => onPick(filter), [filter, onPick]);
  return (
    <Pressable
      style={active ? styles.filterActive : styles.filter}
      onPress={press}
      accessibilityRole="button"
      accessibilityState={active ? SELECTED : UNSELECTED}
      testID={`remote-devices-filter-${filter}`}
    >
      <Text style={active ? styles.filterTextActive : styles.filterText}>
        {t(`remoteDevices.filters.${filter}`)}
      </Text>
      <Text style={styles.filterCount}>{count}</Text>
    </Pressable>
  );
}

export function DevicesPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "remoteDevices" as never);
  useRemoteDevicesSync(serverId, supported);
  const devices = useDeviceList(serverId);
  const { query, filter } = useHostDevices(serverId, (state) => ({
    query: state.query,
    filter: state.filter,
  }));
  const params = useGlobalSearchParams<{ device?: string }>();
  const selectedKey = firstParam(params.device) ?? null;
  const groups = useMemo(() => groupDevices(devices, { query, filter }), [devices, filter, query]);
  const counts = useMemo(() => filterCounts(devices), [devices]);
  const setQuery = useCallback(
    (value: string) => setDevicesView(serverId, { query: value }),
    [serverId],
  );
  const setFilter = useCallback(
    (value: DeviceFilter) => setDevicesView(serverId, { filter: value }),
    [serverId],
  );
  const openAdd = useCallback(() => useAddDeviceSheet.getState().open(serverId), [serverId]);

  return (
    <ScrollView contentContainerStyle={styles.content} testID="remote-devices-panel">
      <Button
        variant="outline"
        size="sm"
        leftIcon={Plus}
        onPress={openAdd}
        disabled={!supported}
        testID="remote-devices-panel-add"
      >
        {t("remoteDevices.addDevice")}
      </Button>
      <View style={styles.search}>
        <ThemedSearch size={16} uniProps={mutedTint} />
        <ThemedTextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("remoteDevices.searchPlaceholder")}
          uniProps={placeholderTint}
          style={styles.searchInput}
          accessibilityLabel={t("remoteDevices.searchPlaceholder")}
          testID="remote-devices-search"
        />
      </View>
      <View style={styles.filters}>
        {DEVICE_FILTERS.map((entry) => (
          <FilterChip
            key={entry}
            filter={entry}
            active={filter === entry}
            count={counts[entry]}
            onPick={setFilter}
          />
        ))}
      </View>
      {groups.map((group) => (
        <View key={group.id} style={styles.group} testID={`remote-devices-group-${group.id}`}>
          <Text style={styles.groupTitle}>{t(`remoteDevices.groups.${group.id}`)}</Text>
          <View style={styles.rows}>
            {group.rows.map((row) => (
              <DeviceRow
                key={row.device.key}
                device={row.device}
                depth={row.depth}
                selected={row.device.key === selectedKey}
              />
            ))}
          </View>
        </View>
      ))}
      {devices.length > 0 && groups.length === 0 ? (
        <Text style={styles.empty}>{t("remoteDevices.empty.noMatch")}</Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { paddingHorizontal: 10, paddingBottom: 16, gap: theme.spacing[3] },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 34,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: theme.colors.foreground,
    paddingVertical: 0,
  },
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    padding: 4,
    borderRadius: 12,
    backgroundColor: theme.colors.surface2,
  },
  filter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  filterActive: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.sm,
  },
  filterText: { fontSize: 13, color: theme.colors.foregroundMuted },
  filterTextActive: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  filterCount: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  group: { gap: theme.spacing[1] },
  groupTitle: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[2],
  },
  rows: { gap: 2 },
  childRow: { paddingLeft: 16 },
  secondLine: { fontSize: 12, color: theme.colors.foregroundMuted },
  trailing: { marginLeft: "auto", paddingLeft: theme.spacing[2] },
  empty: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[2],
  },
}));
