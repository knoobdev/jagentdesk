import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { ArrowLeft, CornerDownLeft, RotateCw, Send } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { BrowserAgentTab } from "@jagentdesk/protocol/browser-automation/agent-tabs";
import type { BrowserViewInput } from "@jagentdesk/protocol/browser-automation/rpc-schemas";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { Button } from "@/components/ui/button";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useBrowserStore } from "@/desktop/browser/store";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { containedFrameBox, gestureFromTouch } from "./model";
import { findRemoteBrowserTab, refreshAgentRemoteBrowserTabs, useRemoteBrowserTab } from "./store";

const ThemedActivityIndicator = withUnistyles(ActivityIndicator);
const ThemedTextInput = withUnistyles(TextInput);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const placeholderColor = (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
});

interface LiveFrame {
  uri: string;
  width: number;
  height: number;
  url?: string;
  title?: string;
  canGoBack?: boolean;
}

type LiveState =
  | { status: "connecting" }
  | { status: "live"; device: string | null }
  | { status: "unavailable"; message: string };

/**
 * Spec 04 §27f (ADR-0071): a desktop tab shown live on a client without its webview. Frames
 * stream only while this view is on screen and the app is in the foreground; leaving stops the
 * desktop's screencast. A tap clicks where it lands, a swipe scrolls, the field types into the
 * page's focused element.
 */
export function RemoteBrowserLiveView({
  serverId,
  workspaceId,
  browserId,
  isInteractive,
}: {
  serverId: string;
  workspaceId: string;
  browserId: string;
  isInteractive?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  // COMPAT(browserTabsView): added in v0.12.6, remove gate after 2027-06-01.
  const supported = useHostFeature(serverId, "browserTabsView");
  const tab = useRemoteBrowserTab(serverId, browserId);
  const resolving = useResolveTabAgent({ client, serverId, workspaceId, browserId, supported });
  const appActive = useAppActive();
  // A reconnect drops the daemon's side of the stream: subscribe again once connected.
  const connected = useHostRuntimeIsConnected(serverId);
  const agentId = tab?.agentId ?? null;
  const { state, frame } = useLiveTabStream({
    client,
    serverId,
    agentId,
    browserId,
    enabled: tab?.available === true && isInteractive !== false && appActive && connected,
  });
  const { sendInput, inputError } = useTabInput({ client, agentId, browserId });
  const blocked = blockedMessage({ supported, tab, resolving, state, t });

  return (
    <View style={styles.container} testID="remote-browser-live-view">
      <LiveTopBar tab={tab} frame={frame} state={state} showDevice={blocked === null} />
      {blocked ? (
        <View style={styles.center} testID="remote-browser-unavailable">
          <Text style={styles.centerText}>{blocked}</Text>
        </View>
      ) : (
        <FrameSurface frame={frame} onGesture={sendInput} />
      )}
      {blocked ? null : (
        <ControlsBar
          canGoBack={frame?.canGoBack !== false}
          error={inputError}
          onInput={sendInput}
        />
      )}
    </View>
  );
}

function blockedMessage(input: {
  supported: boolean;
  tab: BrowserAgentTab | null;
  resolving: boolean;
  state: LiveState;
  t: TFunction;
}): string | null {
  const { supported, tab, resolving, state, t } = input;
  if (!supported) return t("browserTabs.remote.updateHost");
  if (!tab) return resolving ? null : t("browserTabs.remote.openOnDesktop");
  if (!tab.available) return t("browserTabs.remote.openOnDesktop");
  return state.status === "unavailable" ? state.message : null;
}

function LiveTopBar({
  tab,
  frame,
  state,
  showDevice,
}: {
  tab: BrowserAgentTab | null;
  frame: LiveFrame | null;
  state: LiveState;
  showDevice: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const title = frame?.title || tab?.title || frame?.url || tab?.url || "";
  const url = frame?.url ?? tab?.url ?? "";
  const device = (state.status === "live" ? state.device : null) ?? tab?.device ?? null;
  return (
    <View style={styles.topBar}>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.detail} numberOfLines={1}>
        {url}
      </Text>
      {device && showDevice ? (
        <Text style={styles.detail} numberOfLines={1} testID="remote-browser-live-from">
          {t("browserTabs.remote.liveFrom", { device })}
        </Text>
      ) : null}
    </View>
  );
}

/** Subscribes to the tab's frames while enabled; unsubscribing stops the desktop's screencast. */
function useLiveTabStream(input: {
  client: DaemonClient | null;
  serverId: string;
  agentId: string | null;
  browserId: string;
  enabled: boolean;
}): { state: LiveState; frame: LiveFrame | null } {
  const { client, serverId, agentId, browserId, enabled } = input;
  const { t } = useTranslation();
  const [state, setState] = useState<LiveState>({ status: "connecting" });
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  useEffect(() => {
    if (!enabled || !client || !agentId) return;
    let active = true;
    setState({ status: "connecting" });
    const stopFrames = client.on("browser.tab.frame", (message) => {
      if (!active || message.payload.browserId !== browserId) return;
      const payload = message.payload;
      if (payload.title !== undefined && payload.url !== undefined) {
        // The workspace tab's label follows the page, as it does on desktop.
        const record = useBrowserStore.getState().browsersById[browserId];
        if (record && (record.title !== payload.title || record.url !== payload.url)) {
          useBrowserStore.getState().updateBrowser(browserId, {
            title: payload.title,
            url: payload.url,
          });
        }
      }
      setFrame({
        uri: `data:${payload.mimeType};base64,${payload.dataBase64}`,
        width: payload.width,
        height: payload.height,
        url: payload.url,
        title: payload.title,
        canGoBack: payload.canGoBack,
      });
    });
    const stopEnded = client.on("browser.tab.frames.ended", (message) => {
      if (!active || message.payload.browserId !== browserId) return;
      setState({
        status: "unavailable",
        message:
          message.payload.reason === "closed"
            ? t("browserTabs.remote.closed")
            : t("browserTabs.remote.openOnDesktop"),
      });
      void refreshAgentRemoteBrowserTabs({ client, serverId, agentId }).catch(() => undefined);
    });
    void client
      .subscribeBrowserTabFrames({ agentId, browserId })
      .then((result) => {
        if (!active) return;
        setState(
          result.error
            ? { status: "unavailable", message: result.error }
            : { status: "live", device: result.device },
        );
        return;
      })
      .catch((error: unknown) => {
        if (active) setState({ status: "unavailable", message: errorMessage(error) });
      });
    return () => {
      active = false;
      stopFrames();
      stopEnded();
      void client.unsubscribeBrowserTabFrames(browserId).catch(() => undefined);
    };
  }, [agentId, browserId, client, enabled, serverId, t]);
  return { state, frame };
}

function useTabInput(input: {
  client: DaemonClient | null;
  agentId: string | null;
  browserId: string;
}): { sendInput: (input: BrowserViewInput) => void; inputError: string | null } {
  const { client, agentId, browserId } = input;
  const [inputError, setInputError] = useState<string | null>(null);
  const sendInput = useCallback(
    (viewInput: BrowserViewInput) => {
      if (!client || !agentId) return;
      setInputError(null);
      void client
        .sendBrowserTabInput({ agentId, browserId, input: viewInput })
        .then((error) => {
          if (error) setInputError(error);
          return;
        })
        .catch((error: unknown) => setInputError(errorMessage(error)));
    },
    [agentId, browserId, client],
  );
  return { sendInput, inputError };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function FrameSurface({
  frame,
  onGesture,
}: {
  frame: LiveFrame | null;
  onGesture: (input: BrowserViewInput) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const start = useRef<{ x: number; y: number; pageX: number; pageY: number } | null>(null);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize({ width, height });
  }, []);
  const box = useMemo(
    () =>
      containedFrameBox({
        viewWidth: size.width,
        viewHeight: size.height,
        frameWidth: frame?.width ?? 0,
        frameHeight: frame?.height ?? 0,
      }),
    [frame?.height, frame?.width, size.height, size.width],
  );
  const grant = useCallback((event: GestureResponderEvent) => {
    const { locationX, locationY, pageX, pageY } = event.nativeEvent;
    start.current = { x: locationX, y: locationY, pageX, pageY };
  }, []);
  const release = useCallback(
    (event: GestureResponderEvent) => {
      const origin = start.current;
      start.current = null;
      if (!origin) return;
      const { pageX, pageY } = event.nativeEvent;
      const gesture = gestureFromTouch({
        box,
        start: { x: origin.x, y: origin.y },
        end: { x: origin.x + pageX - origin.pageX, y: origin.y + pageY - origin.pageY },
      });
      if (gesture) onGesture(gesture);
    },
    [box, onGesture],
  );
  const uri = frame?.uri ?? null;
  const source = useMemo(() => (uri ? { uri } : undefined), [uri]);
  const imageStyle = useMemo(
    () => [styles.frame, { left: box.left, top: box.top, width: box.width, height: box.height }],
    [box],
  );
  return (
    <View style={styles.surface} onLayout={handleLayout} testID="remote-browser-frame-surface">
      {frame ? (
        <Image
          source={source}
          style={imageStyle}
          resizeMode="stretch"
          fadeDuration={0}
          accessibilityIgnoresInvertColors
          testID="remote-browser-frame"
        />
      ) : (
        <View style={styles.center}>
          <ThemedActivityIndicator uniProps={mutedColor} />
          <Text style={styles.centerText}>{t("browserTabs.remote.connecting")}</Text>
        </View>
      )}
      {/* Touches land on this full-size layer, so locations are relative to the surface. */}
      <View
        style={styles.touchLayer}
        onStartShouldSetResponder={returnTrue}
        onMoveShouldSetResponder={returnTrue}
        onResponderGrant={grant}
        onResponderRelease={release}
        testID="remote-browser-touch-layer"
      />
    </View>
  );
}

function returnTrue(): boolean {
  return true;
}

function ControlsBar({
  canGoBack,
  error,
  onInput,
}: {
  canGoBack: boolean;
  error: string | null;
  onInput: (input: BrowserViewInput) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const back = useCallback(() => onInput({ kind: "back" }), [onInput]);
  const reload = useCallback(() => onInput({ kind: "reload" }), [onInput]);
  const enter = useCallback(() => onInput({ kind: "key", key: "Enter" }), [onInput]);
  const send = useCallback(() => {
    if (!text) return;
    onInput({ kind: "text", text });
    setText("");
  }, [onInput, text]);
  return (
    <View style={styles.controls}>
      {error ? (
        <Text style={styles.error} numberOfLines={2}>
          {error}
        </Text>
      ) : null}
      <View style={styles.controlsRow}>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ArrowLeft}
          onPress={back}
          disabled={!canGoBack}
          accessibilityLabel={t("browserTabs.remote.back")}
          testID="remote-browser-back"
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={RotateCw}
          onPress={reload}
          accessibilityLabel={t("browserTabs.remote.reload")}
          testID="remote-browser-reload"
        />
        <ThemedTextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          onSubmitEditing={send}
          placeholder={t("browserTabs.remote.typePlaceholder")}
          uniProps={placeholderColor}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="send"
          testID="remote-browser-text"
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={Send}
          onPress={send}
          disabled={!text}
          accessibilityLabel={t("browserTabs.remote.send")}
          testID="remote-browser-send"
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={CornerDownLeft}
          onPress={enter}
          accessibilityLabel={t("browserTabs.remote.enter")}
          testID="remote-browser-enter"
        />
      </View>
    </View>
  );
}

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) =>
      setActive(next === "active"),
    );
    return () => subscription.remove();
  }, []);
  return active;
}

/**
 * A live view restored without the tab list (app restart) finds the tab's agent by listing the
 * tabs of the workspace's agents. True while it looks.
 */
function useResolveTabAgent(input: {
  client: DaemonClient | null;
  serverId: string;
  workspaceId: string;
  browserId: string;
  supported: boolean;
}): boolean {
  const { client, serverId, workspaceId, browserId, supported } = input;
  const known = useRemoteBrowserTab(serverId, browserId) !== null;
  const [resolving, setResolving] = useState(!known);
  useEffect(() => {
    if (known || !client || !supported) {
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    const session = useSessionStore.getState().sessions[serverId];
    const agentIds = session
      ? [...session.agents.values()]
          .filter((agent) => agent.workspaceId === workspaceId)
          .map((agent) => agent.id)
      : [];
    void (async () => {
      for (const agentId of agentIds) {
        if (cancelled) return;
        await refreshAgentRemoteBrowserTabs({ client, serverId, agentId }).catch(() => undefined);
        if (findRemoteBrowserTab(serverId, browserId)) break;
      }
      if (!cancelled) setResolving(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [browserId, client, known, serverId, supported, workspaceId]);
  return resolving;
}

const styles = StyleSheet.create((theme: Theme) => ({
  container: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  topBar: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    gap: 2,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  title: { fontSize: 14, fontWeight: "500", color: theme.colors.foreground },
  detail: { fontSize: 12, color: theme.colors.foregroundMuted },
  surface: { flex: 1, minHeight: 0, overflow: "hidden", backgroundColor: theme.colors.surface1 },
  frame: { position: "absolute" },
  touchLayer: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[4],
  },
  centerText: { fontSize: 14, color: theme.colors.foregroundMuted, textAlign: "center" },
  controls: {
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    gap: theme.spacing[1],
  },
  controlsRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
  input: {
    flex: 1,
    minWidth: 0,
    height: 32,
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    color: theme.colors.foreground,
    fontSize: 14,
  },
  error: { fontSize: 12, color: theme.colors.statusDanger },
}));
