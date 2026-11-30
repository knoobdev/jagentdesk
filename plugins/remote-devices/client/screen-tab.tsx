import { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Hand, Keyboard, MessageSquare, Pause, Play, Undo2 } from "lucide-react-native";
import {
  Alert,
  Button,
  isNative,
  useHostFeature,
  useIsCompactFormFactor,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { DeviceChatPanel, useDeviceChat } from "./device-chat";
import { frameUri, SCREEN_FPS, useLiveFrames, useLiveRate } from "./live";
import { KeyboardSink, type KeyboardSinkHandle } from "./keyboard-sink";
import { useLiveStageWebInput } from "./live-input";
import {
  deviceStatusKind,
  gestureToAction,
  isTouchDevice,
  stageToDevice,
  wheelToNotches,
  type Size,
} from "./model";
import type { DeviceInputAction, RemoteDeviceLiveFrame, RemoteDeviceView } from "./types";

// Screen tab (spec 45.2): the live view (only while open) with mouse/touch/keyboard mapped to
// device pixels, "Take control" / "Give back to agent" (the person's input next to the agent's,
// ADR-0074 §1), "Pause agent" / "Resume agent" and the OS buttons (Ctrl+Alt+Del on Windows,
// Home/Back/Recents/Lock on phones). Typing goes straight into the view (ADR-0074 §3): a click or
// tap focuses it, then every key, IME text and paste reaches the device until focus leaves it
// (keyboard-sink). The live view takes the full height; the device agent's chat with its composer
// sits next to it (device-chat.tsx), "Chat" reopens it once closed.

const ThemedSpinner = withUnistyles(ActivityIndicator);
const ThemedKeyboard = withUnistyles(Keyboard);
const spinnerTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const keyboardTint = (theme: Theme) => ({ color: theme.colors.foreground });

type ButtonName = "home" | "back" | "recents" | "lock";

interface OsKey {
  id: string;
  labelKey: string;
  run: { kind: "key"; keys: string[] } | { kind: "button"; button: ButtonName };
}

function osKeys(device: RemoteDeviceView): OsKey[] {
  const keys: OsKey[] = [];
  if (device.platform === "windows")
    keys.push({
      id: "cad",
      labelKey: "ctrlAltDel",
      run: { kind: "key", keys: ["ctrl+alt+delete"] },
    });
  if (device.capabilities.includes("buttons")) {
    keys.push({ id: "home", labelKey: "home", run: { kind: "button", button: "home" } });
    if (device.platform === "android") {
      keys.push({ id: "back", labelKey: "back", run: { kind: "button", button: "back" } });
      keys.push({ id: "recents", labelKey: "recents", run: { kind: "button", button: "recents" } });
    }
    keys.push({ id: "lock", labelKey: "lock", run: { kind: "button", button: "lock" } });
  }
  return keys;
}

function KeyButton({ entry, onRun }: { entry: OsKey; onRun: (entry: OsKey) => void }) {
  const { t } = useTranslation();
  const press = useCallback(() => onRun(entry), [entry, onRun]);
  return (
    <Button size="sm" variant="outline" onPress={press} testID={`remote-device-key-${entry.id}`}>
      {t(`remoteDevices.screen.keys.${entry.labelKey}`)}
    </Button>
  );
}

/** The frame plus the gesture layer. Exported for the grid tile (non-interactive). */
export function LiveStage({
  frame,
  interactive,
  touch,
  onAction,
  showRate,
  typeInto,
  testID,
}: {
  frame: RemoteDeviceLiveFrame | null;
  /** The frame rate and latency in the corner (device page, ADR-0074 §2). */
  showRate?: boolean;
  interactive: boolean;
  touch: boolean;
  onAction: (action: DeviceInputAction) => void;
  /** Device name: a click or tap focuses the view and typing goes to the device (ADR-0074 §3). */
  typeInto?: string;
  testID?: string;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const stageRef = useRef<View>(null);
  const sink = useRef<KeyboardSinkHandle>(null);
  const [typing, setTyping] = useState(false);
  const canType = typeInto !== undefined && interactive;
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const press = useRef<{ x: number; y: number; t: number } | null>(null);
  const source = useMemo<Size | null>(
    () => (frame ? { width: frame.sourceWidth, height: frame.sourceHeight } : null),
    [frame],
  );
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStage({ width, height });
  }, []);

  const web = useLiveStageWebInput(stageRef, {
    enabled: interactive && source !== null,
    holdFocus: canType,
    onWheel: (point, deltaX, deltaY) => {
      if (!source) return;
      const at = stageToDevice(point, stage, source);
      const notches = wheelToNotches(deltaX, deltaY);
      if (at && (notches.dx || notches.dy)) onAction({ kind: "scroll", ...at, ...notches });
    },
  });

  const responder = useMemo(
    () => ({
      onStartShouldSetResponder: () => interactive && source !== null,
      onMoveShouldSetResponder: () => interactive && source !== null,
      onResponderGrant: (event: GestureResponderEvent) => {
        press.current = {
          x: event.nativeEvent.locationX,
          y: event.nativeEvent.locationY,
          t: Date.now(),
        };
      },
      onResponderRelease: (event: GestureResponderEvent) => {
        const start = press.current;
        press.current = null;
        // Synchronous with the gesture, so a phone browser opens its keyboard.
        if (canType) sink.current?.focus();
        if (!start || !source) return;
        const action = gestureToAction({
          from: start,
          to: { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY },
          durationMs: Date.now() - start.t,
          stage,
          source,
          touch,
          button: web.button.current ?? "left",
        });
        if (action) onAction(action);
      },
      onResponderTerminate: () => {
        press.current = null;
      },
    }),
    [canType, interactive, onAction, source, stage, touch, web.button],
  );
  const toggleKeyboard = useCallback(() => {
    if (sink.current?.isFocused()) sink.current.blur();
    else sink.current?.focus();
  }, []);

  const uri = frame ? frameUri(frame) : null;
  const imageSource = useMemo(() => (uri ? { uri } : null), [uri]);
  return (
    <View
      ref={stageRef}
      style={typing && canType ? [styles.stage, styles.stageTyping] : styles.stage}
      onLayout={onLayout}
      testID={testID}
      {...responder}
    >
      {imageSource ? (
        // The gesture layer is the stage; the image must not take the press (web drag ghost).
        <View style={styles.frameLayer}>
          <Image source={imageSource} style={styles.frame} resizeMode="contain" fadeDuration={0} />
        </View>
      ) : (
        <ThemedSpinner uniProps={spinnerTint} />
      )}
      {showRate && frame ? <LiveRateBadge frame={frame} /> : null}
      {canType ? (
        <KeyboardSink
          ref={sink}
          onAction={onAction}
          onFocusChange={setTyping}
          accessibilityLabel={t("remoteDevices.screen.typingTo", { device: typeInto })}
          testID="remote-device-keyboard-sink"
        />
      ) : null}
      {canType && typing ? (
        <View style={styles.typingNoticeRow}>
          <Text style={styles.typingNotice} numberOfLines={2} testID="remote-device-typing">
            {t("remoteDevices.screen.typingTo", { device: typeInto })}
          </Text>
        </View>
      ) : null}
      {canType && (isNative || compact) ? (
        <Pressable
          style={typing ? [styles.keyboardToggle, styles.keyboardToggleOn] : styles.keyboardToggle}
          onPress={toggleKeyboard}
          accessibilityRole="button"
          accessibilityLabel={t("remoteDevices.screen.keyboardToggle")}
          hitSlop={8}
          testID="remote-device-keyboard-toggle"
        >
          <ThemedKeyboard size={16} uniProps={keyboardTint} />
        </Pressable>
      ) : null}
    </View>
  );
}

function LiveRateBadge({ frame }: { frame: RemoteDeviceLiveFrame }) {
  const { t } = useTranslation();
  const rate = useLiveRate(frame);
  return (
    <Text style={styles.rateBadge} testID="remote-device-live-rate">
      {rate.rttMs === null
        ? t("remoteDevices.screen.fps", { fps: rate.fps })
        : t("remoteDevices.screen.liveRate", { fps: rate.fps, ms: rate.rttMs })}
    </Text>
  );
}

export function ScreenTab({
  api,
  serverId,
  device,
  active,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
  active: boolean;
}) {
  const { t } = useTranslation();
  if (!device.online) {
    return (
      <View style={styles.notice}>
        <Alert variant="warning" title={t("remoteDevices.screen.deviceOffline")} />
      </View>
    );
  }
  if (!device.capabilities.includes("live") && !device.capabilities.includes("screen")) {
    return <Text style={styles.muted}>{t("remoteDevices.screen.noLive")}</Text>;
  }
  return <LiveScreen api={api} serverId={serverId} device={device} active={active} />;
}

function ScreenToolbar({
  controlledByMe,
  agentPaused,
  showPause,
  keys,
  frame,
  showChat,
  onControl,
  onPause,
  onKey,
  onOpenChat,
}: {
  controlledByMe: boolean;
  agentPaused: boolean;
  showPause: boolean;
  keys: OsKey[];
  frame: RemoteDeviceLiveFrame | null;
  showChat: boolean;
  onControl: () => void;
  onPause: () => void;
  onKey: (entry: OsKey) => void;
  onOpenChat: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.toolbar}>
      <Button
        size="sm"
        variant={controlledByMe ? "outline" : "default"}
        leftIcon={controlledByMe ? Undo2 : Hand}
        onPress={onControl}
        testID="remote-device-control"
      >
        {controlledByMe
          ? t("remoteDevices.screen.giveBack")
          : t("remoteDevices.screen.takeControl")}
      </Button>
      {showPause ? (
        <Button
          size="sm"
          variant={agentPaused ? "default" : "outline"}
          leftIcon={agentPaused ? Play : Pause}
          onPress={onPause}
          testID="remote-device-pause-agent"
        >
          {agentPaused
            ? t("remoteDevices.screen.resumeAgent")
            : t("remoteDevices.screen.pauseAgent")}
        </Button>
      ) : null}
      {keys.map((entry) => (
        <KeyButton key={entry.id} entry={entry} onRun={onKey} />
      ))}
      {showChat ? (
        <Button
          size="sm"
          variant="outline"
          leftIcon={MessageSquare}
          onPress={onOpenChat}
          testID="remote-device-chat-open"
        >
          {t("remoteDevices.chat.open")}
        </Button>
      ) : null}
      {frame ? (
        <Text style={styles.meta} testID="remote-device-frame-size">
          {`${frame.sourceWidth} × ${frame.sourceHeight}`}
        </Text>
      ) : null}
    </View>
  );
}

// oxlint-disable-next-line complexity -- the screen's toolbar state in one place
function LiveScreen({
  api,
  serverId,
  device,
  active,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
  active: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const kind = deviceStatusKind(device);
  const live = useLiveFrames(api, device.key, SCREEN_FPS, active && device.online);
  const chat = useDeviceChat(serverId, device);
  const coControl = useHostFeature(serverId, "remoteDevicesCoControl");
  // COMPAT(remoteDevicesCoControl): an older host reports Take control as `inUseBy: user` only.
  const controlledByMe = device.userControl ?? kind === "controlled";
  const agentPaused = device.agentPaused === true;
  const agentHolds = kind === "in_use" || kind === "waiting";
  // Take control turns the person's input on next to the agent (ADR-0074 §1).
  const interactive = device.online && (controlledByMe || !agentHolds);
  const touch = isTouchDevice(device);
  const keys = useMemo(() => osKeys(device), [device]);

  const send = useCallback(
    (action: DeviceInputAction) => {
      if (!api) return;
      void api
        .call("remote_devices.input.request", { key: device.key, action })
        .catch((error: unknown) =>
          toast.error(t("remoteDevices.screen.inputFailed", { error: errorMessage(error) })),
        );
    },
    [api, device.key, t, toast],
  );
  const runKey = useCallback(
    (entry: OsKey) => {
      if (!api) return;
      if (entry.run.kind === "key") {
        send({ kind: "key", keys: entry.run.keys });
        return;
      }
      void api
        .call("remote_devices.button.request", { key: device.key, button: entry.run.button })
        .catch((error: unknown) =>
          toast.error(t("remoteDevices.screen.inputFailed", { error: errorMessage(error) })),
        );
    },
    [api, device.key, send, t, toast],
  );
  const control = useCallback(() => {
    if (!api) return;
    const type = controlledByMe
      ? "remote_devices.control.give_back.request"
      : "remote_devices.control.take.request";
    void api
      .call(type, { key: device.key })
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }, [api, controlledByMe, device.key, toast]);
  const pause = useCallback(() => {
    if (!api) return;
    const type = agentPaused
      ? "remote_devices.agent.resume.request"
      : "remote_devices.agent.pause.request";
    void api
      .call(type, { key: device.key })
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }, [agentPaused, api, device.key, toast]);
  const { setOpen: setChatOpen } = chat;
  const openChat = useCallback(() => setChatOpen(true), [setChatOpen]);
  const agentTitle = device.inUseBy?.kind === "agent" ? device.inUseBy.agentTitle : undefined;
  let holderNotice: string | null = null;
  if (agentPaused) holderNotice = t("remoteDevices.screen.agentPaused");
  else if (agentHolds && controlledByMe && agentTitle)
    holderNotice = t("remoteDevices.screen.sharedControl", { agent: agentTitle });
  else if (agentHolds && !controlledByMe)
    holderNotice = agentTitle
      ? t("remoteDevices.screen.agentInControl", { agent: agentTitle })
      : t("remoteDevices.screen.viewOnly");
  const canType = device.capabilities.includes("input");
  return (
    <View style={styles.row} testID="remote-device-screen-tab">
      <View style={styles.root}>
        <ScreenToolbar
          controlledByMe={controlledByMe}
          agentPaused={agentPaused}
          showPause={coControl}
          keys={keys}
          frame={live.frame}
          showChat={!chat.open}
          onControl={control}
          onPause={pause}
          onKey={runKey}
          onOpenChat={openChat}
        />
        {holderNotice ? (
          <Text style={styles.muted} testID="remote-device-view-only">
            {holderNotice}
          </Text>
        ) : null}
        {live.error ? <Alert variant="error" title={live.error} /> : null}
        <LiveStage
          frame={live.frame}
          interactive={interactive}
          touch={touch}
          onAction={send}
          showRate
          typeInto={canType ? device.name : undefined}
          testID="remote-device-live"
        />
      </View>
      <DeviceChatPanel serverId={serverId} device={device} chat={chat} focused={active} />
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  row: { flex: 1, minHeight: 0, flexDirection: "row", gap: theme.spacing[3] },
  root: { flex: 1, minWidth: 0, minHeight: 0, gap: theme.spacing[2] },
  toolbar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  meta: {
    marginLeft: "auto",
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  muted: { fontSize: 14, color: theme.colors.foregroundMuted },
  notice: { paddingTop: theme.spacing[2] },
  stage: {
    flex: 1,
    minHeight: 240,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
  },
  // Typing goes to the device while the view has focus (ADR-0074 §3).
  stageTyping: { borderWidth: 2, borderColor: theme.colors.accent },
  // Clear of the corner keyboard toggle on phones.
  typingNoticeRow: {
    position: "absolute",
    left: 48,
    right: 48,
    bottom: theme.spacing[2],
    alignItems: "center",
    pointerEvents: "none",
  },
  typingNotice: {
    textAlign: "center",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: 6,
    fontSize: 12,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface1,
  },
  keyboardToggle: {
    position: "absolute",
    left: theme.spacing[2],
    bottom: theme.spacing[2],
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  keyboardToggleOn: { borderColor: theme.colors.accent },
  frame: { width: "100%", height: "100%" },
  rateBadge: {
    position: "absolute",
    top: theme.spacing[2],
    right: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: 6,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface1,
    pointerEvents: "none",
  },
  // The gesture layer is the stage; the picture never takes the press.
  frameLayer: { width: "100%", height: "100%", pointerEvents: "none" },
}));
