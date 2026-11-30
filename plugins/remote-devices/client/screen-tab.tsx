import { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Hand,
  Keyboard,
  MessageSquare,
  Pause,
  Play,
  TextCursorInput,
  Undo2,
} from "lucide-react-native";
import {
  Alert,
  Button,
  isWeb,
  useHostFeature,
  useIsCompactFormFactor,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { DeviceChatPanel, useDeviceChat } from "./device-chat";
import { frameUri, SCREEN_FPS, useLiveFrames, useLiveRate } from "./live";
import { useLiveStageWebInput } from "./live-input";
import {
  deviceStatusKind,
  gestureToAction,
  isTouchDevice,
  keyEventToAction,
  stageToDevice,
  wheelToNotches,
  type Size,
} from "./model";
import type { DeviceInputAction, RemoteDeviceLiveFrame, RemoteDeviceView } from "./types";

// Screen tab (spec 45.2): the live view (only while open) with mouse/touch/keyboard mapped to
// device pixels, "Take control" / "Give back to agent" (the person's input next to the agent's,
// ADR-0074 §1), "Pause agent" / "Resume agent", keyboard capture on desktop web, "Type text…" and
// the OS buttons (Ctrl+Alt+Del on Windows, Home/Back/Recents on phones). The live view takes the
// full height; the device agent's chat with its composer sits next to it (device-chat.tsx,
// ADR-0074 §3), "Chat" reopens it once closed.

const ThemedSpinner = withUnistyles(ActivityIndicator);
const ThemedTextInput = withUnistyles(TextInput);
const spinnerTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const placeholderTint = (theme: Theme) => ({ placeholderTextColor: theme.colors.foregroundMuted });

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
  if (!isTouchDevice(device)) {
    keys.push({ id: "esc", labelKey: "escape", run: { kind: "key", keys: ["escape"] } });
    keys.push({ id: "tab", labelKey: "tab", run: { kind: "key", keys: ["tab"] } });
    keys.push({ id: "enter", labelKey: "enter", run: { kind: "key", keys: ["enter"] } });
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
  keyboard,
  onAction,
  showRate,
  testID,
}: {
  frame: RemoteDeviceLiveFrame | null;
  /** The frame rate and latency in the corner (device page, ADR-0074 §2). */
  showRate?: boolean;
  interactive: boolean;
  touch: boolean;
  keyboard: boolean;
  onAction: (action: DeviceInputAction) => void;
  testID?: string;
}) {
  const stageRef = useRef<View>(null);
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
    keyboard,
    onWheel: (point, deltaX, deltaY) => {
      if (!source) return;
      const at = stageToDevice(point, stage, source);
      const notches = wheelToNotches(deltaX, deltaY);
      if (at && (notches.dx || notches.dy)) onAction({ kind: "scroll", ...at, ...notches });
    },
    onKey: (event) => {
      const action = keyEventToAction(event);
      if (action) onAction(action);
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
    [interactive, onAction, source, stage, touch, web.button],
  );

  const uri = frame ? frameUri(frame) : null;
  const imageSource = useMemo(() => (uri ? { uri } : null), [uri]);
  return (
    <View ref={stageRef} style={styles.stage} onLayout={onLayout} testID={testID} {...responder}>
      {imageSource ? (
        // The gesture layer is the stage; the image must not take the press (web drag ghost).
        <View style={styles.frameLayer}>
          <Image source={imageSource} style={styles.frame} resizeMode="contain" fadeDuration={0} />
        </View>
      ) : (
        <ThemedSpinner uniProps={spinnerTint} />
      )}
      {showRate && frame ? <LiveRateBadge frame={frame} /> : null}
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

/** "Type text…": sends a whole string at once (phones, IME, pasting). */
function TypeTextRow({
  interactive,
  onSend,
}: {
  interactive: boolean;
  onSend: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const send = useCallback(() => {
    if (!text) return;
    onSend(text);
    setText("");
  }, [onSend, text]);
  return (
    <View style={styles.typeRow}>
      <ThemedTextInput
        autoFocus
        value={text}
        onChangeText={setText}
        onSubmitEditing={send}
        placeholder={t("remoteDevices.screen.typePlaceholder")}
        uniProps={placeholderTint}
        editable={interactive}
        style={styles.typeInput}
        accessibilityLabel={t("remoteDevices.screen.typeText")}
        testID="remote-device-type-input"
      />
      <Button
        size="sm"
        variant="outline"
        onPress={send}
        disabled={!interactive || !text}
        testID="remote-device-type-send"
      >
        {t("remoteDevices.screen.send")}
      </Button>
    </View>
  );
}

function ScreenToolbar({
  controlledByMe,
  agentPaused,
  showPause,
  showKeyboard,
  showTypeText,
  keyboard,
  typing,
  interactive,
  keys,
  frame,
  showChat,
  onControl,
  onPause,
  onToggleKeyboard,
  onToggleTyping,
  onKey,
  onOpenChat,
}: {
  controlledByMe: boolean;
  agentPaused: boolean;
  showPause: boolean;
  showKeyboard: boolean;
  showTypeText: boolean;
  keyboard: boolean;
  typing: boolean;
  interactive: boolean;
  keys: OsKey[];
  frame: RemoteDeviceLiveFrame | null;
  showChat: boolean;
  onControl: () => void;
  onPause: () => void;
  onToggleKeyboard: () => void;
  onToggleTyping: () => void;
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
      {showKeyboard ? (
        <Button
          size="sm"
          variant={keyboard ? "default" : "outline"}
          leftIcon={Keyboard}
          onPress={onToggleKeyboard}
          disabled={!interactive}
          testID="remote-device-keyboard"
        >
          {t("remoteDevices.screen.keyboard")}
        </Button>
      ) : null}
      {showTypeText ? (
        <Button
          size="sm"
          variant={typing ? "default" : "outline"}
          leftIcon={TextCursorInput}
          onPress={onToggleTyping}
          disabled={!interactive}
          testID="remote-device-type-text"
        >
          {t("remoteDevices.screen.typeText")}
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
  const [keyboard, setKeyboard] = useState(false);
  const [typing, setTyping] = useState(false);
  // COMPAT(remoteDevicesCoControl): an older host reports Take control as `inUseBy: user` only.
  const controlledByMe = device.userControl ?? kind === "controlled";
  const agentPaused = device.agentPaused === true;
  const agentHolds = kind === "in_use" || kind === "waiting";
  // Take control turns the person's input on next to the agent (ADR-0074 §1).
  const interactive = device.online && (controlledByMe || !agentHolds);
  const touch = isTouchDevice(device);
  // A phone browser has no hardware keyboard to capture; it uses "Type text".
  const compact = useIsCompactFormFactor();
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
  const toggleKeyboard = useCallback(() => setKeyboard((value) => !value), []);
  const toggleTyping = useCallback(() => setTyping((value) => !value), []);
  const sendText = useCallback((text: string) => send({ kind: "type", text }), [send]);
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
          showKeyboard={isWeb && !touch && !compact}
          showTypeText={canType}
          keyboard={keyboard}
          typing={typing}
          interactive={interactive}
          keys={keys}
          frame={live.frame}
          showChat={!chat.open}
          onControl={control}
          onPause={pause}
          onToggleKeyboard={toggleKeyboard}
          onToggleTyping={toggleTyping}
          onKey={runKey}
          onOpenChat={openChat}
        />
        {holderNotice ? (
          <Text style={styles.muted} testID="remote-device-view-only">
            {holderNotice}
          </Text>
        ) : null}
        {keyboard && interactive ? (
          <Text style={styles.keyboardOn} testID="remote-device-keyboard-on">
            {t("remoteDevices.screen.keyboardOn")}
          </Text>
        ) : null}
        {canType && typing ? <TypeTextRow interactive={interactive} onSend={sendText} /> : null}
        {live.error ? <Alert variant="error" title={live.error} /> : null}
        <LiveStage
          frame={live.frame}
          interactive={interactive}
          touch={touch}
          keyboard={keyboard && interactive}
          onAction={send}
          showRate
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
  keyboardOn: { fontSize: 13, color: theme.colors.accent },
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
  typeRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  typeInput: {
    flex: 1,
    minWidth: 0,
    height: 32,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    fontSize: 14,
    color: theme.colors.foreground,
  },
}));
