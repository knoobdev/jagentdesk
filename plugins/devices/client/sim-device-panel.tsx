import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  type GestureResponderEvent,
  type GestureResponderHandlers,
  Image,
  type LayoutChangeEvent,
  Pressable,
  Text,
  View,
} from "react-native";
import {
  ArrowLeft,
  House,
  LayoutGrid,
  Lock,
  Pointer,
  Power,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  Volume1,
  Volume2,
  X,
} from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { DeviceInputAction } from "@jagentdesk/protocol/remote-devices/wire";
import type { SimButton, SimDevice } from "@jagentdesk/protocol/simulator/rpc-schemas";
import {
  AppleAccountSetupUnavailable,
  Button,
  LiveRateBadge,
  LiveTyping,
  SegmentedControl,
  Skeleton,
  VideoSurface,
  confirmDialog,
  isNative,
  isWeb,
  useAppleAccountSetupAvailable,
  useIsCompactFormFactor,
  useSessionStore,
  type KeyboardSinkHandle,
} from "../../../packages/app/src/plugins/builtin/host-api";
import type {
  SegmentedControlOption,
  Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { LogsTab, useDeviceLogs } from "./sim-drive-panel";
import { useDriveScreen, type DriveScreen } from "./sim-live-screen";
import { PhoneScreen, isDeviceLive, needsControlSwitch, needsTouchSetup } from "./sim-phone";
import { TypingQueue, simTyped, type SimTyped } from "./sim-typing";
import { READINESS_COPY, connectionLabel, deviceErrorCopy } from "./sim-device-errors";
import { opensTouchSetup } from "./sim-touch-setup";
import { TouchSetupDialog, type TouchAction } from "./sim-touch-setup-dialog";

// Detail rail / sheet for a physical device or adb emulator (spec 27): the control switch, the
// readiness steps, and a live screen driven by tap, long press and swipe. An iPhone shows its
// screen before touch is set up; the first touch opens the in-place Enable touch dialog (27.4).
// ADR-0080: the screen is the Remote devices viewer (H.264 or JPEG, up to 30 fps, corner badge)
// and typing goes straight in — click or tap the screen, then type; no separate text field.

const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedX = withUnistyles(X);

type Tab = "screen" | "logs";
const TABS: SegmentedControlOption<Tab>[] = [
  { value: "screen", label: "Screen", testID: "device-tab-screen" },
  { value: "logs", label: "Logs", testID: "device-tab-logs" },
];

const TAP_SLOP_PX = 8;
const LONG_PRESS_MS = 450;

interface ButtonSpec {
  button: SimButton;
  label: string;
  icon: typeof House;
}

const ANDROID_BUTTONS: ButtonSpec[] = [
  { button: "home", label: "Home", icon: House },
  { button: "back", label: "Back", icon: ArrowLeft },
  { button: "app-switch", label: "Recents", icon: LayoutGrid },
  { button: "volume-down", label: "Vol −", icon: Volume1 },
  { button: "volume-up", label: "Vol +", icon: Volume2 },
  { button: "power", label: "Power", icon: Power },
  { button: "rotate", label: "Rotate", icon: RotateCw },
];

const IOS_BUTTONS: ButtonSpec[] = [
  { button: "home", label: "Home", icon: House },
  { button: "lock", label: "Lock", icon: Lock },
  { button: "volume-down", label: "Vol −", icon: Volume1 },
  { button: "volume-up", label: "Vol +", icon: Volume2 },
];

type Pending = "enable" | "disable" | SimButton | null;

// Sends a touch; one the daemon answers wda_required with goes through Enable touch first.
type DriveTouch = (action: TouchAction) => Promise<string | null>;

function clampRatio(value: number): number {
  return Math.min(1, Math.max(0, value));
}

// Raw touches on the screen → ratio coordinates (spec 27.5): a short touch taps, a held one long
// presses, a moved one swipes over the time the finger took.
function useScreenGestures(
  client: DaemonClient | null,
  udid: string,
  drive: DriveTouch,
  onError: (message: string) => void,
  // A press ended on the screen: the typing field takes the focus inside the gesture, so a phone
  // browser opens its keyboard (ADR-0080).
  onPressed: () => void,
): { gestures: GestureResponderHandlers; onLayout: (e: LayoutChangeEvent) => void } {
  const layout = useRef({ w: 0, h: 0 });
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    layout.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
  }, []);
  const gestures = useMemo<GestureResponderHandlers>(
    () => ({
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderGrant: (e: GestureResponderEvent) => {
        start.current = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY, t: Date.now() };
      },
      onResponderRelease: (e: GestureResponderEvent) => {
        const from = start.current;
        start.current = null;
        onPressed();
        const { w, h } = layout.current;
        if (!client || !from || !w || !h) return;
        const to = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
        const elapsed = Date.now() - from.t;
        const moved = Math.hypot(to.x - from.x, to.y - from.y) > TAP_SLOP_PX;
        const a = { x: clampRatio(from.x / w), y: clampRatio(from.y / h) };
        const b = { x: clampRatio(to.x / w), y: clampRatio(to.y / h) };
        const report = (message: string | null) => {
          if (message) onError(message);
          return undefined;
        };
        if (!moved && elapsed < LONG_PRESS_MS) {
          void drive(() => client.simulatorTap({ udid, x: a.x, y: a.y, coords: "ratio" })).then(
            report,
          );
          return;
        }
        const durationMs = Math.min(2000, Math.max(80, elapsed));
        const end = moved ? b : a;
        void drive(() =>
          client.simulatorSwipe({
            udid,
            x1: a.x,
            y1: a.y,
            x2: end.x,
            y2: end.y,
            durationMs,
            coords: "ratio",
          }),
        ).then(report);
      },
      onResponderTerminate: () => {
        start.current = null;
      },
    }),
    [client, udid, drive, onError, onPressed],
  );
  return { gestures, onLayout };
}

function ControlOffCard({
  device,
  pending,
  onEnable,
}: {
  device: SimDevice;
  pending: Pending;
  onEnable: () => void;
}) {
  return (
    <View style={styles.card} testID="device-control-off">
      <Text style={styles.cardTitle}>Control is off</Text>
      <Text style={styles.cardText}>
        Nothing on {device.name} is captured or driven until you enable control: no screen, logs,
        taps or installs. Only its name, model, OS and connection are shown.
      </Text>
      <View style={styles.row}>
        <Button
          size="sm"
          leftIcon={ShieldCheck}
          onPress={onEnable}
          loading={pending === "enable"}
          disabled={pending !== null}
          testID="device-enable-control"
        >
          Enable control
        </Button>
      </View>
    </View>
  );
}

function ReadinessCard({
  serverId,
  device,
  onEnableTouch,
}: {
  serverId: string;
  device: SimDevice;
  onEnableTouch: () => void;
}) {
  const signingAvailable = useAppleAccountSetupAvailable(serverId);
  const readiness = device.readiness ?? "ready";
  if (readiness === "ready") return null;
  // ADR-0085: signing WebDriverAgent needs the Sideload built-in; the screen still shows.
  if (needsTouchSetup(device) && !signingAvailable) {
    return <AppleAccountSetupUnavailable serverId={serverId} />;
  }
  // Spec 27.4: touch not set up is not a blocker; the screen already shows.
  if (needsTouchSetup(device)) {
    return (
      <View style={styles.card} testID={`device-readiness-${readiness}`}>
        <Text style={styles.cardTitle}>
          {readiness === "wda_expired" ? "Touch expired" : "Touch is not on yet"}
        </Text>
        <Text style={styles.cardText}>{READINESS_COPY[readiness]}</Text>
        <View style={styles.row}>
          <Button size="sm" leftIcon={Pointer} onPress={onEnableTouch} testID="device-enable-touch">
            Enable touch
          </Button>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.card} testID={`device-readiness-${readiness}`}>
      <Text style={styles.cardTitle}>Device needs attention</Text>
      <Text style={styles.cardText}>{READINESS_COPY[readiness]}</Text>
    </View>
  );
}

function HardwareButtons({
  device,
  pending,
  onPress,
}: {
  device: SimDevice;
  pending: Pending;
  onPress: (button: SimButton) => void;
}) {
  const buttons = device.platform === "ios" ? IOS_BUTTONS : ANDROID_BUTTONS;
  return (
    <View style={styles.row}>
      {buttons.map((spec) => (
        <HardwareButton key={spec.button} spec={spec} pending={pending} onPress={onPress} />
      ))}
    </View>
  );
}

function HardwareButton({
  spec,
  pending,
  onPress,
}: {
  spec: ButtonSpec;
  pending: Pending;
  onPress: (button: SimButton) => void;
}) {
  const press = useCallback(() => onPress(spec.button), [onPress, spec.button]);
  return (
    <Button
      size="sm"
      variant="outline"
      leftIcon={spec.icon}
      onPress={press}
      loading={pending === spec.button}
      testID={`device-button-${spec.button}`}
    >
      {spec.label}
    </Button>
  );
}

// The frame rate is in the screen's corner badge; this line says what the screen takes.
function screenStatusText(mode: DriveScreen["mode"], touchNeeded: boolean): string {
  let status = "Waiting for the first frame";
  if (mode === "live") status = "Live";
  if (mode === "poll") status = "Screenshots (live stream unavailable)";
  const hint = touchNeeded
    ? "Tap the screen to turn on touch."
    : "Tap, hold or drag on the screen. Click it to type.";
  return `${status}. ${hint}`;
}

// The picture inside the device frame: the shared H.264 surface (mounted before the first
// keyframe) and, on the JPEG path, the latest frame.
function LiveScreenContent({ screen }: { screen: DriveScreen }) {
  return (
    <>
      {screen.video ? (
        <View style={screen.codec === "h264" ? styles.layer : styles.hiddenLayer}>
          <VideoSurface
            ref={screen.surface}
            fit="contain"
            onKeyframeNeeded={screen.onKeyframeNeeded}
            onRendered={screen.onRendered}
            onUnsupported={screen.onUnsupported}
            testID="device-live-video"
          />
        </View>
      ) : null}
      {screen.codec !== "h264" && screen.jpeg ? (
        <Image
          source={screen.jpeg}
          style={styles.layer}
          resizeMode="cover"
          fadeDuration={0}
          testID="device-live-jpeg"
        />
      ) : null}
    </>
  );
}

// Typing straight into the device (ADR-0080): text through simulator/input-text, named keys
// through simulator.input.press_key (daemons with features.simsSmoothScreen), in typed order; a
// touch that needs WebDriverAgent first opens Enable touch like a tap does.
function useLiveTyping(
  client: DaemonClient | null,
  serverId: string,
  udid: string,
  drive: DriveTouch,
  onError: (message: string) => void,
) {
  const pressesKeys = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.simsSmoothScreen === true,
  );
  const queue = useMemo(
    () =>
      new TypingQueue(async (typed: SimTyped) => {
        if (!client) return null;
        return drive(() =>
          typed.kind === "text"
            ? client.simulatorInputText({ udid, text: typed.text })
            : client.simulatorPressKey({ udid, key: typed.key }),
        );
      }, onError),
    [client, drive, onError, udid],
  );
  return useCallback(
    (action: DeviceInputAction) => {
      const typed = simTyped(action, pressesKeys);
      if (typed) void queue.push(typed);
    },
    [pressesKeys, queue],
  );
}

// Web: a press on the screen must not take the focus from the typing field (the field would
// blur and refocus on every tap).
function useHoldTypingFocus(
  stage: RefObject<View | null>,
  typing: RefObject<KeyboardSinkHandle | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!isWeb || !active) return undefined;
    const element = stage.current as unknown as HTMLElement | null;
    if (!element) return undefined;
    const keep = (event: MouseEvent) => {
      if (typing.current?.isFocused()) event.preventDefault();
    };
    element.addEventListener("mousedown", keep);
    return () => element.removeEventListener("mousedown", keep);
  }, [active, stage, typing]);
}

// Spec 27.4: a touch on an iPhone without WebDriverAgent opens the in-place Enable touch dialog
// and is performed once touch is on; the Enable touch button opens it with no touch.
function useTouchSetup(
  device: SimDevice,
  setError: (message: string | null) => void,
  onChanged: () => void,
) {
  const [setup, setSetup] = useState<{ action: TouchAction | null } | null>(null);
  const needed = needsTouchSetup(device);
  const drive = useCallback<DriveTouch>(
    async (action) => {
      if (needed) {
        setSetup({ action });
        return null;
      }
      try {
        const res = await action();
        if (opensTouchSetup(res.error)) {
          setSetup({ action });
          return null;
        }
        return res.error ? deviceErrorCopy(res.error) : null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    [needed],
  );
  const open = useCallback(() => setSetup({ action: null }), []);
  const close = useCallback(() => {
    setSetup(null);
    onChanged();
  }, [onChanged]);
  const finished = useCallback(
    (message: string | null) => {
      setSetup(null);
      setError(message);
      onChanged();
    },
    [onChanged, setError],
  );
  return { setup, needed, drive, open, close, finished };
}

// The Screen tab: the device frame with the live picture, its corner badge, the Preview label of
// a screenshot-backed iPhone, and typing straight into the device (ADR-0080).
function ScreenStage({
  client,
  serverId,
  device,
  typable,
  touchNeeded,
  drive,
  onError,
}: {
  client: DaemonClient | null;
  serverId: string;
  device: SimDevice;
  // Typing needs touch: an iPhone without WebDriverAgent asks for Enable touch on the first tap.
  typable: boolean;
  touchNeeded: boolean;
  drive: DriveTouch;
  onError: (message: string) => void;
}) {
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const screen = useDriveScreen(client, device);
  const compact = useIsCompactFormFactor();
  const typing = useRef<KeyboardSinkHandle>(null);
  const stageRef = useRef<View>(null);
  const canType = typable && client !== null;
  const focusTyping = useCallback(() => {
    if (canType) typing.current?.focus();
  }, [canType]);
  const { gestures, onLayout } = useScreenGestures(
    client,
    device.udid,
    drive,
    onError,
    focusTyping,
  );
  const onTyped = useLiveTyping(client, serverId, device.udid, drive, onError);
  useHoldTypingFocus(stageRef, typing, canType);
  const onStageLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setStage((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
  }, []);
  const liveContent = useMemo(() => <LiveScreenContent screen={screen} />, [screen]);
  return (
    <>
      <View ref={stageRef} style={styles.stage} onLayout={onStageLayout}>
        {stage.w > 0 ? (
          <PhoneScreen
            name={device.name}
            typeName={device.model || device.deviceType || device.name}
            booted
            source={screen.jpeg}
            shotAspect={screen.aspect}
            maxW={stage.w}
            maxH={stage.h}
            onLayout={onLayout}
            gestures={gestures}
            waitingLabel="Starting the screen…"
            liveContent={liveContent}
            liveReady={screen.ready}
          />
        ) : (
          <Skeleton width="60%" height="90%" radius={24} />
        )}
        {screen.mode === "live" ? (
          <LiveRateBadge badge={screen.badge} testID="device-live-rate" />
        ) : null}
        {screen.preview ? (
          <View style={styles.noticeRow}>
            <Text style={styles.notice} testID="device-screen-preview">
              Preview — touch to enable smooth view
            </Text>
          </View>
        ) : null}
        {canType ? (
          <LiveTyping
            ref={typing}
            device={device.name}
            onAction={onTyped}
            toggle={isNative || compact}
            testIDPrefix="device"
          />
        ) : null}
      </View>
      <Text style={styles.hint} testID="device-screen-status">
        {screenStatusText(screen.mode, touchNeeded)}
      </Text>
    </>
  );
}

export function SimDevicePanel({
  serverId,
  device,
  client,
  onClose,
  onChanged,
}: {
  serverId: string;
  device: SimDevice;
  client: DaemonClient | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<Tab>("screen");
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const live = isDeviceLive(device);
  const logs = useDeviceLogs(client, device.udid, live);
  const reportError = useCallback((message: string) => setError(message), []);
  const touch = useTouchSetup(device, setError, onChanged);
  const { drive } = touch;
  const switchable = needsControlSwitch(device);
  const enabled = !switchable || device.controlEnabled === true;

  const run = useCallback(
    async (key: Pending, action: () => Promise<{ error: string | null }>) => {
      setPending(key);
      setError(null);
      try {
        const res = await action();
        if (res.error) setError(deviceErrorCopy(res.error));
      } catch (err) {
        setError(err instanceof Error ? err.message : "The action failed");
      } finally {
        setPending(null);
        onChanged();
      }
    },
    [onChanged],
  );
  const runTouch = useCallback(
    async (key: Pending, action: TouchAction) => {
      setPending(key);
      setError(null);
      try {
        const message = await drive(action);
        if (message) setError(message);
      } finally {
        setPending(null);
      }
    },
    [drive],
  );

  const enable = useCallback(() => {
    if (!client) return;
    void confirmDialog({
      title: `Enable control of ${device.name}?`,
      message:
        "Every paired client and every agent you allow can then see this device's screen and control it: tap, type, read its logs and install apps. Turn control off at any time.",
      confirmLabel: "Enable control",
    }).then((ok) => {
      if (ok) void run("enable", () => client.simulatorPhysicalEnable({ udid: device.udid }));
      return undefined;
    });
  }, [client, device.name, device.udid, run]);
  const disable = useCallback(() => {
    if (!client) return;
    void run("disable", () => client.simulatorPhysicalDisable({ udid: device.udid }));
  }, [client, device.udid, run]);
  const press = useCallback(
    (button: SimButton) => {
      if (!client) return;
      void runTouch(button, () => client.simulatorButton({ udid: device.udid, button }));
    },
    [client, device.udid, runTouch],
  );

  const subtitle = [device.model || device.deviceType, device.runtime, connectionLabel(device)]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={styles.panel} testID="device-panel">
      <View style={styles.head}>
        <View style={styles.titleWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {device.name}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Pressable onPress={onClose} accessibilityLabel="Close" hitSlop={8} style={styles.iconBtn}>
          <ThemedX size={16} uniProps={muted} />
        </Pressable>
      </View>

      {enabled ? null : <ControlOffCard device={device} pending={pending} onEnable={enable} />}
      {switchable && enabled ? (
        <View style={styles.row}>
          <Button
            size="sm"
            variant="outline"
            leftIcon={ShieldOff}
            onPress={disable}
            loading={pending === "disable"}
            disabled={pending !== null}
            testID="device-disable-control"
          >
            Disable control
          </Button>
        </View>
      ) : null}
      {enabled ? (
        <ReadinessCard serverId={serverId} device={device} onEnableTouch={touch.open} />
      ) : null}
      {error ? (
        <Text style={styles.error} testID="device-error">
          {error}
        </Text>
      ) : null}

      {live ? (
        <>
          <SegmentedControl options={TABS} value={tab} onValueChange={setTab} size="sm" />
          {tab === "screen" ? (
            <>
              <HardwareButtons device={device} pending={pending} onPress={press} />
              <ScreenStage
                client={client}
                serverId={serverId}
                device={device}
                typable={enabled && !touch.needed}
                touchNeeded={touch.needed}
                drive={drive}
                onError={reportError}
              />
            </>
          ) : (
            <LogsTab logs={logs} active={live} idleText="Enable control to stream logs." />
          )}
        </>
      ) : null}
      {touch.setup && client ? (
        <TouchSetupDialog
          client={client}
          serverId={serverId}
          device={device}
          action={touch.setup.action}
          onClose={touch.close}
          onFinished={touch.finished}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  panel: { flex: 1, padding: theme.spacing[3], gap: theme.spacing[3] },
  head: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  titleWrap: { flex: 1 },
  title: { fontSize: theme.fontSize.base, fontWeight: "600", color: theme.colors.foreground },
  sub: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  iconBtn: {
    padding: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface2,
  },
  card: {
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  cardTitle: { fontSize: theme.fontSize.sm, fontWeight: "600", color: theme.colors.foreground },
  cardText: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  stage: { flex: 1, minHeight: 260, alignItems: "center", justifyContent: "center" },
  layer: { ...StyleSheet.absoluteFillObject },
  hiddenLayer: { ...StyleSheet.absoluteFillObject, opacity: 0 },
  // The Preview label sits where the typing notice does (they never show together: typing needs
  // touch), in the same muted style.
  noticeRow: {
    position: "absolute",
    left: 48,
    right: 48,
    bottom: theme.spacing[2],
    alignItems: "center",
    pointerEvents: "none",
  },
  notice: {
    textAlign: "center",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: 6,
    fontSize: 11,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface1,
  },
  hint: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  error: { color: theme.colors.destructive, fontSize: theme.fontSize.sm },
}));
