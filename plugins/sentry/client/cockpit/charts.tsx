import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  inlineUnistylesStyle,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { formatAxisTime, formatCount, formatDateTime, keyed, niceMax } from "./model";
import type { SpanSeries, StatBucket } from "./types";
import { CATEGORICAL } from "./ui";

// Charts drawn with react-native-svg, like the SigNoz cockpit: no chart library. Series hues are
// Sentry's chart palette; grid, axis text and surfaces come from the theme through `withUnistyles`
// on the whole SVG (the wrapper is not valid inside `<svg>` on web).

interface ChartChrome {
  grid: string;
  axisText: string;
  crosshair: string;
  muted: string;
}

function chartChrome(theme: Theme): { chrome: ChartChrome } {
  return {
    chrome: {
      grid: theme.colors.border,
      axisText: theme.colors.foregroundMuted,
      crosshair: theme.colors.foregroundMuted,
      muted: theme.colors.foregroundExtraMuted,
    },
  };
}

export function seriesColor(index: number, override?: string | null): string {
  return override ?? CATEGORICAL[index % CATEGORICAL.length];
}

const AXIS_LEFT = 44;
const AXIS_BOTTOM = 22;
const TOP_PAD = 10;
const RIGHT_PAD = 8;

export function useWidth(): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(Math.floor(event.nativeEvent.layout.width)),
    [],
  );
  return [width, onLayout];
}

function NoData() {
  const { t } = useTranslation();
  return (
    <View style={styles.noData}>
      <Text style={styles.noDataText}>{t("sentryCockpit.chart.noData")}</Text>
    </View>
  );
}

/** Turns `[t, count]` buckets into one series. */
export function bucketsToSeries(label: string, stats: readonly StatBucket[]): SpanSeries {
  return { label, points: stats.map(([t_ms, v]) => ({ t_ms, v })) };
}

// ── time series ─────────────────────────────────────────────────────────

export type TimeSeriesVariant = "line" | "area" | "bar" | "stacked";

export interface TimeSeriesProps {
  series: readonly SpanSeries[];
  /** Formats y values (axis, tooltip). Defaults to Sentry's compact counts. */
  format?: (value: number) => string;
  height?: number;
  variant?: TimeSeriesVariant;
  /** Fixed hue per series index (e.g. Sentry's purple for events). */
  colors?: readonly (string | null)[];
  legend?: boolean;
  domain?: { start_ms: number; end_ms: number };
  testID?: string;
}

interface Geometry {
  width: number;
  height: number;
  plotW: number;
  plotH: number;
  minT: number;
  maxT: number;
  top: number;
  times: number[];
}

function unionTimes(series: readonly SpanSeries[]): number[] {
  const set = new Set<number>();
  for (const entry of series) for (const point of entry.points) set.add(point.t_ms);
  return [...set].sort((a, b) => a - b);
}

function valueAt(entry: SpanSeries, time: number): number {
  return Math.max(0, entry.points.find((point) => point.t_ms === time)?.v ?? 0);
}

function useGeometry(
  series: readonly SpanSeries[],
  width: number,
  height: number,
  variant: TimeSeriesVariant,
  domain?: { start_ms: number; end_ms: number },
): Geometry | null {
  return useMemo(() => {
    const times = unionTimes(series);
    if (times.length === 0 || width <= AXIS_LEFT + 20) return null;
    let peak = 0;
    if (variant === "stacked") {
      for (const time of times) {
        let total = 0;
        for (const entry of series) total += valueAt(entry, time);
        peak = Math.max(peak, total);
      }
    } else
      for (const entry of series)
        for (const point of entry.points) peak = Math.max(peak, point.v ?? 0);
    const minT = domain ? Math.min(domain.start_ms, times[0]) : times[0];
    const maxT = domain
      ? Math.max(domain.end_ms, times[times.length - 1])
      : times[times.length - 1];
    return {
      width,
      height,
      plotW: width - AXIS_LEFT - RIGHT_PAD,
      plotH: height - AXIS_BOTTOM - TOP_PAD,
      minT,
      maxT: maxT === minT ? minT + 60_000 : maxT,
      top: niceMax(peak),
      times,
    };
  }, [domain, height, series, variant, width]);
}

function xOf(geo: Geometry, t: number): number {
  return AXIS_LEFT + ((t - geo.minT) / (geo.maxT - geo.minT)) * geo.plotW;
}

function yOf(geo: Geometry, v: number): number {
  return TOP_PAD + geo.plotH - (Math.max(0, v) / geo.top) * geo.plotH;
}

function tickAnchor(index: number, count: number): "start" | "end" | "middle" {
  if (index === 0) return "start";
  return index === count - 1 ? "end" : "middle";
}

function TimeSeriesSvg({
  geo,
  series,
  format,
  variant,
  colors,
  hoverT,
  chrome,
}: {
  geo: Geometry;
  series: readonly SpanSeries[];
  format: (value: number) => string;
  variant: TimeSeriesVariant;
  colors?: readonly (string | null)[];
  hoverT: number | null;
  chrome?: ChartChrome;
}): ReactElement | null {
  if (!chrome) return null;
  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((fraction) => fraction * geo.top);
  const spanT = geo.maxT - geo.minT;
  const ticksX = [0, 0.25, 0.5, 0.75, 1].map((fraction) => geo.minT + fraction * spanT);
  const pick = (index: number) => seriesColor(index, colors?.[index]);
  const slotW = geo.times.length > 1 ? geo.plotW / geo.times.length : geo.plotW / 4;
  const barW = Math.max(1, Math.min(24, slotW * 0.8));
  const keyedSeries = keyed(series, (entry) => entry.label);
  const bottom = TOP_PAD + geo.plotH;
  return (
    <Svg width={geo.width} height={geo.height}>
      {ticksY.map((tick, index) => (
        <G key={`y-${tick}`}>
          <Line
            x1={AXIS_LEFT}
            x2={geo.width - RIGHT_PAD}
            y1={yOf(geo, tick)}
            y2={yOf(geo, tick)}
            stroke={chrome.grid}
            strokeWidth={1}
            strokeDasharray={index === 0 ? undefined : "4,4"}
          />
          <SvgText
            x={AXIS_LEFT - 8}
            y={yOf(geo, tick) + 4}
            fontSize={11}
            fill={chrome.axisText}
            textAnchor="end"
          >
            {format(tick)}
          </SvgText>
        </G>
      ))}
      {ticksX.map((tick, index) => (
        <SvgText
          key={`x-${tick}`}
          x={xOf(geo, tick)}
          y={geo.height - 5}
          fontSize={11}
          fill={chrome.axisText}
          textAnchor={tickAnchor(index, ticksX.length)}
        >
          {formatAxisTime(tick, spanT)}
        </SvgText>
      ))}
      {variant === "stacked"
        ? geo.times.map((time) => {
            let base = 0;
            return (
              <G key={`stack-${time}`}>
                {keyedSeries.map(({ item: entry, key, index }) => {
                  const value = valueAt(entry, time);
                  if (value === 0) return null;
                  const y0 = yOf(geo, base);
                  base += value;
                  const y1 = yOf(geo, base);
                  return (
                    <Rect
                      key={key}
                      x={Math.max(AXIS_LEFT + 1, xOf(geo, time) - barW / 2)}
                      y={y1}
                      width={barW}
                      height={Math.max(0.5, y0 - y1)}
                      fill={pick(index)}
                    />
                  );
                })}
              </G>
            );
          })
        : null}
      {variant === "bar"
        ? keyedSeries.map(({ item: entry, key, index }) =>
            entry.points.map((point) =>
              point.v === null || point.v <= 0 ? null : (
                <Rect
                  key={`${key}-${point.t_ms}`}
                  x={Math.max(
                    AXIS_LEFT + 1,
                    xOf(geo, point.t_ms) - barW / 2 + index * (barW / series.length),
                  )}
                  y={yOf(geo, point.v)}
                  width={Math.max(1, barW / Math.max(1, series.length) - 1)}
                  height={Math.max(0, bottom - yOf(geo, point.v))}
                  rx={1}
                  fill={pick(index)}
                />
              ),
            ),
          )
        : null}
      {variant === "line" || variant === "area"
        ? keyedSeries.map(({ item: entry, key, index }) => {
            const points = entry.points.filter(
              (point) => point.v !== null && Number.isFinite(point.v),
            );
            if (points.length === 0) return null;
            if (points.length === 1) {
              return (
                <Circle
                  key={key}
                  cx={xOf(geo, points[0].t_ms)}
                  cy={yOf(geo, points[0].v ?? 0)}
                  r={3}
                  fill={pick(index)}
                />
              );
            }
            const coords = points.map(
              (point) => `${xOf(geo, point.t_ms).toFixed(1)},${yOf(geo, point.v ?? 0).toFixed(1)}`,
            );
            return (
              <G key={key}>
                {variant === "area" ? (
                  <Path
                    d={`M ${xOf(geo, points[0].t_ms).toFixed(1)},${bottom} L ${coords.join(" L ")} L ${xOf(geo, points[points.length - 1].t_ms).toFixed(1)},${bottom} Z`}
                    fill={pick(index)}
                    fillOpacity={0.25}
                  />
                ) : null}
                <Polyline
                  points={coords.join(" ")}
                  fill="none"
                  stroke={pick(index)}
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                />
              </G>
            );
          })
        : null}
      {hoverT !== null ? (
        <Line
          x1={xOf(geo, hoverT)}
          x2={xOf(geo, hoverT)}
          y1={TOP_PAD}
          y2={bottom}
          stroke={chrome.crosshair}
          strokeWidth={1}
          strokeDasharray="3,3"
        />
      ) : null}
    </Svg>
  );
}
const ThemedTimeSeriesSvg = withUnistyles(TimeSeriesSvg, chartChrome);

function Swatch({ color }: { color: string }) {
  return (
    <Svg width={10} height={10}>
      <Rect x={1} y={1} width={8} height={8} rx={2} fill={color} />
    </Svg>
  );
}

function nearestTime(geo: Geometry, x: number): number | null {
  if (geo.times.length === 0) return null;
  const t = geo.minT + ((x - AXIS_LEFT) / geo.plotW) * (geo.maxT - geo.minT);
  let best = geo.times[0];
  for (const time of geo.times) if (Math.abs(time - t) < Math.abs(best - t)) best = time;
  return best;
}

function eventX(event: { nativeEvent: unknown }): number | null {
  const native = event.nativeEvent as { locationX?: number; offsetX?: number };
  const x = native.locationX ?? native.offsetX ?? null;
  return x === null ? null : x + AXIS_LEFT;
}

function Tooltip({
  geo,
  hoverT,
  series,
  format,
  colors,
}: {
  geo: Geometry;
  hoverT: number;
  series: readonly SpanSeries[];
  format: (value: number) => string;
  colors?: readonly (string | null)[];
}) {
  const rows = keyed(series, (entry) => entry.label)
    .map(({ item: entry, key, index }) => ({
      key,
      label: entry.label,
      color: seriesColor(index, colors?.[index]),
      value: entry.points.find((point) => point.t_ms === hoverT)?.v ?? null,
    }))
    .filter((row) => row.value !== null)
    .slice(0, 10);
  const x = xOf(geo, hoverT);
  const onLeft = x > geo.width / 2;
  const position = inlineUnistylesStyle(onLeft ? { right: geo.width - x + 10 } : { left: x + 10 });
  return (
    <View style={[styles.tooltip, position]} pointerEvents="none" testID="sentry-chart-tooltip">
      <Text style={styles.tooltipTime}>{formatDateTime(hoverT, false)}</Text>
      {rows.map((row) => (
        <View key={row.key} style={styles.tooltipRow}>
          <Swatch color={row.color} />
          <Text style={styles.tooltipLabel} numberOfLines={1}>
            {row.label}
          </Text>
          <Text style={styles.tooltipValue}>{format(row.value ?? 0)}</Text>
        </View>
      ))}
    </View>
  );
}

/** Legend chips under a chart: a swatch and the series name. */
export function SeriesLegend({
  series,
  colors,
}: {
  series: readonly SpanSeries[];
  colors?: readonly (string | null)[];
}) {
  return (
    <View style={styles.legend}>
      {keyed(series.slice(0, 12), (entry) => entry.label).map(({ item: entry, key, index }) => (
        <View key={key} style={styles.legendChip}>
          <Swatch color={seriesColor(index, colors?.[index])} />
          <Text style={styles.legendText} numberOfLines={1}>
            {entry.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * A time-series chart with gridlines, axes, a legend and a crosshair tooltip that follows the
 * pointer on web and the finger on touch.
 */
export function TimeSeriesChart({
  series,
  format = formatCount,
  height = 180,
  variant = "line",
  colors,
  legend = true,
  domain,
  testID,
}: TimeSeriesProps) {
  const [width, onLayout] = useWidth();
  const [hoverT, setHoverT] = useState<number | null>(null);
  const empty = series.every((entry) => entry.points.every((point) => !point.v));
  const geo = useGeometry(series, width, height, variant, domain);
  const boxStyle = useMemo(() => inlineUnistylesStyle({ height }), [height]);
  const track = useCallback(
    (event: { nativeEvent: unknown }) => {
      const x = eventX(event);
      if (geo && x !== null) setHoverT(nearestTime(geo, x));
    },
    [geo],
  );
  const clear = useCallback(() => setHoverT(null), []);
  let plot: ReactElement | null = null;
  if (empty) plot = <NoData />;
  else if (geo) {
    plot = (
      <>
        <ThemedTimeSeriesSvg
          geo={geo}
          series={series}
          format={format}
          variant={variant}
          colors={colors}
          hoverT={hoverT}
        />
        <Pressable
          style={styles.overlay}
          onPressIn={track}
          onPressOut={clear}
          onHoverOut={clear}
          onPointerMove={track}
          accessibilityLabel={series.map((entry) => entry.label).join(", ")}
        />
        {hoverT !== null ? (
          <Tooltip geo={geo} hoverT={hoverT} series={series} format={format} colors={colors} />
        ) : null}
      </>
    );
  }
  return (
    <View testID={testID}>
      <View style={boxStyle} onLayout={onLayout}>
        {plot}
      </View>
      {legend && !empty ? <SeriesLegend series={series} colors={colors} /> : null}
    </View>
  );
}

// ── issue stream trend ──────────────────────────────────────────────────

function MiniBarsSvg({
  stats,
  width,
  height,
  color,
  chrome,
}: {
  stats: readonly StatBucket[];
  width: number;
  height: number;
  color: string;
  chrome?: ChartChrome;
}): ReactElement | null {
  if (!chrome) return null;
  let max = 0;
  for (const [, count] of stats) max = Math.max(max, count);
  const slot = width / Math.max(1, stats.length);
  const barW = Math.max(1, slot - 1);
  return (
    <Svg width={width} height={height}>
      <Line
        x1={0}
        x2={width}
        y1={height - 0.5}
        y2={height - 0.5}
        stroke={chrome.grid}
        strokeWidth={1}
      />
      {stats.map(([time, count], index) => {
        if (count <= 0 || max <= 0) return null;
        const h = Math.max(1.5, (count / max) * (height - 2));
        return (
          <Rect
            key={time}
            x={index * slot}
            y={height - 1 - h}
            width={barW}
            height={h}
            rx={0.5}
            fill={color}
          />
        );
      })}
    </Svg>
  );
}
const ThemedMiniBars = withUnistyles(MiniBarsSvg, chartChrome);

/** Sentry's `GroupStatusChart`: the stream row's bar histogram, no axes. */
export function MiniBars({
  stats,
  height = 32,
  color = CATEGORICAL[0],
  testID,
}: {
  stats: readonly StatBucket[];
  height?: number;
  color?: string;
  testID?: string;
}) {
  const [width, onLayout] = useWidth();
  return (
    <View style={styles.mini} onLayout={onLayout} testID={testID}>
      {width > 0 ? (
        <ThemedMiniBars stats={stats} width={width} height={height} color={color} />
      ) : null}
    </View>
  );
}

// ── segmented distribution bar (tags) ───────────────────────────────────

function SegmentsSvg({
  segments,
  width,
  height,
  chrome,
}: {
  segments: readonly { key: string; share: number; color: string | null }[];
  width: number;
  height: number;
  chrome?: ChartChrome;
}): ReactElement | null {
  if (!chrome) return null;
  let x = 0;
  return (
    <Svg width={width} height={height}>
      <Rect x={0} y={0} width={width} height={height} rx={3} fill={chrome.grid} />
      {segments.map((segment) => {
        const w = Math.max(0, segment.share * width);
        const rect = (
          <Rect
            key={segment.key}
            x={x}
            y={0}
            width={Math.max(0, w - 1)}
            height={height}
            fill={segment.color ?? chrome.muted}
          />
        );
        x += w;
        return rect;
      })}
    </Svg>
  );
}
const ThemedSegments = withUnistyles(SegmentsSvg, chartChrome);

/** One horizontal bar split by share, Sentry's tag distribution meter. */
export function DistributionBar({
  segments,
  height = 8,
}: {
  segments: readonly { key: string; share: number; color: string | null }[];
  height?: number;
}) {
  const [width, onLayout] = useWidth();
  return (
    <View onLayout={onLayout} style={styles.segments}>
      {width > 0 ? <ThemedSegments segments={segments} width={width} height={height} /> : null}
    </View>
  );
}

/** A thin horizontal meter (adoption, crash-free) in a table cell. */
export function Meter({ value, color }: { value: number | null; color: string }) {
  const [width, onLayout] = useWidth();
  const share = value === null ? 0 : Math.max(0, Math.min(1, value / 100));
  return (
    <View onLayout={onLayout} style={styles.meter}>
      {width > 0 ? (
        <ThemedSegments segments={[{ key: "value", share, color }]} width={width} height={6} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  legend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[3],
    marginTop: theme.spacing[2],
  },
  legendChip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 260 },
  legendText: { fontSize: 12, color: theme.colors.foregroundMuted },
  overlay: { position: "absolute", left: AXIS_LEFT, top: 0, right: RIGHT_PAD, bottom: AXIS_BOTTOM },
  tooltip: {
    position: "absolute",
    top: TOP_PAD,
    minWidth: 160,
    maxWidth: 300,
    padding: theme.spacing[2],
    gap: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.md,
  },
  tooltipTime: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  tooltipRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  tooltipLabel: { flex: 1, fontSize: 12, color: theme.colors.foregroundMuted },
  tooltipValue: { fontSize: 12, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  noData: { flex: 1, minHeight: 60, alignItems: "center", justifyContent: "center" },
  noDataText: { fontSize: 13, color: theme.colors.foregroundMuted },
  mini: { flex: 1, height: 32, justifyContent: "flex-end" },
  segments: { flex: 1, height: 8 },
  meter: { flex: 1, height: 6 },
}));
