import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { Keyboard } from "lucide-react-native";
import {
  isNative,
  isWeb,
  useIsCompactFormFactor,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { frameUri, type LiveCursor } from "./live";
import { KeyboardSink, type KeyboardSinkHandle } from "./keyboard-sink";
import { useLiveStageInput } from "./live-input";
import { gestureToAction, type Size } from "./model";
import { MoveCoalescer, pictureSize, ScrollBatcher, type LiveZoom } from "./pointer";
import type { DeviceInputAction, RemoteDeviceLiveFrame } from "./types";
import { useCursor, type LiveScreenState } from "./use-live-screen";
import { liveBadgeParts, type LiveBadge, type LiveCodec } from "./video";
import { VideoSurface } from "./video-surface";

// The live view (spec 45.2, ADR-0074 §3, ADR-0076): the picture — an H.264 canvas or the latest
// JPEG — in a box sized for fit / 100 % / pinch, the device pointer drawn by the app, the corner
// badge, and the input layer. On web the DOM pointer engine (`live-input.web.ts`) drives the device
// like a remote desktop; native uses the responder below (tap, long press, two-finger scroll).
// Typing goes straight in (keyboard-sink) with only a muted notice, no colored ring.

const ThemedSpinner = withUnistyles(ActivityIndicator);
const ThemedKeyboard = withUnistyles(Keyboard);
const spinnerTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const keyboardTint = (theme: Theme) => ({ color: theme.colors.foreground });

function pixelRatio(): number {
  return isWeb && typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
}

export interface LiveStageProps {
  frame: RemoteDeviceLiveFrame | null;
  codec: LiveCodec | null;
  /** Stream state from `useLiveScreen` (video surface, pointer, badge). */
  live: LiveScreenState;
  interactive: boolean;
  /** A phone/tablet target: taps and swipes instead of mouse buttons. */
  touch: boolean;
  pointerButtons: boolean;
  pixelScroll: boolean;
  /** The device sends its pointer (`features.cursor`): hide the OS pointer over the picture. */
  drawsPointer: boolean;
  zoom: LiveZoom;
  /** Pinch factor on top of `zoom` (phone browsers, trackpad pinch). */
  scale: number;
  onScale: (scale: number) => void;
  send: (action: DeviceInputAction) => Promise<void>;
  /** Device name: a click or tap focuses the view and typing goes to the device (ADR-0074 §3). */
  typeInto?: string;
  onPaste?: (text: string) => boolean;
  /** The view took the keyboard (clipboard sync reads the local clipboard then). */
  onTypingStart?: () => void;
  /** Pointer lock, when the platform has it (handed up to the View menu). */
  onLockAvailable?: (lock: (() => void) | null) => void;
  stageRef?: React.RefObject<View | null>;
  testID?: string;
}

// oxlint-disable-next-line max-lines-per-function, complexity -- one stage, all its layers
export function LiveStage(props: LiveStageProps) {
  const { frame, codec, live, interactive, touch, typeInto, zoom, scale, onScale, send } = props;
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const ownStage = useRef<View>(null);
  const stageRef = props.stageRef ?? ownStage;
  const pictureRef = useRef<View>(null);
  const sink = useRef<KeyboardSinkHandle>(null);
  const [typing, setTyping] = useState(false);
  const canType = typeInto !== undefined && interactive;
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const [localPointer, setLocalPointer] = useState<{ x: number; y: number } | null>(null);
  const source = useMemo<Size | null>(
    () => (frame ? { width: frame.sourceWidth, height: frame.sourceHeight } : null),
    [frame],
  );
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStage({ width, height });
  }, []);
  const box = useMemo(
    () =>
      source
        ? pictureSize({ stage, source, zoom, pixelRatio: pixelRatio(), scale })
        : { width: 0, height: 0 },
    [scale, source, stage, zoom],
  );

  const latestSend = useRef(send);
  latestSend.current = send;
  const moves = useMemo(
    () =>
      new MoveCoalescer({
        send: (point) => latestSend.current({ kind: "move", ...point }),
        now: () => Date.now(),
      }),
    [],
  );
  const pixelScrollRef = useRef(props.pixelScroll);
  pixelScrollRef.current = props.pixelScroll;
  const scrolls = useMemo(
    () =>
      new ScrollBatcher({
        pixelScroll: () => pixelScrollRef.current,
        send: (action) => void latestSend.current(action),
      }),
    [],
  );
  useEffect(
    () => () => {
      moves.stop();
      scrolls.stop();
    },
    [moves, scrolls],
  );
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  // The app draws the device pointer; the OS pointer over the picture would be a second one.
  const { drawsPointer } = props;
  useEffect(() => {
    if (!isWeb) return;
    const element = pictureRef.current as unknown as HTMLElement | null;
    if (element) element.style.cursor = drawsPointer ? "none" : "";
  }, [drawsPointer]);
  // 100 % and pinch scroll the stage (web only: the View menu offers them there).
  const scrolls100 = zoom === "actual" || scale !== 1;
  useEffect(() => {
    if (!isWeb) return;
    const element = stageRef.current as unknown as HTMLElement | null;
    if (element) element.style.overflow = scrolls100 ? "auto" : "hidden";
  }, [scrolls100, stageRef]);

  const web = useLiveStageInput(stageRef, {
    enabled: interactive && source !== null,
    holdFocus: canType,
    touchTarget: touch,
    pointerButtons: props.pointerButtons,
    picture: () => {
      const element = pictureRef.current as unknown as HTMLElement | null;
      if (!element || !source) return null;
      const rect = element.getBoundingClientRect();
      return {
        box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        source,
      };
    },
    send: (action) => {
      // A press carries its own position; a move still waiting would land after it.
      if (action.kind !== "scroll") moves.cancel();
      scrolls.flush();
      void latestSend.current(action);
    },
    move: (point) => moves.offer(point),
    scroll: (point, dx, dy) => scrolls.add(point, dx, dy),
    pointer: setLocalPointer,
    pressed: () => {
      // Synchronous with the gesture, so a phone browser opens its keyboard.
      if (canType) sink.current?.focus();
    },
    pinch: (factor) => onScale(Math.min(4, Math.max(0.5, scaleRef.current * factor))),
  });
  const { onLockAvailable } = props;
  useEffect(() => {
    onLockAvailable?.(web.lockPointer);
  }, [onLockAvailable, web.lockPointer]);

  // Native: tap / long press / drag on the picture, two fingers scroll.
  const press = useRef<{ x: number; y: number; t: number } | null>(null);
  const twoFinger = useRef<{ x: number; y: number } | null>(null);
  const responder = useMemo(() => {
    if (web.handlesPointer) return {};
    const toDevice = (x: number, y: number) => {
      if (!source || box.width === 0) return null;
      const left = (stage.width - box.width) / 2;
      const top = (stage.height - box.height) / 2;
      const rx = (x - left) / box.width;
      const ry = (y - top) / box.height;
      if (rx < 0 || ry < 0 || rx > 1 || ry > 1) return null;
      return {
        x: Math.min(source.width - 1, Math.round(rx * source.width)),
        y: Math.min(source.height - 1, Math.round(ry * source.height)),
      };
    };
    return {
      onStartShouldSetResponder: () => interactive && source !== null,
      onMoveShouldSetResponder: () => interactive && source !== null,
      onResponderGrant: (event: GestureResponderEvent) => {
        press.current = {
          x: event.nativeEvent.locationX,
          y: event.nativeEvent.locationY,
          t: Date.now(),
        };
        twoFinger.current = null;
      },
      onResponderMove: (event: GestureResponderEvent) => {
        const touches = event.nativeEvent.touches;
        if (touches.length !== 2) return;
        const x = (touches[0]!.locationX + touches[1]!.locationX) / 2;
        const y = (touches[0]!.locationY + touches[1]!.locationY) / 2;
        press.current = null;
        const last = twoFinger.current;
        twoFinger.current = { x, y };
        const at = toDevice(x, y);
        if (last && at && source)
          scrolls.add(
            at,
            ((last.x - x) * source.width) / box.width,
            ((last.y - y) * source.height) / box.height,
          );
      },
      onResponderRelease: (event: GestureResponderEvent) => {
        const start = press.current;
        press.current = null;
        twoFinger.current = null;
        if (canType) sink.current?.focus();
        if (!start || !source) return;
        const left = (stage.width - box.width) / 2;
        const top = (stage.height - box.height) / 2;
        const action = gestureToAction({
          from: start,
          to: { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY },
          durationMs: Date.now() - start.t,
          stage: { width: box.width + 2 * left, height: box.height + 2 * top },
          source,
          touch,
          fromTouch: isNative,
        });
        if (action) void send(action);
      },
      onResponderTerminate: () => {
        press.current = null;
        twoFinger.current = null;
      },
    };
  }, [box, canType, interactive, scrolls, send, source, stage, touch, web.handlesPointer]);

  const toggleKeyboard = useCallback(() => {
    if (sink.current?.isFocused()) sink.current.blur();
    else sink.current?.focus();
  }, []);
  const { onTypingStart } = props;
  const onFocusChange = useCallback(
    (focused: boolean) => {
      setTyping(focused);
      if (focused) onTypingStart?.();
    },
    [onTypingStart],
  );
  const sendTyped = useCallback((action: DeviceInputAction) => void send(action), [send]);

  const video = codec === "h264";
  const uri = !video && frame?.jpegBase64 ? frameUri(frame) : null;
  const imageSource = useMemo(() => (uri ? { uri } : null), [uri]);
  const actual = zoom === "actual" || scale !== 1;
  const pictureStyle = useMemo(
    () => ({ width: box.width, height: box.height }),
    [box.height, box.width],
  );
  const surfaceFit = useMemo(
    () => ({ width: box.width, height: box.height }),
    [box.height, box.width],
  );
  return (
    <View
      ref={stageRef}
      style={styles.stage}
      onLayout={onLayout}
      testID={props.testID}
      {...responder}
    >
      <View style={actual ? styles.scrollContent : styles.fitContent}>
        <View
          ref={pictureRef}
          style={[styles.picture, pictureStyle]}
          testID="remote-device-picture"
        >
          {video ? (
            <VideoSurface
              ref={live.surface}
              fit={surfaceFit}
              onKeyframeNeeded={live.onKeyframeNeeded}
              onRendered={live.onRendered}
              onUnsupported={live.onUnsupported}
              testID="remote-device-video"
            />
          ) : null}
          {imageSource ? (
            <Image
              source={imageSource}
              style={styles.frame}
              resizeMode="contain"
              fadeDuration={0}
            />
          ) : null}
          {source ? (
            <CursorOverlay
              live={live}
              source={source}
              box={box}
              local={interactive ? localPointer : null}
            />
          ) : null}
        </View>
      </View>
      {frame ? null : (
        <View style={styles.spinner}>
          <ThemedSpinner uniProps={spinnerTint} />
        </View>
      )}
      {frame ? <LiveRateBadge badge={live.badge} /> : null}
      {canType ? (
        <KeyboardSink
          ref={sink}
          onAction={sendTyped}
          onFocusChange={onFocusChange}
          {...(props.onPaste ? { onPaste: props.onPaste } : {})}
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

/**
 * The device pointer drawn by the app (ADR-0076 §2): at the person's own pointer while it is over
 * the picture (no wait for a frame or the device's echo), else where the device says it is (the
 * agent moving it). The picture itself has no pointer; the OS pointer is hidden over it.
 */
function CursorOverlay({
  live,
  source,
  box,
  local,
}: {
  live: LiveScreenState;
  source: Size;
  box: Size;
  local: { x: number; y: number } | null;
}) {
  const cursor: LiveCursor | null = useCursor(live.cursor);
  const image = cursor?.image ?? null;
  const position = local ?? (cursor?.visible ? cursor : null);
  const style = useMemo(() => {
    if (!image || !position || box.width === 0) return null;
    const ratio = box.width / source.width;
    return {
      left: (position.x - image.hotX) * ratio,
      top: (position.y - image.hotY) * ratio,
      width: image.width * ratio,
      height: image.height * ratio,
    };
  }, [box.width, image, position, source.width]);
  const imageSource = useMemo(() => (image ? { uri: image.uri } : null), [image]);
  if (!style || !imageSource) return null;
  return (
    <Image
      source={imageSource}
      style={[styles.cursor, style]}
      fadeDuration={0}
      testID="remote-device-cursor"
    />
  );
}

function LiveRateBadge({ badge }: { badge: LiveBadge }) {
  const { t } = useTranslation();
  const parts = liveBadgeParts(badge);
  const text = parts
    ? parts.map((part) => t(`remoteDevices.screen.badge.${part.key}`, part.values)).join(" · ")
    : t("remoteDevices.screen.idle");
  return (
    <Text style={styles.rateBadge} testID="remote-device-live-rate">
      {text}
    </Text>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  stage: {
    flex: 1,
    minHeight: 240,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
  },
  fitContent: { flex: 1, alignItems: "center", justifyContent: "center" },
  // 100 % and pinch: the picture keeps its size and the stage scrolls; centered while smaller.
  scrollContent: {
    flexGrow: 1,
    minWidth: "100%",
    minHeight: "100%",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  picture: { position: "relative", flexShrink: 0 },
  spinner: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  frame: { width: "100%", height: "100%", pointerEvents: "none" },
  cursor: { position: "absolute", pointerEvents: "none" },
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
    fontSize: 11,
    color: theme.colors.foregroundMuted,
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
  keyboardToggleOn: { backgroundColor: theme.colors.surface2 },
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
}));
