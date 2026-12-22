import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../typography";
import { clampZoom, wheelFactor, zoomAt, type LightboxView } from "../../shared/logic/lightbox";

type PointerLike = { clientX: number; clientY: number; button: number };
type WheelLike = { clientX: number; clientY: number; deltaY: number; deltaMode: number; ctrlKey: boolean; preventDefault(): void };
/** The DOM node react-native-web hands back as a View ref; the plugin has no DOM lib types. */
type StageNode = {
  addEventListener(type: string, listener: (event: never) => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: (event: never) => void): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
};

/**
 * A fullscreen image viewer, like the one Paseo uses for chat images. The plugin
 * SDK exposes no call to open the host's, so this is built on React Native's Modal,
 * which covers the whole window. On web, scroll or pinch zooms at the cursor and
 * dragging moves the image; click the image to switch between fit and actual size.
 */
export function ImageLightbox({
  uri,
  width,
  height,
  title,
  onClose,
}: {
  uri: string;
  width?: number;
  height?: number;
  title: string;
  onClose(): void;
}) {
  const web = Platform.OS === "web";
  const viewport = useWindowDimensions();
  const known = width !== undefined && height !== undefined && width > 0 && height > 0;
  // Kept with its URI: a viewer that is handed another image must not reuse this one's size.
  const [measured, setMeasured] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [unmeasurable, setUnmeasurable] = useState<string | null>(null);
  const natural = useMemo(
    () => (known ? { width: width!, height: height! } : measured?.uri === uri ? measured : null),
    [known, width, height, measured, uri],
  );
  const android = Platform.OS === "android";
  const [actual, setActual] = useState(false);
  // Android zoom relative to fit: ScrollView's maximumZoomScale pinch zoom is iOS-only.
  const [pinch, setPinch] = useState<LightboxView>({ zoom: 1, x: 0, y: 0 });
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<LightboxView | null>(null);
  const stageRef = useRef<View>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (known) return;
    let live = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (live) setMeasured({ uri, width, height });
      },
      () => {
        if (live) setUnmeasurable(uri);
      },
    );
    return () => {
      live = false;
    };
  }, [uri, known]);

  const stageWidth = stage?.width ?? viewport.width;
  const stageHeight = stage?.height ?? Math.max(200, viewport.height - 96);
  const fit = natural === null ? 1 : Math.min(stageWidth / natural.width, stageHeight / natural.height, 1);
  const zoomable = natural !== null && fit < 1;
  const current = view ?? { zoom: fit, x: 0, y: 0 };
  const scale = web ? current.zoom : android ? fit * pinch.zoom : actual ? 1 : fit;
  const shown = natural === null ? null : { width: natural.width * scale, height: natural.height * scale };
  const fitted =
    natural === null && unmeasurable === uri ? (
      <Image
        source={{ uri }}
        accessibilityLabel={title}
        resizeMode="contain"
        style={{ width: stageWidth, height: stageHeight }}
        onLoad={(e) => {
          // Native reports the decoded size as nativeEvent.source; react-native-web passes the
          // browser's load event, whose target is the decoded <img>.
          const event = e.nativeEvent as { source?: { width: number; height: number }; target?: { naturalWidth?: number; naturalHeight?: number } } | undefined;
          const w = event?.source?.width ?? event?.target?.naturalWidth ?? 0;
          const h = event?.source?.height ?? event?.target?.naturalHeight ?? 0;
          if (w > 0 && h > 0) setMeasured({ uri, width: w, height: h });
        }}
      />
    ) : null;

  const latest = useRef({ current, fit });
  useLayoutEffect(() => {
    latest.current = { current, fit };
  });

  useEffect(() => {
    const node = stageRef.current as unknown as StageNode | null;
    if (!web || natural === null || node === null) return;
    const fromCentre = (e: { clientX: number; clientY: number }) => {
      const r = node.getBoundingClientRect();
      return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
    };
    let drag: { px: number; py: number; x: number; y: number } | null = null;
    const onWheel = (e: WheelLike) => {
      e.preventDefault();
      const { current: now, fit: f } = latest.current;
      setView(zoomAt(now, wheelFactor(e.deltaY, e.ctrlKey, e.deltaMode), fromCentre(e), f));
    };
    const onDown = (e: PointerLike) => {
      if (e.button !== 0) return;
      moved.current = false;
      const { x, y } = latest.current.current;
      drag = { px: e.clientX, py: e.clientY, x, y };
    };
    const onMove = (e: PointerLike) => {
      if (drag === null) return;
      const dx = e.clientX - drag.px;
      const dy = e.clientY - drag.py;
      if (!moved.current && Math.hypot(dx, dy) < 4) return;
      moved.current = true;
      const { current: now, fit: f } = latest.current;
      if (now.zoom > f) setView({ zoom: now.zoom, x: drag.x + dx, y: drag.y + dy });
    };
    const onUp = () => {
      drag = null;
    };
    const noDrag = (e: { preventDefault(): void }) => e.preventDefault();
    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("pointerdown", onDown);
    node.addEventListener("pointermove", onMove);
    node.addEventListener("pointerup", onUp);
    node.addEventListener("pointerleave", onUp);
    node.addEventListener("dragstart", noDrag);
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("pointerdown", onDown);
      node.removeEventListener("pointermove", onMove);
      node.removeEventListener("pointerup", onUp);
      node.removeEventListener("pointerleave", onUp);
      node.removeEventListener("dragstart", noDrag);
    };
  }, [web, natural]);

  // A press that ended a drag is not a click.
  const closeFromStage = () => {
    if (!moved.current) onClose();
  };
  const toggleWeb = () => {
    if (moved.current || natural === null) return;
    setView(current.zoom > fit + 1e-3 ? null : zoomable ? { zoom: clampZoom(1, fit), x: 0, y: 0 } : view);
  };

  const touch = useRef({
    pinch,
    bounds: { width: 0, height: 0, stageWidth: 0, stageHeight: 0 },
    onClose,
    lastTap: 0,
    closeTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    gesture: { count: 0, dist: 1, cx: 0, cy: 0, zoom: 1, x: 0, y: 0, moved: false, maxTouches: 0, startedAt: 0 },
    lastMultiTouchAt: 0,
  });
  touch.current.pinch = pinch;
  touch.current.onClose = onClose;
  touch.current.bounds = {
    width: natural === null ? 0 : natural.width * fit,
    height: natural === null ? 0 : natural.height * fit,
    stageWidth,
    stageHeight,
  };
  useEffect(() => () => clearTimeout(touch.current.closeTimer), []);

  const responder = useRef(
    (() => {
      type Touch = { pageX: number; pageY: number };
      const clamp = (zoom: number, x: number, y: number): LightboxView => {
        const b = touch.current.bounds;
        const z = Math.max(1, Math.min(MAX_PINCH, zoom));
        const mx = Math.max(0, (b.width * z - b.stageWidth) / 2);
        const my = Math.max(0, (b.height * z - b.stageHeight) / 2);
        return { zoom: z, x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
      };
      const baseline = (touches: readonly Touch[]) => {
        const t = touch.current;
        const [a, b] = touches;
        const cx = b ? (a.pageX + b.pageX) / 2 : a.pageX;
        const cy = b ? (a.pageY + b.pageY) / 2 : a.pageY;
        const dist = b ? Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)) : 1;
        t.gesture = { ...t.gesture, count: touches.length, dist, cx, cy, zoom: t.pinch.zoom, x: t.pinch.x, y: t.pinch.y };
      };
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const g = touch.current.gesture;
          g.moved = false;
          g.maxTouches = e.nativeEvent.touches.length;
          g.startedAt = Date.now();
          baseline(e.nativeEvent.touches);
        },
        onPanResponderMove: (e) => {
          const touches = e.nativeEvent.touches;
          const g = touch.current.gesture;
          if (touches.length === 0) return;
          g.maxTouches = Math.max(g.maxTouches, touches.length);
          if (touches.length !== g.count) baseline(touches);
          const [a, b] = touches;
          if (b) {
            g.moved = true;
            const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
            const cx = (a.pageX + b.pageX) / 2;
            const cy = (a.pageY + b.pageY) / 2;
            setPinch(clamp((g.zoom * dist) / g.dist, g.x + cx - g.cx, g.y + cy - g.cy));
            return;
          }
          const dx = a.pageX - g.cx;
          const dy = a.pageY - g.cy;
          if (!g.moved && Math.hypot(dx, dy) < 6) return;
          g.moved = true;
          if (touch.current.pinch.zoom > 1) setPinch(clamp(g.zoom, g.x + dx, g.y + dy));
        },
        onPanResponderRelease: () => {
          const t = touch.current;
          const now = Date.now();
          // Without these guards, pinching on an Android device often closed the viewer as a tap.
          if (t.gesture.maxTouches > 1) {
            t.lastMultiTouchAt = now;
            clearTimeout(t.closeTimer);
            t.lastTap = 0;
            return;
          }
          if (t.gesture.moved || now - t.lastMultiTouchAt < PINCH_SETTLE_MS || now - t.gesture.startedAt > TAP_MAX_MS) return;
          if (now - t.lastTap < DOUBLE_TAP_MS) {
            clearTimeout(t.closeTimer);
            t.lastTap = 0;
            setPinch(t.pinch.zoom > 1.01 ? { zoom: 1, x: 0, y: 0 } : clamp(DOUBLE_TAP_ZOOM, 0, 0));
            return;
          }
          t.lastTap = now;
          t.closeTimer = setTimeout(() => {
            if (touch.current.pinch.zoom <= 1.01 && Date.now() - touch.current.lastMultiTouchAt > PINCH_SETTLE_MS) touch.current.onClose();
          }, DOUBLE_TAP_MS);
        },
      });
    })(),
  ).current;

  const hint = web
    ? `Scroll to zoom${current.zoom > fit ? " · drag to move" : ""}${zoomable ? " · click for 100%" : ""} · Esc to close`
    : android
      ? pinch.zoom > 1.01
        ? "Pinch to zoom · drag to move · double-tap to fit"
        : "Pinch or double-tap to zoom · tap to close"
      : zoomable
        ? actual
          ? "Tap to fit"
          : "Tap to zoom"
        : "";

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdrop}>
        {/* The modal covers the whole screen; keep the header and close button clear of the status
            bar, the camera, and a folded iPhone's vertical bar. */}
        <SafeAreaView style={styles.safe}>
          <View style={styles.header}>
            <Text numberOfLines={1} style={styles.title}>
              {title}
              {natural !== null ? `   ${natural.width} × ${natural.height}` : ""}
            </Text>
            {natural !== null ? <Text style={styles.percent}>{Math.round(scale * 100)}%</Text> : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={16} onPress={onClose} style={styles.close}>
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>
          {web ? (
            <View
              ref={stageRef}
              style={styles.webStage}
              onLayout={(e) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
            >
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={closeFromStage} style={StyleSheet.absoluteFill} />
              {shown !== null ? (
                <Pressable
                  accessibilityRole="imagebutton"
                  accessibilityLabel={title}
                  onPress={toggleWeb}
                  style={{
                    position: "absolute",
                    left: (stageWidth - shown.width) / 2 + current.x,
                    top: (stageHeight - shown.height) / 2 + current.y,
                    cursor: current.zoom > fit ? "grab" : zoomable ? "zoom-in" : "default",
                  } as never}
                >
                  <Image source={{ uri }} resizeMode="contain" style={shown} />
                </Pressable>
              ) : (
                // The fitted image fills the stage; let clicks through to the Close target under it.
                (fitted && <View pointerEvents="none">{fitted}</View>) ?? <Text style={[styles.percent, styles.loading]}>Loading…</Text>
              )}
            </View>
          ) : android ? (
            <View
              style={styles.androidStage}
              onLayout={(e) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
              {...responder.panHandlers}
            >
              {natural !== null ? (
                <View
                  style={{
                    position: "absolute",
                    left: (stageWidth - natural.width * fit) / 2,
                    top: (stageHeight - natural.height * fit) / 2,
                    transform: [{ translateX: pinch.x }, { translateY: pinch.y }, { scale: pinch.zoom }],
                  }}
                >
                  <Image source={{ uri }} resizeMode="contain" style={{ width: natural.width * fit, height: natural.height * fit }} />
                </View>
              ) : (
                <View pointerEvents="none">{fitted ?? <Text style={[styles.percent, styles.loading]}>Loading…</Text>}</View>
              )}
            </View>
          ) : (
            <ScrollView
              style={styles.stage}
              contentContainerStyle={{ minHeight: stageHeight, minWidth: stageWidth, alignItems: "center", justifyContent: "center" }}
              horizontal={actual}
              maximumZoomScale={4}
              centerContent
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={{ minHeight: stageHeight, minWidth: stageWidth }}
              >
                <ScrollView
                  contentContainerStyle={{ minHeight: stageHeight, justifyContent: "center", alignItems: "center" }}
                  scrollEnabled={actual}
                >
                  {shown !== null ? (
                    <Pressable
                      accessibilityRole="imagebutton"
                      accessibilityLabel={zoomable ? (actual ? "Fit to window" : "Show actual size") : title}
                      onPress={() => {
                        if (zoomable) setActual((value) => !value);
                      }}
                    >
                      <Image source={{ uri }} resizeMode="contain" style={shown} />
                    </Pressable>
                  ) : (
                    // Without a size there is nothing to zoom: as on web, taps go through to Close.
                    <View pointerEvents="none">{fitted ?? <Text style={styles.percent}>Loading…</Text>}</View>
                  )}
                </ScrollView>
              </Pressable>
            </ScrollView>
          )}
          <Text style={styles.hint}>{hint}</Text>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const MAX_PINCH = 6;
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MS = 280;
const TAP_MAX_MS = 250;
const PINCH_SETTLE_MS = 500;

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.94)" },
  safe: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  title: { flex: 1, color: "#f4f4f5", fontSize: 13, fontWeight: "600" },
  percent: { color: "#a1a1aa", fontSize: 12 },
  loading: { textAlign: "center", marginTop: 40 },
  close: { paddingHorizontal: 14, paddingVertical: 8 },
  closeText: { color: "#f4f4f5", fontSize: 24 },
  stage: { flex: 1 },
  androidStage: { flex: 1, overflow: "hidden" },
  webStage: { flex: 1, overflow: "hidden" },
  hint: { color: "#a1a1aa", fontSize: 12, textAlign: "center", paddingVertical: 8 },
});
