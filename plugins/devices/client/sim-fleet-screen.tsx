import {
  PageHeader,
  Button,
  useIsCompactFormFactor,
  useHostRuntimeClient,
  Skeleton,
  useSkeletonPulse,
  SidebarResizeHandle,
  useSimChatStore,
  Gesture,
  useIsGumloopTheme,
  useGumloopPageGutterStyle,
  SegmentedControl,
  useSessionStore,
  useSurfaceInView,
} from "../../../packages/app/src/plugins/builtin/host-api";
import type { Theme } from "../../../packages/app/src/plugins/builtin/host-api";
import { SimChatDock } from "./sim-chat-dock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { CircleAlert, Download, MessageSquare, Plus, Smartphone } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type {
  SimAction,
  SimAvailability,
  SimDevice,
} from "@jagentdesk/protocol/simulator/rpc-schemas";
import { SimAddSheet } from "./sim-add-sheet";
import { SimInstallSheet } from "./sim-install-sheet";
import { SimDrivePanel } from "./sim-drive-panel";
import { SimDevicePanel } from "./sim-device-panel";
import { connectionLabel } from "./sim-device-errors";
import {
  PhoneScreen,
  TILE_LIVE_FPS,
  TILE_MAX_DIM,
  TILE_POLL_MS,
  isDeviceLive,
  needsTouchSetup,
  isHubDevice,
  needsControlSwitch,
  useDeviceScreen,
} from "./sim-phone";
import { SideloadPane } from "./sideload/sideload-pane";

// Tiles share one size so rows stay aligned; the device (real aspect) is centered inside.
const FRAME_H = 190;
const CARD_W = 168;
const SKELETON_CARDS = ["a", "b", "c", "d"];
// Detail rail: draggable between these widths; the device grows with it.
const DRIVE_MIN_W = 320;
const DRIVE_MAX_W = 960;
const DRIVE_DEFAULT_W = 420;
const SLIDE_MS = 220;

const accent = (theme: Theme) => ({ color: theme.colors.accent });
const red600 = (theme: Theme) => ({ color: theme.colors.palette.red[600] });

const ThemedPlus = withUnistyles(Plus);
const ThemedAlert = withUnistyles(CircleAlert);

function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`;
}

interface Pending {
  udid: string;
  action: SimAction;
}

function DeviceTile({
  device,
  selected,
  booting,
  client,
  onSelect,
  onBoot,
}: {
  device: SimDevice;
  selected: boolean;
  booting: boolean;
  client: DaemonClient | null;
  onSelect: (udid: string) => void;
  onBoot: (udid: string) => void;
}) {
  const screen = useDeviceScreen(client, device, {
    maxFps: TILE_LIVE_FPS,
    pollMs: TILE_POLL_MS,
    maxDim: TILE_MAX_DIM,
  });
  const shot = screen.shot;
  const gated = isHubDevice(device);
  const select = useCallback(() => onSelect(device.udid), [device.udid, onSelect]);
  const boot = useCallback(() => onBoot(device.udid), [device.udid, onBoot]);
  const isGumloop = useIsGumloopTheme();

  return (
    <Pressable
      onPress={select}
      style={[styles.card, selected ? selectedCardStyle(isGumloop) : null]}
      accessibilityRole="button"
      accessibilityLabel={`${gated ? "Device" : "Simulator"} ${device.name}`}
      testID={`sim-tile-${device.udid}`}
    >
      <View style={styles.cardHead}>
        <View style={[styles.dot, device.isBooted ? styles.dotOn : styles.dotOff]} />
        <Text style={styles.cardName} numberOfLines={1}>
          {device.name}
        </Text>
      </View>
      <View style={styles.cardBody}>
        <PhoneScreen
          name={device.name}
          typeName={device.deviceType || device.name}
          booted={gated ? isDeviceLive(device) : device.isBooted}
          booting={booting}
          source={shot?.source ?? null}
          shotAspect={shot?.aspect ?? null}
          maxW={CARD_W - 28}
          maxH={FRAME_H}
          onBoot={gated ? undefined : boot}
        />
      </View>
      <Text style={styles.cardMeta} numberOfLines={1}>
        {device.runtime}
      </Text>
      {gated ? <DeviceBadges device={device} /> : null}
    </Pressable>
  );
}

// Physical devices and adb emulators: connection, plus the control switch for physical ones.
function DeviceBadges({ device }: { device: SimDevice }) {
  const connection = connectionLabel(device);
  let status = "Control off";
  if (device.controlEnabled) {
    status = device.readiness === "ready" ? "Control on" : "Needs attention";
    if (needsTouchSetup(device) && isDeviceLive(device)) status = "View only";
  }
  return (
    <View style={styles.badges}>
      {connection ? <Text style={styles.badge}>{connection}</Text> : null}
      {needsControlSwitch(device) ? (
        <Text
          style={device.controlEnabled ? styles.badge : styles.badgeOff}
          testID={`device-badge-${device.udid}`}
        >
          {status}
        </Text>
      ) : null}
    </View>
  );
}

// Gumloop marks the selected tile with its lavender/violet selection instead of the accent border.
function selectedCardStyle(isGumloop: boolean) {
  return isGumloop ? styles.cardSelectedGumloop : styles.cardSelected;
}

// First tile of the grid: always in view, same footprint as a device card.
function AddTile({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.addCard}
      accessibilityRole="button"
      accessibilityLabel="New simulator"
      testID="sim-add-open"
    >
      <View style={styles.addIcon}>
        <ThemedPlus size={20} uniProps={accent} />
      </View>
      <Text style={styles.addTitle}>New simulator</Text>
      <Text style={styles.addSub}>iPhone or iPad, any installed iOS</Text>
    </Pressable>
  );
}

function SkeletonGrid() {
  const pulse = useSkeletonPulse();
  return (
    <>
      {SKELETON_CARDS.map((key) => (
        <View key={key} style={styles.card} testID="sim-skeleton-card">
          <Skeleton width="70%" height={12} pulse={pulse} />
          <View style={styles.cardBody}>
            <Skeleton width={88} height={FRAME_H} radius={16} pulse={pulse} />
          </View>
          <Skeleton width="40%" height={10} pulse={pulse} />
        </View>
      ))}
    </>
  );
}

// Keeps the last device mounted while the panel animates closed, so it slides out with content.
function useLingering<T>(value: T | null, ms: number): T | null {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (value) {
      setShown(value);
      return;
    }
    const timer = setTimeout(() => setShown(null), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value ?? shown;
}

function useSimFleet(client: DaemonClient | null) {
  const [availability, setAvailability] = useState<SimAvailability>({
    simctl: true,
    idb: false,
    maestro: false,
    xcode: false,
  });
  const [devices, setDevices] = useState<SimDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Spec 47.1: the fleet sweep (simctl, go-ios, adb every few seconds on the daemon) runs only
  // while this screen is on view in a visible window; showing it again resubscribes and the
  // daemon pushes the current fleet at once.
  const inView = useSurfaceInView();
  const hasSnapshotRef = useRef(false);

  // Stay in the loading state until the first fleet snapshot (or a real failure) arrives — a
  // host client that is still connecting is not "loaded with zero devices".
  useEffect(() => {
    if (!hasSnapshotRef.current) setLoading(true);
    if (!client || !inView) return;
    const subscriptionId = randomId("sim");
    const off = client.onSimulatorSnapshot(subscriptionId, (snap) => {
      hasSnapshotRef.current = true;
      setAvailability(snap.availability);
      setDevices(snap.devices);
      setError(null);
      setLoading(false);
    });
    void client.simulatorSubscribe({ subscriptionId }).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : "Failed to reach the simulator host");
      setLoading(false);
    });
    return () => {
      off();
      client.simulatorUnsubscribe({ subscriptionId });
    };
  }, [client, inView]);

  // The fleet push only sweeps every few seconds; after our own change, refresh right away so the
  // UI never lingers on the old state.
  const refresh = useCallback(async () => {
    if (!client) return;
    try {
      const res = await client.simulatorList();
      if (!res.error) setDevices(res.devices);
    } catch {
      /* the next fleet push catches up */
    }
  }, [client]);

  return { availability, devices, loading, error, setError, refresh };
}

// Desktop detail rail: animated open/close + drag-to-resize; the device grows with the rail.
function useDriveRail(open: boolean) {
  const [driveWidth, setDriveWidth] = useState(DRIVE_DEFAULT_W);
  const driveW = useSharedValue(open ? DRIVE_DEFAULT_W : 0);
  const wasOpen = useRef(open);
  useEffect(() => {
    const toggled = wasOpen.current !== open;
    wasOpen.current = open;
    const to = open ? driveWidth : 0;
    driveW.value = toggled ? withTiming(to, { duration: SLIDE_MS }) : to;
  }, [open, driveWidth, driveW]);
  const driveAnim = useAnimatedStyle(() => ({ width: driveW.value }));
  const dragStart = useRef(driveWidth);
  const resizeGesture = useMemo(
    () =>
      Gesture.Pan()
        .onStart(() => {
          dragStart.current = driveWidth;
        })
        .onUpdate((event) => {
          const next = Math.max(
            DRIVE_MIN_W,
            Math.min(DRIVE_MAX_W, dragStart.current - event.translationX),
          );
          driveW.value = next;
          runOnJS(setDriveWidth)(next);
        }),
    [driveWidth, driveW],
  );
  const driveInner = useMemo(() => [styles.driveInner, { width: driveWidth }], [driveWidth]);
  return { driveAnim, resizeGesture, driveInner };
}

// Phone detail: slides in from the right over the fleet; hardware back closes it.
function useDriveSheet(open: boolean, screenWidth: number, close: () => void) {
  const slideX = useSharedValue(open ? 0 : screenWidth);
  useEffect(() => {
    slideX.value = withTiming(open ? 0 : screenWidth, { duration: SLIDE_MS });
  }, [open, screenWidth, slideX]);
  const slideAnim = useAnimatedStyle(() => ({ transform: [{ translateX: slideX.value }] }));
  useEffect(() => {
    // Only Android has a hardware Back press; react-native-web's BackHandler logs an error as soon
    // as anything subscribes.
    if (!open || Platform.OS !== "android") return;
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => handler.remove();
  }, [open, close]);
  return slideAnim;
}

function FleetHeader({
  loading,
  devices,
  showAgentToggle,
  onInstall,
}: {
  loading: boolean;
  devices: readonly SimDevice[];
  showAgentToggle: boolean;
  onInstall: () => void;
}) {
  const chatOpen = useSimChatStore((s) => s.open);
  const showChat = useSimChatStore((s) => s.showChat);
  const hideChat = useSimChatStore((s) => s.hideChat);
  const toggleChat = useCallback(
    () => (chatOpen ? hideChat() : showChat()),
    [chatOpen, hideChat, showChat],
  );
  const booted = devices.filter((d) => d.isBooted).length;
  const accessory = useMemo(
    () =>
      loading ? (
        <Skeleton width={120} height={12} />
      ) : (
        <Text style={styles.headerCount}>
          {devices.length} devices · {booted} running
        </Text>
      ),
    [booted, devices.length, loading],
  );
  const actions = useMemo(
    () => (
      <>
        <Button
          size="sm"
          variant="outline"
          leftIcon={Download}
          onPress={onInstall}
          accessibilityLabel="Install app on simulators"
          testID="sim-install-open"
        >
          Install
        </Button>
        {showAgentToggle ? (
          <Button
            size="sm"
            variant={chatOpen ? "secondary" : "outline"}
            leftIcon={MessageSquare}
            onPress={toggleChat}
            accessibilityLabel={chatOpen ? "Hide agent" : "Show agent"}
            testID="sim-chat-toggle"
          >
            Agent
          </Button>
        ) : null}
      </>
    ),
    [chatOpen, onInstall, showAgentToggle, toggleChat],
  );
  return (
    <PageHeader
      icon={Smartphone}
      title="SimFleet"
      description="Simulators and connected phones on this host: drive them and hand them to your agents."
      accessory={accessory}
      actions={actions}
    />
  );
}

function FleetBanners({ error, unavailable }: { error: string | null; unavailable: boolean }) {
  const gutter = useGumloopPageGutterStyle();
  return (
    <>
      {error ? (
        <View style={[styles.errorBar, gutter]}>
          <ThemedAlert size={14} uniProps={red600} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      {unavailable ? (
        <View style={[styles.notice, gutter]}>
          <Text style={styles.noticeText}>
            No simulators or device tools on this host. iOS simulators need macOS with Xcode;
            Android phones need adb (Android SDK Platform-Tools); iPhones and iPads need go-ios.
          </Text>
        </View>
      ) : null}
    </>
  );
}

function isBooting(device: SimDevice, pending: Pending | null): boolean {
  if (device.state === "Booting") return true;
  return pending?.udid === device.udid && pending.action === "boot" && !device.isBooted;
}

function FleetGrid({
  loading,
  available,
  hasDeviceTools,
  devices,
  selectedUdid,
  pending,
  client,
  onSelect,
  onBoot,
  onAdd,
}: {
  loading: boolean;
  available: boolean;
  hasDeviceTools: boolean;
  devices: readonly SimDevice[];
  selectedUdid: string | null;
  pending: Pending | null;
  client: DaemonClient | null;
  onSelect: (udid: string) => void;
  onBoot: (udid: string) => void;
  onAdd: () => void;
}) {
  const gutter = useGumloopPageGutterStyle();
  const gridStyle = useMemo(() => [styles.grid, gutter], [gutter]);
  if (loading) {
    return (
      <ScrollView style={styles.gridScroll} contentContainerStyle={gridStyle}>
        <SkeletonGrid />
      </ScrollView>
    );
  }
  return (
    <ScrollView style={styles.gridScroll} contentContainerStyle={gridStyle}>
      {available ? <AddTile onPress={onAdd} /> : null}
      {(available || hasDeviceTools) && devices.length === 0 ? (
        <Text style={styles.empty}>
          No simulators or devices yet. Create a simulator, or plug a phone in with its cable and
          unlock it: on an iPhone or iPad tap Trust, on Android allow USB debugging.
        </Text>
      ) : null}
      {devices.map((device) => (
        <DeviceTile
          key={device.udid}
          device={device}
          selected={device.udid === selectedUdid}
          booting={isBooting(device, pending)}
          client={client}
          onSelect={onSelect}
          onBoot={onBoot}
        />
      ))}
    </ScrollView>
  );
}

type FleetTab = "simulators" | "sideload";
const FLEET_TABS = [
  { value: "simulators" as const, label: "Simulators", testID: "sims-tab-simulators" },
  { value: "sideload" as const, label: "Sideload", testID: "sims-tab-sideload" },
];
// Simulators get the boot/erase panel; phones, tablets and adb emulators the control-gated one.
function DeviceDetail({
  serverId,
  device,
  availability,
  pending,
  client,
  onClose,
  onAction,
  onButton,
  onChanged,
}: {
  serverId: string;
  device: SimDevice;
  availability: SimAvailability;
  pending: Pending | null;
  client: DaemonClient | null;
  onClose: () => void;
  onAction: (udid: string, action: SimAction) => void;
  onButton: (button: "home" | "lock") => void;
  onChanged: () => void;
}) {
  if (isHubDevice(device)) {
    return (
      <SimDevicePanel
        serverId={serverId}
        device={device}
        client={client}
        onClose={onClose}
        onChanged={onChanged}
      />
    );
  }
  return (
    <SimDrivePanel
      device={device}
      hidAvailable={availability.idb || availability.maestro}
      idbAvailable={availability.idb}
      pendingAction={pending?.udid === device.udid ? pending.action : null}
      client={client}
      onClose={onClose}
      onAction={onAction}
      onButton={onButton}
    />
  );
}

export function SimFleetScreen({ serverId }: { serverId: string }) {
  const client = useHostRuntimeClient(serverId);
  const supportsSideload = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.sideload === true,
  );
  const [tab, setTab] = useState<FleetTab>("simulators");
  if (supportsSideload && tab === "sideload") {
    return (
      <View style={styles.screen}>
        <PageHeader
          icon={Smartphone}
          title="Sideload"
          description="Sign apps with your Apple ID and install them on real iPhones, iPads and Android devices."
        />
        <FleetTabs value={tab} onChange={setTab} />
        <SideloadPane client={client} serverId={serverId} />
      </View>
    );
  }
  return (
    <SimulatorFleet
      serverId={serverId}
      client={client}
      showTabs={supportsSideload}
      tab={tab}
      onTab={setTab}
    />
  );
}

function FleetTabs({ value, onChange }: { value: FleetTab; onChange: (tab: FleetTab) => void }) {
  const gutter = useGumloopPageGutterStyle();
  return (
    <View style={[styles.tabs, gutter]}>
      <SegmentedControl options={FLEET_TABS} value={value} onValueChange={onChange} size="sm" />
    </View>
  );
}

function SimulatorFleet({
  serverId,
  client,
  showTabs,
  tab,
  onTab,
}: {
  serverId: string;
  client: DaemonClient | null;
  showTabs: boolean;
  tab: FleetTab;
  onTab: (tab: FleetTab) => void;
}) {
  const isCompact = useIsCompactFormFactor();
  const { width: screenWidth } = useWindowDimensions();

  const { availability, devices, loading, error, setError, refresh } = useSimFleet(client);
  const [selectedUdid, setSelectedUdid] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [adding, setAdding] = useState(false);
  const [installing, setInstalling] = useState(false);
  const openInstall = useCallback(() => setInstalling(true), []);
  const closeInstall = useCallback(() => setInstalling(false), []);

  const resetForServer = useSimChatStore((s) => s.resetForServer);
  const applyDefaultOpen = useSimChatStore((s) => s.applyDefaultOpen);
  useEffect(() => {
    if (serverId) resetForServer(serverId);
  }, [serverId, resetForServer]);
  // The agent dock starts open beside the fleet on desktop; on phones it would cover the fleet,
  // so it starts closed behind its floating button. After that the user's choice sticks.
  useEffect(() => applyDefaultOpen(!isCompact), [applyDefaultOpen, isCompact]);

  const selected = useMemo(
    () => devices.find((d) => d.udid === selectedUdid) ?? null,
    [devices, selectedUdid],
  );
  const shownDevice = useLingering(selected, SLIDE_MS);
  const existingNames = useMemo(() => devices.map((d) => d.name), [devices]);
  const simulators = useMemo(() => devices.filter((d) => !isHubDevice(d)), [devices]);
  const hasDeviceTools = Boolean(availability.physical?.adb || availability.physical?.goIos);
  const onDeviceChanged = useCallback(() => void refresh(), [refresh]);

  const runAction = useCallback(
    async (udid: string, action: SimAction) => {
      if (!client) return;
      setPending({ udid, action });
      setError(null);
      try {
        const res = await client.simulatorAction({ udid, action });
        if (res.error) setError(res.error);
        if (action === "delete" && selectedUdid === udid) setSelectedUdid(null);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Action failed");
      } finally {
        await refresh();
        setPending(null);
      }
    },
    [client, selectedUdid, refresh, setError],
  );
  const onBoot = useCallback((udid: string) => void runAction(udid, "boot"), [runAction]);
  const onSelect = useCallback((udid: string) => setSelectedUdid(udid), []);
  const onClose = useCallback(() => setSelectedUdid(null), []);
  const openAdd = useCallback(() => setAdding(true), []);
  const closeAdd = useCallback(() => setAdding(false), []);
  const onCreated = useCallback(
    (udids: string[]) => {
      void refresh();
      if (udids[0]) setSelectedUdid(udids[0]);
    },
    [refresh],
  );

  const pressButton = useCallback(
    async (button: "home" | "lock") => {
      if (!client || !selected) return;
      try {
        await client.simulatorButton({ udid: selected.udid, button });
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Button failed");
      }
    },
    [client, selected, setError],
  );

  const { driveAnim, resizeGesture, driveInner } = useDriveRail(Boolean(selected));
  const slideAnim = useDriveSheet(Boolean(selected) && isCompact, screenWidth, onClose);

  const drivePanel = shownDevice ? (
    <DeviceDetail
      serverId={serverId}
      device={shownDevice}
      availability={availability}
      pending={pending}
      client={client}
      onClose={onClose}
      onAction={runAction}
      onButton={pressButton}
      onChanged={onDeviceChanged}
    />
  ) : null;

  return (
    <View style={styles.screen}>
      <FleetHeader
        loading={loading}
        devices={devices}
        showAgentToggle={!isCompact}
        onInstall={openInstall}
      />
      {showTabs ? <FleetTabs value={tab} onChange={onTab} /> : null}
      <FleetBanners
        error={error}
        unavailable={!loading && !availability.simctl && !hasDeviceTools}
      />

      <View style={styles.body}>
        <FleetGrid
          loading={loading}
          available={availability.simctl}
          hasDeviceTools={hasDeviceTools}
          devices={devices}
          selectedUdid={selectedUdid}
          pending={pending}
          client={client}
          onSelect={onSelect}
          onBoot={onBoot}
          onAdd={openAdd}
        />

        {!isCompact ? (
          <Animated.View
            style={[styles.driveRail, shownDevice ? null : styles.driveRailClosed, driveAnim]}
          >
            {shownDevice ? (
              <SidebarResizeHandle edge="left" gesture={resizeGesture} testID="sim-drive-resize" />
            ) : null}
            <View style={driveInner}>{drivePanel}</View>
          </Animated.View>
        ) : null}

        {serverId ? (
          <SimChatDock serverId={serverId} devices={devices} selected={selected} />
        ) : null}

        {isCompact && shownDevice ? (
          <Animated.View style={[styles.driveSheet, slideAnim]}>{drivePanel}</Animated.View>
        ) : null}
      </View>

      <SimInstallSheet
        visible={installing}
        client={client}
        devices={simulators}
        onClose={closeInstall}
      />
      <SimAddSheet
        visible={adding}
        client={client}
        existingNames={existingNames}
        onClose={closeAdd}
        onCreated={onCreated}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: { flex: 1, backgroundColor: theme.colors.surface0 },
  tabs: {
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[2],
    alignItems: "flex-start",
  },
  headerCount: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.palette.red[100],
  },
  errorText: { color: theme.colors.palette.red[800], fontSize: theme.fontSize.sm, flexShrink: 1 },
  notice: { padding: theme.spacing[4] },
  noticeText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  body: { flex: 1, flexDirection: "row", minHeight: 0 },
  gridScroll: { flex: 1 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[4],
    padding: theme.spacing[4],
    alignItems: "flex-start",
  },
  empty: {
    alignSelf: "center",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  // chrome card tokens: classic themes carry surface1 / lg / border, Gumloop white / 10 / #ececec.
  card: {
    width: CARD_W,
    backgroundColor: theme.chrome.cardBackground,
    borderRadius: theme.chrome.cardRadius,
    borderWidth: 1,
    borderColor: theme.chrome.cardBorder,
    padding: theme.spacing[2],
    gap: theme.spacing[2],
  },
  cardSelected: { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface2 },
  cardSelectedGumloop: {
    borderColor: theme.chrome.chipActiveForeground,
    backgroundColor: theme.chrome.chipActiveBackground,
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[1],
  },
  cardName: { flex: 1, fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  cardBody: { height: FRAME_H, alignItems: "center", justifyContent: "center" },
  cardMeta: {
    paddingHorizontal: theme.spacing[1],
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
  },
  addCard: {
    width: CARD_W,
    height: FRAME_H + 64,
    borderRadius: theme.chrome.cardRadius,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.chrome.cardBorder,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[3],
  },
  addIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface2,
  },
  addTitle: { fontSize: theme.fontSize.sm, fontWeight: "600", color: theme.colors.foreground },
  addSub: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[1] },
  badge: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[1],
  },
  badgeOff: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.statusWarning,
    borderWidth: 1,
    borderColor: theme.colors.statusWarning,
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[1],
  },
  dotOn: { backgroundColor: theme.colors.palette.green[500] },
  dotOff: { backgroundColor: theme.colors.foregroundExtraMuted },
  driveRail: {
    height: "100%",
    overflow: "hidden",
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  driveRailClosed: { borderLeftWidth: 0 },
  driveInner: { flex: 1, height: "100%" },
  driveSheet: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colors.surface1,
    zIndex: 30,
  },
}));
