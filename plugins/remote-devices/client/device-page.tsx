import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Plug, Power, Trash2 } from "lucide-react-native";
import {
  Button,
  PageHeader,
  Tabs,
  confirmDialog,
  useGumloopPageGutterStyle,
  useIsCompactFormFactor,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { ActivityTab } from "./activity-tab";
import { FilesTab } from "./files-tab";
import { childStateHintKey, deviceTabs, osLine, type DeviceTab } from "./model";
import { useBackToDeviceList } from "./back-keys";
import { closeDevice, openDevice, openDeviceTab } from "./nav";
import { DeviceChatPanel, useDeviceChat } from "./device-chat";
import { ScreenTab } from "./screen-tab";
import { ShellTab } from "./shell-tab";
import { useDevice } from "./store";
import type { RemoteDeviceView } from "./types";
import { DeviceGlyph, DeviceVitals, StatusChip, TextChip, deviceIcon, themed } from "./ui";

// The device page (spec 45.2): `←` back to the list, name, OS and version, status, battery/network,
// the owner's consent mode, Disconnect and Remove; then Screen / Files / Shell / Activity. A tab stays mounted after
// its first visit so the shell session survives switching tabs; the live view stops when hidden.

const BackGlyph = themed(ArrowLeft);
const fgTint = (theme: Theme) => ({ color: theme.colors.foreground });

function DeviceChips({
  device,
  host,
}: {
  device: RemoteDeviceView;
  host: RemoteDeviceView | null;
}) {
  const { t } = useTranslation();
  const hintKey = childStateHintKey(device.childState);
  return (
    <>
      <View style={styles.chips} testID="remote-device-chips">
        <StatusChip device={device} testID="remote-device-status" />
        <TextChip
          label={t(
            `remoteDevices.mode.${device.policy.mode === "unattended" ? "unattended" : "ask"}`,
          )}
          testID="remote-device-mode"
        />
        {device.policy.paused ? (
          <TextChip label={t("remoteDevices.status.paused")} tone="warning" />
        ) : null}
        {device.status?.locked ? (
          <TextChip label={t("remoteDevices.status.locked")} tone="warning" />
        ) : null}
        {device.childState && device.childState !== "ready" ? (
          <TextChip
            tone="warning"
            label={
              device.childState === "resign_due"
                ? t("remoteDevices.childState.resign_due", { count: device.resignDueInDays ?? 0 })
                : t(`remoteDevices.childState.${device.childState}`, {
                    defaultValue: device.childState,
                  })
            }
            testID="remote-device-child-state"
          />
        ) : null}
        {host ? <TextChip label={t("remoteDevices.hostOf", { host: host.name })} /> : null}
        <DeviceVitals device={device} />
      </View>
      {hintKey ? (
        <Text style={styles.childHint} testID="remote-device-child-hint">
          {t(hintKey)}
        </Text>
      ) : null}
    </>
  );
}

function TabBody({
  id,
  api,
  serverId,
  device,
  active,
}: {
  id: DeviceTab;
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
  active: boolean;
}) {
  switch (id) {
    case "screen":
      return <ScreenTab api={api} serverId={serverId} device={device} active={active} />;
    case "files":
      return <FilesTab api={api} serverId={serverId} device={device} />;
    case "shell":
      return <ShellTab api={api} device={device} />;
    case "activity":
      return <ActivityTab api={api} serverId={serverId} device={device} />;
  }
}

export function DevicePage({
  api,
  serverId,
  device,
  tab,
  focused,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
  tab: DeviceTab | null;
  focused: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const compact = useIsCompactFormFactor();
  const gutter = useGumloopPageGutterStyle();
  const host = useDevice(serverId, device.childId ? device.deviceId : null);
  const tabs = useMemo(() => deviceTabs(device), [device]);
  const current: DeviceTab = tab && tabs.includes(tab) ? tab : (tabs[0] ?? "activity");
  const chat = useDeviceChat(serverId, device);
  // Tabs visited on this device; a different device starts again from its first tab.
  const [visitedState, setVisitedState] = useState<{ key: string; tabs: DeviceTab[] }>({
    key: device.key,
    tabs: [current],
  });
  const visited = visitedState.key === device.key ? visitedState.tabs : [current];
  useEffect(() => {
    setVisitedState((state) => {
      if (state.key !== device.key) return { key: device.key, tabs: [current] };
      return state.tabs.includes(current)
        ? state
        : { key: state.key, tabs: [...state.tabs, current] };
    });
  }, [current, device.key]);

  const tabItems = useMemo(
    () => tabs.map((id) => ({ id, label: t(`remoteDevices.tabs.${id}`) })),
    [t, tabs],
  );
  const disconnect = useCallback(() => {
    if (!api) return;
    void api
      .call("remote_devices.disconnect.request", { deviceId: device.deviceId })
      .then(() => toast.show(t("remoteDevices.disconnected", { name: device.name })))
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }, [api, device.deviceId, device.name, t, toast]);
  const reconnect = useCallback(() => {
    if (!api) return;
    void api
      .call("remote_devices.reconnect.request", { deviceId: device.deviceId })
      .then(() => toast.show(t("remoteDevices.reconnected", { name: device.name })))
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }, [api, device.deviceId, device.name, t, toast]);
  const remove = useCallback(async () => {
    if (!api) return;
    const confirmed = await confirmDialog({
      title: t("remoteDevices.remove.title", { name: device.name }),
      message: device.capabilities.includes("ios_host")
        ? t("remoteDevices.remove.bodyHost")
        : t("remoteDevices.remove.body"),
      confirmLabel: t("remoteDevices.remove.confirm"),
      cancelLabel: t("remoteDevices.remove.cancel"),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await api.call("remote_devices.remove.request", { deviceId: device.deviceId });
      toast.show(t("remoteDevices.removed", { name: device.name }));
      closeDevice();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }, [api, device.capabilities, device.deviceId, device.name, t, toast]);
  const pressRemove = useCallback(() => void remove(), [remove]);
  // `←`, Esc and the phone's back return to the Devices list; its search and filters live in the
  // host's device store, so they are as the user left them. An iPhone behind a host goes back to
  // its host's page (spec 45.2, A45.11).
  const hostKey = host?.key ?? null;
  const hostName = host?.name ?? null;
  const goBack = useCallback(() => {
    if (hostKey) openDevice(hostKey);
    else closeDevice();
  }, [hostKey]);
  useBackToDeviceList(focused, goBack);
  const backLabel = hostName
    ? t("remoteDevices.actions.backToHost", { host: hostName })
    : t("remoteDevices.actions.backToDevices");
  const back = useMemo(
    () => ({
      onPress: goBack,
      label: backLabel,
      tooltip: hostName ?? t("remoteDevices.title"),
      testID: "remote-device-back",
    }),
    [backLabel, goBack, hostName, t],
  );

  // An iPhone behind a host is disconnected and removed through its host.
  const isChild = device.childId !== null;
  const actions = useMemo(
    () =>
      isChild ? null : (
        <>
          {device.disconnectedByHost ? (
            <Button
              size="sm"
              variant="default"
              leftIcon={Plug}
              onPress={reconnect}
              testID="remote-device-reconnect"
            >
              {t("remoteDevices.actions.reconnect")}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              leftIcon={Power}
              onPress={disconnect}
              disabled={!device.online}
              testID="remote-device-disconnect"
            >
              {t("remoteDevices.actions.disconnect")}
            </Button>
          )}
          <Button
            size="sm"
            variant="destructive"
            leftIcon={Trash2}
            onPress={pressRemove}
            testID="remote-device-remove"
          >
            {t("remoteDevices.actions.remove")}
          </Button>
        </>
      ),
    [device.disconnectedByHost, device.online, disconnect, isChild, pressRemove, reconnect, t],
  );
  const tabRow = useMemo(
    () => (
      <Tabs
        tabs={tabItems}
        value={current}
        onChange={openDeviceTab}
        testIDPrefix="remote-device-tab"
      />
    ),
    [current, tabItems],
  );
  const desktopTabs = useMemo(
    () => (
      <View style={styles.desktopTabs}>
        <DeviceChips device={device} host={host} />
        {tabRow}
      </View>
    ),
    [device, host, tabRow],
  );

  // The device agent's chat belongs to the Screen tab (ADR-0074 §3).
  const chatPanel =
    current === "screen" ? (
      <DeviceChatPanel serverId={serverId} device={device} chat={chat} focused={focused} />
    ) : null;
  return (
    <View style={compact ? styles.root : styles.row}>
      <View style={styles.root} testID="remote-device-page">
        {compact ? (
          <View style={styles.phoneHeader}>
            <View style={styles.phoneTitleRow}>
              <Pressable
                onPress={goBack}
                style={styles.back}
                accessibilityRole="button"
                accessibilityLabel={backLabel}
                testID="remote-device-back"
              >
                <BackGlyph size={18} uniProps={fgTint} />
              </Pressable>
              <DeviceGlyph device={device} size={18} />
              <Text style={styles.phoneTitle} numberOfLines={1} testID="remote-device-name">
                {device.name}
              </Text>
            </View>
            <Text style={styles.osLine} numberOfLines={1}>
              {`${osLine(device)} · ${t("remoteDevices.agentLine", { version: device.agentVersion })}`}
            </Text>
            <DeviceChips device={device} host={host} />
            {actions ? <View style={styles.phoneActions}>{actions}</View> : null}
            {tabRow}
          </View>
        ) : (
          <PageHeader
            icon={deviceIcon(device)}
            title={device.name}
            description={`${osLine(device)} · ${t("remoteDevices.agentLine", { version: device.agentVersion })}`}
            back={back}
            actions={actions}
            tabs={desktopTabs}
            testID="remote-device-header"
          />
        )}
        <View style={[styles.body, gutter ?? styles.compactGutter]}>
          {visited.map((id) => (
            <View key={id} style={id === current ? styles.tab : styles.hidden}>
              <TabBody
                id={id}
                api={api}
                serverId={serverId}
                device={device}
                active={focused && current === id}
              />
            </View>
          ))}
        </View>
      </View>
      {chatPanel}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minHeight: 0, minWidth: 0 },
  row: { flex: 1, minHeight: 0, flexDirection: "row" },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  desktopTabs: { gap: theme.spacing[3] },
  phoneHeader: {
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[2],
    paddingBottom: theme.spacing[2],
  },
  phoneTitleRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  back: { width: 32, height: 32, alignItems: "center", justifyContent: "center", marginLeft: -6 },
  phoneTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  osLine: { fontSize: 13, color: theme.colors.foregroundMuted },
  childHint: { fontSize: 13, color: theme.colors.foregroundMuted },
  phoneActions: { flexDirection: "row", gap: theme.spacing[2] },
  body: { flex: 1, minHeight: 0, paddingTop: theme.spacing[3], paddingBottom: theme.spacing[4] },
  compactGutter: { paddingHorizontal: theme.spacing[4] },
  tab: { flex: 1, minHeight: 0 },
  hidden: { display: "none" },
}));
