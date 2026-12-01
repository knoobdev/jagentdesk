import { useCallback, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Keyboard, MessageSquare, Monitor, Pause, Play } from "lucide-react-native";
import {
  Alert,
  Button,
  Clipboard,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownTrigger,
  isWeb,
  useHostFeature,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { useDeviceChat } from "./device-chat";
import { useChosenDisplay, useDisplayChoiceStore } from "./display-store";
import { useLiveFullscreen } from "./fullscreen";
import { LiveStage } from "./live-stage";
import {
  ALL_DISPLAYS,
  actionOnDisplays,
  deviceStatusKind,
  displayOptions,
  isTouchDevice,
  selectedDisplay,
  showsOpenH264Hint,
  type DisplayOption,
} from "./model";
import type { LiveZoom } from "./pointer";
import type { DeviceInputAction, RemoteDeviceView } from "./types";
import { useLiveScreen } from "./use-live-screen";

// Screen tab (spec 45.2): the live view (only while open) — H.264 when this app and the device can
// (ADR-0076), else JPEG — driven like a remote desktop. The person's input is always on while the
// device is online, next to any agent's (ADR-0082 §1); "Pause agent" / "Resume agent" stops the
// agent instead. A Keys menu holds chords the app cannot capture (Ctrl+Alt+Del, Cmd+Tab…) and the
// phone buttons, a View menu fit / 100 %, full screen, pointer lock and clipboard sync, and on a
// computer with several monitors "Display 1 ▾" picks one or "All displays" (ADR-0082 §2). Typing
// goes straight into the view (ADR-0074 §3). The live view takes the full height; the device
// agent's chat is on the right of the device page (device-chat.tsx, device-page.tsx), "Chat"
// reopens it.

const ThemedKeyboard = withUnistyles(Keyboard);
const ThemedMonitor = withUnistyles(Monitor);
const iconTint = (theme: Theme) => ({ color: theme.colors.foreground });

type ButtonName = "home" | "back" | "recents" | "lock";

interface OsKey {
  id: string;
  labelKey: string;
  run: { kind: "key"; keys: string[] } | { kind: "button"; button: ButtonName };
}

const key = (id: string, labelKey: string, chord: string): OsKey => ({
  id,
  labelKey,
  run: { kind: "key", keys: [chord] },
});

/** Chords the app cannot capture itself (the local OS takes them first) and the phone buttons. */
export function osKeys(device: Pick<RemoteDeviceView, "platform" | "capabilities">): OsKey[] {
  const keys: OsKey[] = [];
  if (device.platform === "windows")
    keys.push(
      key("cad", "ctrlAltDel", "ctrl+alt+delete"),
      key("alt-tab", "altTab", "alt+tab"),
      key("alt-f4", "altF4", "alt+f4"),
      key("win", "win", "cmd"),
      key("win-r", "winR", "cmd+r"),
      key("print", "printScreen", "printscreen"),
    );
  else if (device.platform === "macos")
    keys.push(
      key("cmd-tab", "cmdTab", "cmd+tab"),
      key("cmd-space", "cmdSpace", "cmd+space"),
      key("cmd-q", "cmdQ", "cmd+q"),
    );
  else if (device.platform === "linux")
    keys.push(
      key("alt-tab", "altTab", "alt+tab"),
      key("ctrl-alt-t", "ctrlAltT", "ctrl+alt+t"),
      key("print", "printScreen", "printscreen"),
    );
  if (device.capabilities.includes("input") && !device.capabilities.includes("buttons"))
    keys.push(key("esc", "escape", "escape"));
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

function KeyItem({ entry, onRun }: { entry: OsKey; onRun: (entry: OsKey) => void }) {
  const { t } = useTranslation();
  const select = useCallback(() => onRun(entry), [entry, onRun]);
  return (
    <DropdownMenuItem onSelect={select} testID={`remote-device-key-${entry.id}`}>
      {t(`remoteDevices.screen.keys.${entry.labelKey}`)}
    </DropdownMenuItem>
  );
}

/** One checkable entry of the View menu. */
function ChoiceItem({
  value,
  selected,
  onChoose,
  label,
  testID,
}: {
  value: string;
  selected: boolean;
  onChoose: (value: string) => void;
  label: string;
  testID: string;
}) {
  const select = useCallback(() => onChoose(value), [onChoose, value]);
  return (
    <DropdownMenuItem selected={selected} showSelectedCheck onSelect={select} testID={testID}>
      {label}
    </DropdownMenuItem>
  );
}

function KeysMenu({ keys, onRun }: { keys: OsKey[]; onRun: (entry: OsKey) => void }) {
  const { t } = useTranslation();
  if (keys.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={styles.menuTrigger}
        accessibilityRole="button"
        accessibilityLabel={t("remoteDevices.screen.keys.menu")}
        testID="remote-device-keys"
      >
        <ThemedKeyboard size={14} uniProps={iconTint} />
        <Text style={styles.menuTriggerText}>{t("remoteDevices.screen.keys.menu")}</Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start">
        {keys.map((entry) => (
          <KeyItem key={entry.id} entry={entry} onRun={onRun} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Fit / 100 %: web only (the phone app's stage does not scroll). */
function ZoomChoices({ zoom, onChoose }: { zoom: LiveZoom; onChoose: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <ChoiceItem
        value="fit"
        selected={zoom === "fit"}
        onChoose={onChoose}
        label={t("remoteDevices.screen.view.fit")}
        testID="remote-device-zoom-fit"
      />
      <ChoiceItem
        value="actual"
        selected={zoom === "actual"}
        onChoose={onChoose}
        label={t("remoteDevices.screen.view.actual")}
        testID="remote-device-zoom-actual"
      />
    </>
  );
}

interface ViewMenuProps {
  zoom: LiveZoom;
  onZoom: (zoom: LiveZoom) => void;
  fullscreen: { toggle: (() => void) | null; active: boolean };
  lockPointer: (() => void) | null;
  clipboard: { available: boolean; allowed: boolean; on: boolean; toggle: () => void };
  /** The device could stream H.264 if its owner turned OpenH264 on (Linux, ADR-0077). */
  openH264Hint: boolean;
}

function ViewMenu(props: ViewMenuProps) {
  const { t } = useTranslation();
  const { clipboard, onZoom } = props;
  const chooseZoom = useCallback((value: string) => onZoom(value as LiveZoom), [onZoom]);
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={styles.menuTrigger}
        accessibilityRole="button"
        accessibilityLabel={t("remoteDevices.screen.view.menu")}
        testID="remote-device-view"
      >
        <ThemedMonitor size={14} uniProps={iconTint} />
        <Text style={styles.menuTriggerText}>{t("remoteDevices.screen.view.menu")}</Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start">
        {isWeb ? <ZoomChoices zoom={props.zoom} onChoose={chooseZoom} /> : null}
        {isWeb ? <DropdownMenuSeparator /> : null}
        {props.fullscreen.toggle ? (
          <DropdownMenuItem onSelect={props.fullscreen.toggle} testID="remote-device-fullscreen">
            {props.fullscreen.active
              ? t("remoteDevices.screen.view.exitFullscreen")
              : t("remoteDevices.screen.view.fullscreen")}
          </DropdownMenuItem>
        ) : null}
        {props.lockPointer ? (
          <DropdownMenuItem
            description={t("remoteDevices.screen.view.lockPointerHint")}
            onSelect={props.lockPointer}
            testID="remote-device-pointer-lock"
          >
            {t("remoteDevices.screen.view.lockPointer")}
          </DropdownMenuItem>
        ) : null}
        {clipboard.available ? (
          <DropdownMenuItem
            accessibilityRole="checkbox"
            selected={clipboard.on && clipboard.allowed}
            showSelectedCheck
            disabled={!clipboard.allowed}
            {...(clipboard.allowed
              ? {}
              : { description: t("remoteDevices.screen.view.clipboardOff") })}
            onSelect={clipboard.toggle}
            closeOnSelect={false}
            testID="remote-device-clipboard-sync"
          >
            {t("remoteDevices.screen.view.clipboard")}
          </DropdownMenuItem>
        ) : null}
        {props.openH264Hint ? (
          <>
            <DropdownMenuSeparator />
            <View style={styles.menuHint} testID="remote-device-openh264-hint">
              <Text style={styles.menuHintText}>{t("remoteDevices.screen.view.jpegOnly")}</Text>
            </View>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Display 2", "All displays". */
function displayTitle(
  t: (key: string, options?: Record<string, unknown>) => string,
  option: DisplayOption,
) {
  return option.id === ALL_DISPLAYS
    ? t("remoteDevices.screen.display.all")
    : t("remoteDevices.screen.display.item", { n: option.n });
}

/** The OS name, size and "Primary" under each entry. */
function displayDetail(
  t: (key: string, options?: Record<string, unknown>) => string,
  option: DisplayOption,
  count: number,
) {
  const size = { width: option.width, height: option.height };
  if (option.id === ALL_DISPLAYS)
    return t("remoteDevices.screen.display.allDetail", { count, ...size });
  return [
    option.name,
    t("remoteDevices.screen.display.size", size),
    option.primary ? t("remoteDevices.screen.display.primary") : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

function DisplayItem({
  option,
  selected,
  count,
  onChoose,
}: {
  option: DisplayOption;
  selected: boolean;
  count: number;
  onChoose: (id: string) => void;
}) {
  const { t } = useTranslation();
  const select = useCallback(() => onChoose(option.id), [onChoose, option.id]);
  return (
    <DropdownMenuItem
      selected={selected}
      showSelectedCheck
      description={displayDetail(t, option, count)}
      onSelect={select}
      testID={`remote-device-display-${option.id}`}
    >
      {displayTitle(t, option)}
    </DropdownMenuItem>
  );
}

/** "Display 1 ▾": only on a computer with several monitors (ADR-0082 §2). */
function DisplayMenu({
  options,
  selected,
  onChoose,
}: {
  options: DisplayOption[];
  selected: DisplayOption | undefined;
  onChoose: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (!selected || options.length === 0) return null;
  const monitors = options.filter((option) => option.id !== ALL_DISPLAYS);
  const all = options.find((option) => option.id === ALL_DISPLAYS);
  const title = displayTitle(t, selected);
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={styles.menuTrigger}
        accessibilityRole="button"
        accessibilityLabel={`${t("remoteDevices.screen.display.choose")}: ${title}`}
        testID="remote-device-display"
      >
        <Text style={styles.menuTriggerText}>{title}</Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start">
        {monitors.map((option) => (
          <DisplayItem
            key={option.id}
            option={option}
            selected={option.id === selected.id}
            count={monitors.length}
            onChoose={onChoose}
          />
        ))}
        {all ? <DropdownMenuSeparator /> : null}
        {all ? (
          <DisplayItem
            option={all}
            selected={all.id === selected.id}
            count={monitors.length}
            onChoose={onChoose}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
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
  agentPaused,
  showPause,
  keys,
  view,
  displays,
  frameSize,
  showChat,
  onPause,
  onKey,
  onOpenChat,
}: {
  agentPaused: boolean;
  showPause: boolean;
  keys: OsKey[];
  view: ViewMenuProps;
  displays: {
    options: DisplayOption[];
    selected: DisplayOption | undefined;
    onChoose: (id: string) => void;
  };
  frameSize: string | null;
  showChat: boolean;
  onPause: () => void;
  onKey: (entry: OsKey) => void;
  onOpenChat: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.toolbar}>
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
      <KeysMenu keys={keys} onRun={onKey} />
      <ViewMenu {...view} />
      <DisplayMenu {...displays} />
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
      {frameSize ? (
        <Text style={styles.meta} testID="remote-device-frame-size">
          {frameSize}
        </Text>
      ) : null}
    </View>
  );
}

/** The device's paste chord: Cmd+V on a Mac, Ctrl+V elsewhere. */
function pasteChord(platform: string): string {
  return platform === "macos" || platform === "ios" ? "cmd+v" : "ctrl+v";
}

// oxlint-disable-next-line max-lines-per-function, complexity -- the screen's toolbar state in one place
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
  const [zoom, setZoom] = useState<LiveZoom>("fit");
  const [scale, setScale] = useState(1);
  const remembered = useChosenDisplay(serverId, device.key);
  const chooseDisplay = useDisplayChoiceStore((state) => state.choose);
  const options = useMemo(() => displayOptions(device), [device]);
  const selected = useMemo(() => selectedDisplay(device, remembered), [device, remembered]);
  const display = selected?.id;
  const onDisplay = useCallback(
    (id: string) => {
      chooseDisplay(serverId, device.key, id);
      setZoom("fit");
      setScale(1);
    },
    [chooseDisplay, device.key, serverId],
  );
  const clipboardAllowed =
    device.features?.clipboardText === true && device.policy.allowClipboard === true;
  // The owner allowed sharing on the device; the person can still turn it off here.
  const [clipboardOn, setClipboardOn] = useState(true);
  const clipboardSync = clipboardAllowed && clipboardOn;
  const lastClipboard = useRef<string | null>(null);
  const onDeviceClipboard = useCallback(
    (text: string) => {
      lastClipboard.current = text;
      void Clipboard.setStringAsync(text).then(() =>
        toast.show(t("remoteDevices.screen.clipboardFromDevice", { device: device.name })),
      );
    },
    [device.name, t, toast],
  );
  const live = useLiveScreen({
    api,
    device,
    active: active && device.online,
    clipboard: clipboardSync,
    display,
    onDeviceClipboard,
  });
  const chat = useDeviceChat(serverId, device);
  const coControl = useHostFeature(serverId, "remoteDevicesCoControl");
  const agentPaused = device.agentPaused === true;
  const agentHolds = kind === "in_use" || kind === "waiting";
  // The person's input is always on next to the agent's (ADR-0082 §1); ScreenTab renders this
  // only for an online device whose owner allowed the session.
  const interactive = device.online;
  const touch = isTouchDevice(device);
  const keys = useMemo(() => osKeys(device), [device]);
  const stageRef = useRef<View>(null);
  const fullscreen = useLiveFullscreen(stageRef);
  const [lockPointer, setLockPointer] = useState<(() => void) | null>(null);
  const onLockAvailable = useCallback(
    (lock: (() => void) | null) => setLockPointer(() => lock),
    [],
  );

  const monitors = device.displays;
  const send = useCallback(
    async (action: DeviceInputAction) => {
      if (!api) return;
      // All displays: a press in the gap between monitors that do not touch reaches no screen.
      if (display === ALL_DISPLAYS && monitors && !actionOnDisplays(monitors, action)) return;
      await api
        .call("remote_devices.input.request", {
          key: device.key,
          action,
          ...(display ? { display } : {}),
        })
        .then(() => undefined)
        .catch((error: unknown) => {
          // A lost pointer move is replaced by the next one; do not flood the toasts with it.
          if (action.kind === "move") return;
          toast.error(t("remoteDevices.screen.inputFailed", { error: errorMessage(error) }));
        });
    },
    [api, device.key, display, monitors, t, toast],
  );
  const setDeviceClipboard = useCallback(
    async (text: string) => {
      if (!api) return;
      lastClipboard.current = text;
      await api.call("remote_devices.clipboard.set.request", { key: device.key, text });
    },
    [api, device.key],
  );
  // Clipboard sync (ADR-0076 §2): the local clipboard goes to the device when the view takes the
  // keyboard, and a paste puts its text on the device clipboard before the device's paste keys.
  const onTypingStart = useCallback(() => {
    if (!clipboardSync) return;
    void Clipboard.getStringAsync()
      .then((text) => {
        if (text && text !== lastClipboard.current) return setDeviceClipboard(text);
        return undefined;
      })
      .catch(() => {});
  }, [clipboardSync, setDeviceClipboard]);
  const onPaste = useCallback(
    (text: string) => {
      if (!clipboardSync) return false;
      void setDeviceClipboard(text)
        .then(() => send({ kind: "key", keys: [pasteChord(device.platform)] }))
        .catch((error: unknown) =>
          toast.error(t("remoteDevices.screen.inputFailed", { error: errorMessage(error) })),
        );
      return true;
    },
    [clipboardSync, device.platform, send, setDeviceClipboard, t, toast],
  );
  const runKey = useCallback(
    (entry: OsKey) => {
      if (!api) return;
      if (entry.run.kind === "key") {
        void send({ kind: "key", keys: entry.run.keys });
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
  const onZoom = useCallback((next: LiveZoom) => {
    setZoom(next);
    setScale(1);
  }, []);
  const toggleClipboard = useCallback(() => setClipboardOn((on) => !on), []);
  const displays = useMemo(
    () => ({ options, selected, onChoose: onDisplay }),
    [onDisplay, options, selected],
  );
  const clipboardAvailable = device.features?.clipboardText === true;
  const openH264Hint = showsOpenH264Hint(device, live.codec);
  const view = useMemo<ViewMenuProps>(
    () => ({
      zoom,
      onZoom,
      fullscreen,
      lockPointer: interactive ? lockPointer : null,
      clipboard: {
        available: clipboardAvailable,
        allowed: clipboardAllowed,
        on: clipboardOn,
        toggle: toggleClipboard,
      },
      openH264Hint,
    }),
    [
      clipboardAllowed,
      clipboardAvailable,
      clipboardOn,
      fullscreen,
      interactive,
      lockPointer,
      onZoom,
      openH264Hint,
      toggleClipboard,
      zoom,
    ],
  );
  const agentTitle = device.inUseBy?.kind === "agent" ? device.inUseBy.agentTitle : undefined;
  let holderNotice: string | null = null;
  if (agentPaused) holderNotice = t("remoteDevices.screen.agentPaused");
  else if (agentHolds && agentTitle)
    holderNotice = t("remoteDevices.screen.sharedControl", { agent: agentTitle });
  const canType = device.capabilities.includes("input");
  const frame = live.frame;
  return (
    <View style={styles.row} testID="remote-device-screen-tab">
      <View style={styles.root}>
        <ScreenToolbar
          agentPaused={agentPaused}
          showPause={coControl}
          keys={keys}
          view={view}
          displays={displays}
          frameSize={frame ? `${frame.sourceWidth} × ${frame.sourceHeight}` : null}
          showChat={!chat.open}
          onPause={pause}
          onKey={runKey}
          onOpenChat={openChat}
        />
        {holderNotice ? (
          <Text style={styles.muted} testID="remote-device-holder-notice">
            {holderNotice}
          </Text>
        ) : null}
        {live.error ? <Alert variant="error" title={live.error} /> : null}
        <LiveStage
          frame={frame}
          codec={live.codec}
          live={live}
          interactive={interactive}
          touch={touch}
          pointerButtons={device.features?.pointerButtons === true}
          pixelScroll={device.features?.pixelScroll === true}
          drawsPointer={device.features?.cursor === true}
          zoom={zoom}
          scale={scale}
          onScale={setScale}
          send={send}
          typeInto={canType ? device.name : undefined}
          onPaste={onPaste}
          onTypingStart={onTypingStart}
          onLockAvailable={onLockAvailable}
          stageRef={stageRef}
          testID="remote-device-live"
        />
      </View>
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
  // Same height, outline and radius as the toolbar's small outline buttons.
  menuTrigger: {
    minHeight: 32,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.chrome.controlRadius,
    borderWidth: 1,
    borderColor: theme.chrome.outlineBorder,
    backgroundColor: theme.chrome.outlineBackground,
    justifyContent: "center",
  },
  menuTriggerText: {
    fontSize: 13,
    color: theme.colors.foreground,
    fontWeight: theme.chrome.buttonTextWeight,
  },
  // A menu hint that wraps: the sentence is longer than a row.
  menuHint: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    maxWidth: 280,
  },
  menuHintText: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
}));
