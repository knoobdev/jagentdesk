import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  PanResponder,
  Pressable,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { useTranslation } from "react-i18next";
import Svg, { Circle, Defs, Path, Pattern, Rect } from "react-native-svg";
import { Minus, Plus } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import type { Theme } from "@/styles/theme";
import { tint } from "./tint";
import { MoreCard, ProcessCard } from "./card";
import {
  fitViewport,
  layoutActivityTree,
  MAX_ZOOM,
  MIN_ZOOM,
  zoomAround,
  type ActivityLayout,
  type ActivityProcess,
  type ProcessStatus,
  type Viewport,
} from "./layout";
import { useWheelZoom } from "./use-wheel-zoom";

const ThemedPlus = withUnistyles(Plus, mutedIconColorMapping);
const ThemedMinus = withUnistyles(Minus, mutedIconColorMapping);

/** Spec 04 §27c: connector colour by the child's state. */
function statusStroke(
  theme: Theme,
  status: ProcessStatus,
): { stroke: string; strokeOpacity: number } {
  switch (status) {
    case "running":
      return { stroke: theme.colors.accent, strokeOpacity: 1 };
    case "done":
      // "Done" lines are the success colour, faded: they are history.
      return { stroke: theme.colors.statusSuccess, strokeOpacity: 0.5 };
    case "failed":
      return { stroke: theme.colors.statusDanger, strokeOpacity: 1 };
    default:
      return { stroke: theme.colors.foregroundMuted, strokeOpacity: 1 };
  }
}

const STATUSES: ProcessStatus[] = ["running", "done", "waiting", "failed"];

interface ConnectorColors {
  lines: Record<ProcessStatus, { stroke: string; strokeOpacity: number }>;
  portFill: string;
  grid: string;
  gridOpacity: number;
}

/**
 * The dot grid, connectors and ports in one SVG. It is themed as a whole: `withUnistyles`
 * wraps a component in a `display: contents` div on web, which is not valid inside `<svg>`.
 */
function ConnectorLayer({
  width,
  height,
  connectors,
  colors,
}: {
  width: number;
  height: number;
  connectors: ActivityLayout["connectors"];
  colors?: ConnectorColors;
}): ReactElement | null {
  if (!colors) return null;
  return (
    <Svg width={width} height={height}>
      <Defs>
        <Pattern id="activity-grid" width={20} height={20} patternUnits="userSpaceOnUse">
          <Circle cx={1} cy={1} r={1} fill={colors.grid} fillOpacity={colors.gridOpacity} />
        </Pattern>
      </Defs>
      <Rect x={0} y={0} width={width} height={height} fill="url(#activity-grid)" />
      {connectors.map((line) => (
        <Path
          key={line.key}
          d={line.path}
          {...colors.lines[line.status]}
          strokeWidth={1.5}
          fill="none"
        />
      ))}
      {connectors.flatMap((line) =>
        [
          { key: `${line.key}-from`, point: line.from },
          { key: `${line.key}-to`, point: line.to },
        ].map(({ key, point }) => (
          <Circle
            key={key}
            cx={point.x}
            cy={point.y}
            r={PORT_RADIUS}
            {...colors.lines[line.status]}
            fill={colors.portFill}
            strokeWidth={1.5}
          />
        )),
      )}
    </Svg>
  );
}

const ThemedConnectorLayer = withUnistyles(ConnectorLayer, (theme: Theme) => ({
  colors: {
    lines: {
      running: statusStroke(theme, "running"),
      done: statusStroke(theme, "done"),
      waiting: statusStroke(theme, "waiting"),
      failed: statusStroke(theme, "failed"),
    },
    portFill: theme.colors.surface0,
    grid: theme.colors.foregroundMuted,
    gridOpacity: theme.colorScheme === "dark" ? 0.22 : 0.18,
  },
}));

const PORT_RADIUS = 3;
/** The toolbar along the top and the legend along the bottom keep the tree clear of them. */
const TOOLBAR_SPACE = 40;
const LEGEND_SPACE = 28;
const DRAG_THRESHOLD = 4;
const BUTTON_ZOOM = 1.2;

interface Gesture {
  start: Viewport;
  /** Two-finger pinch: the distance it started at. */
  pinch: { distance: number } | null;
}

/**
 * The process tree as cards on a pannable, zoomable canvas (spec 04 §27c "Activity"): drag to
 * move, wheel or pinch to zoom between 50 and 200 %, "Fit" to frame the whole tree, a legend
 * along the bottom.
 */
export function ActivityCanvas({
  processes,
  progress,
  now,
  selectedPid,
  onSelect,
}: {
  processes: readonly ActivityProcess[];
  progress: number | null;
  now: number;
  selectedPid: number | null;
  onSelect: (pid: number) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const layout = useMemo(
    () => layoutActivityTree(processes, { expanded, rootProgress: progress !== null }),
    [expanded, processes, progress],
  );
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<Viewport>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  // Until the viewer moves the canvas, it keeps the whole tree framed as the tree grows.
  const followFit = useRef(true);
  const gesture = useRef<Gesture | null>(null);
  const canvasRef = useRef<View>(null);
  const centreRef = useRef({ x: 0, y: 0 });
  centreRef.current = { x: (size?.width ?? 0) / 2, y: (size?.height ?? 0) / 2 };

  const fit = useCallback(() => {
    if (!size) return;
    followFit.current = true;
    setView(framedView(layout, size));
  }, [layout, size]);

  useEffect(() => {
    if (followFit.current && size) setView(framedView(layout, size));
  }, [layout, size]);

  const zoomBy = useCallback(
    (factor: number, focus?: { x: number; y: number }) => {
      followFit.current = false;
      const current = viewRef.current;
      const center = focus ?? { x: (size?.width ?? 0) / 2, y: (size?.height ?? 0) / 2 };
      setView(zoomAround(current, factor, center));
    },
    [size],
  );
  useWheelZoom({ target: canvasRef, onZoom: zoomBy });

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (event, state) =>
          event.nativeEvent.touches.length >= 2 ||
          Math.abs(state.dx) + Math.abs(state.dy) > DRAG_THRESHOLD,
        onPanResponderGrant: (event) => {
          followFit.current = false;
          gesture.current = { start: viewRef.current, pinch: pinchOf(event) };
        },
        onPanResponderMove: (event, state) => {
          const active = gesture.current;
          if (!active) return;
          const pinch = pinchOf(event);
          if (pinch && active.pinch) {
            const factor = pinch.distance / active.pinch.distance;
            setView(zoomAround(active.start, factor, centreRef.current));
            return;
          }
          if (pinch && !active.pinch) {
            gesture.current = { start: viewRef.current, pinch };
            return;
          }
          setView({ ...active.start, x: active.start.x + state.dx, y: active.start.y + state.dy });
        },
        onPanResponderRelease: () => {
          gesture.current = null;
        },
        onPanResponderTerminate: () => {
          gesture.current = null;
        },
      }),
    [],
  );

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) setSize({ width, height });
  }, []);
  const expand = useCallback(
    (pid: number) => setExpanded((previous) => new Set([...previous, pid])),
    [],
  );
  const zoomIn = useCallback(() => zoomBy(BUTTON_ZOOM), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / BUTTON_ZOOM), [zoomBy]);

  const contentStyle = useMemo(
    () => ({
      width: layout.width,
      height: layout.height,
      transform: [{ translateX: view.x }, { translateY: view.y }, { scale: view.scale }],
    }),
    [layout.height, layout.width, view],
  );

  return (
    <View
      ref={canvasRef}
      style={styles.canvas}
      onLayout={onLayout}
      accessibilityLabel={t("message.backgroundWork.activity.canvasLabel")}
      testID="activity-canvas"
      {...responder.panHandlers}
    >
      <View style={[styles.content, contentStyle]} testID="activity-canvas-content">
        <View style={styles.svg} pointerEvents="none">
          <ThemedConnectorLayer
            width={layout.width}
            height={layout.height}
            connectors={layout.connectors}
          />
        </View>
        {layout.cards.map((card) =>
          card.kind === "process" ? (
            <ProcessCard
              key={card.key}
              card={card}
              now={now}
              progress={card.isRoot ? progress : null}
              selected={card.process.pid === selectedPid}
              onSelect={onSelect}
            />
          ) : (
            <MoreCard key={card.key} card={card} onExpand={expand} />
          ),
        )}
      </View>
      <View style={styles.toolbar} pointerEvents="box-none">
        <CanvasButton
          label={t("message.backgroundWork.activity.zoomOut")}
          onPress={zoomOut}
          disabled={view.scale <= MIN_ZOOM + 0.001}
        >
          <ThemedMinus size={14} />
        </CanvasButton>
        <Text style={styles.zoomText} testID="activity-zoom">
          {Math.round(view.scale * 100)}%
        </Text>
        <CanvasButton
          label={t("message.backgroundWork.activity.zoomIn")}
          onPress={zoomIn}
          disabled={view.scale >= MAX_ZOOM - 0.001}
        >
          <ThemedPlus size={14} />
        </CanvasButton>
        <Pressable
          onPress={fit}
          accessibilityRole="button"
          style={fitButtonStyle}
          testID="activity-fit"
        >
          <Text style={styles.fitText}>{t("message.backgroundWork.activity.fit")}</Text>
        </Pressable>
      </View>
      <Legend />
    </View>
  );
}

function CanvasButton({
  label,
  onPress,
  disabled,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  children: ReactElement;
}): ReactElement {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={disabled ? disabledIconButtonStyle : iconButtonStyle}
    >
      {children}
    </Pressable>
  );
}

function iconButtonStyle({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) {
  return [styles.iconButton, (hovered || pressed) && styles.buttonActive];
}
function disabledIconButtonStyle() {
  return [styles.iconButton, styles.buttonDisabled];
}
function fitButtonStyle({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) {
  return [styles.fitButton, (hovered || pressed) && styles.buttonActive];
}

/** Running · Done · Waiting · Failed with their line colours (spec 04 §27c "Chú giải"). */
function Legend(): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.legend} pointerEvents="none">
      {/* A backdrop of the canvas colour keeps it legible over cards panned beneath it. */}
      <View style={styles.legendPill} testID="activity-legend">
        {STATUSES.map((status) => (
          <View key={status} style={styles.legendItem}>
            <View style={styles.legendSwatch(status)} />
            <Text style={styles.legendText}>
              {t(`message.backgroundWork.activity.status.${status}`)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function framedView(
  content: { width: number; height: number },
  size: { width: number; height: number },
): Viewport {
  const framed = fitViewport(content, {
    width: size.width,
    height: Math.max(1, size.height - TOOLBAR_SPACE - LEGEND_SPACE),
  });
  return { ...framed, y: framed.y + TOOLBAR_SPACE };
}

/**
 * Two fingers: their distance, in page coordinates. Touch locations are relative to whatever
 * card each finger is on, so the zoom centres on the canvas rather than between the fingers.
 */
function pinchOf(event: GestureResponderEvent): { distance: number } | null {
  const touches = event.nativeEvent.touches;
  if (touches.length < 2) return null;
  const [a, b] = touches;
  return { distance: Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)) };
}

const styles = StyleSheet.create((theme) => ({
  canvas: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
    position: "relative",
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  content: {
    position: "absolute",
    left: 0,
    top: 0,
    transformOrigin: "0 0",
  },
  svg: { position: "absolute", left: 0, top: 0 },
  toolbar: {
    position: "absolute",
    top: theme.spacing[2],
    right: theme.spacing[2],
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 2,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  iconButton: {
    width: 26,
    height: 26,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonActive: { backgroundColor: theme.colors.surface2 },
  buttonDisabled: { opacity: 0.4 },
  zoomText: {
    minWidth: 38,
    textAlign: "center",
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  fitButton: {
    height: 26,
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  fitText: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  legend: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: theme.spacing[2],
    alignItems: "center",
  },
  legendPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[4],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface0,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendSwatch: (status: ProcessStatus) => ({
    width: 14,
    height: 2,
    borderRadius: 1,
    backgroundColor:
      status === "done"
        ? tint(theme.colors.statusSuccess, 0.5)
        : statusStroke(theme, status).stroke,
  }),
  legendText: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
}));
