import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozSeries } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import {
  formatAxisTime,
  formatAxisValue,
  formatDateTime,
  formatUnitValue,
  keyed,
  niceMax,
  seriesBounds,
  seriesStats,
} from "./model";

// Charts drawn with react-native-svg, like Insights and the activity graph: no chart library.
// Colours come from the theme's terminal palette (the app's categorical hues) through
// `withUnistyles` on the whole SVG, because the wrapper is not valid inside `<svg>` on web.

export interface ChartColors {
  series: string[];
  danger: string;
  warning: string;
  info: string;
  muted: string;
  grid: string;
  axisText: string;
  surface: string;
  crosshair: string;
}

function chartColors(theme: Theme): { colors: ChartColors } {
  const t = theme.colors.terminal;
  return {
    colors: {
      series: [t.blue, t.magenta, t.green, t.cyan, t.yellow, t.brightBlue, t.brightMagenta, t.red],
      danger: theme.colors.statusDanger,
      warning: theme.colors.statusWarning,
      info: t.blue,
      muted: theme.colors.foregroundExtraMuted,
      grid: theme.colors.border,
      axisText: theme.colors.foregroundMuted,
      surface: theme.colors.surface1,
      crosshair: theme.colors.foregroundMuted,
    },
  };
}

/** A series colour: a categorical slot, or a meaning (severity, status). */
export type SeriesTone = number | "danger" | "warning" | "info" | "muted";

export function toneColor(colors: ChartColors, tone: SeriesTone): string {
  if (typeof tone === "number") return colors.series[tone % colors.series.length];
  return colors[tone];
}

export function seriesColor(colors: ChartColors, index: number): string {
  return colors.series[index % colors.series.length];
}

const AXIS_LEFT = 64;
const AXIS_BOTTOM = 22;
const TOP_PAD = 10;
const RIGHT_PAD = 8;

function useWidth(): [number, (event: LayoutChangeEvent) => void] {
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
      <Text style={styles.noDataText}>{t("signozCockpit.chart.noData")}</Text>
    </View>
  );
}

// ── time series ─────────────────────────────────────────────────────────

export type TimeSeriesVariant = "line" | "bar" | "stacked";

interface TimeSeriesProps {
  series: readonly SignozSeries[];
  unit: string;
  height?: number;
  variant?: TimeSeriesVariant;
  /** Pin series to colours (severity, errors); defaults to categorical slots. */
  colorFor?: (series: SignozSeries, index: number) => SeriesTone;
  /** "inline": SigNoz-style chips under the chart; "stats": rows with avg/max/last; "none". */
  legend?: "inline" | "stats" | "none";
  /** The query window, so a sparse series still spans the whole axis. */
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

function seriesLabel(entry: SignozSeries): string {
  return entry.label || entry.aggregation.toString();
}

/** Every timestamp across the series, sorted — the bars' and the crosshair's x positions. */
function unionTimes(series: readonly SignozSeries[]): number[] {
  const set = new Set<number>();
  for (const entry of series) for (const point of entry.points) set.add(point.t_ms);
  return [...set].sort((a, b) => a - b);
}

function stackedMax(series: readonly SignozSeries[], times: number[]): number {
  let max = 0;
  for (const time of times) {
    let total = 0;
    for (const entry of series)
      total += Math.max(0, entry.points.find((p) => p.t_ms === time)?.v ?? 0);
    max = Math.max(max, total);
  }
  return max;
}

function useGeometry(
  series: readonly SignozSeries[],
  width: number,
  height: number,
  variant: TimeSeriesVariant,
  domain?: { start_ms: number; end_ms: number },
): Geometry | null {
  return useMemo(() => {
    const bounds = seriesBounds(series);
    if (!bounds || width <= AXIS_LEFT + 20) return null;
    const times = unionTimes(series);
    const minT = domain ? Math.min(domain.start_ms, bounds.minT) : bounds.minT;
    const maxT = domain ? Math.max(domain.end_ms, bounds.maxT) : bounds.maxT;
    const peak = variant === "stacked" ? stackedMax(series, times) : bounds.maxV;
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
  unit,
  variant,
  colorFor,
  hoverT,
  colors,
}: {
  geo: Geometry;
  series: readonly SignozSeries[];
  unit: string;
  variant: TimeSeriesVariant;
  colorFor?: TimeSeriesProps["colorFor"];
  hoverT: number | null;
  colors?: ChartColors;
}): ReactElement | null {
  if (!colors) return null;
  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((fraction) => fraction * geo.top);
  const spanT = geo.maxT - geo.minT;
  const ticksX = [0, 0.25, 0.5, 0.75, 1].map((fraction) => geo.minT + fraction * spanT);
  const pick = (entry: SignozSeries, index: number) =>
    toneColor(colors, colorFor ? colorFor(entry, index) : index);
  const slotW = geo.times.length > 1 ? geo.plotW / geo.times.length : geo.plotW / 4;
  const barW = Math.max(1, Math.min(18, slotW * 0.7));
  const keyedSeries = keyed(series, seriesLabel);
  const bottom = TOP_PAD + geo.plotH;
  return (
    <Svg width={geo.width} height={geo.height}>
      {ticksY.map((tick) => (
        <G key={`y-${tick}`}>
          <Line
            x1={AXIS_LEFT}
            x2={geo.width - RIGHT_PAD}
            y1={yOf(geo, tick)}
            y2={yOf(geo, tick)}
            stroke={colors.grid}
            strokeWidth={1}
          />
          <SvgText
            x={AXIS_LEFT - 8}
            y={yOf(geo, tick) + 4}
            fontSize={11}
            fill={colors.axisText}
            textAnchor="end"
          >
            {formatAxisValue(tick, unit)}
          </SvgText>
        </G>
      ))}
      {ticksX.map((tick, index) => (
        <G key={`x-${tick}`}>
          <Line
            x1={xOf(geo, tick)}
            x2={xOf(geo, tick)}
            y1={TOP_PAD}
            y2={bottom}
            stroke={colors.grid}
            strokeWidth={1}
          />
          <SvgText
            x={xOf(geo, tick)}
            y={geo.height - 5}
            fontSize={11}
            fill={colors.axisText}
            textAnchor={tickAnchor(index, ticksX.length)}
          >
            {formatAxisTime(tick, spanT)}
          </SvgText>
        </G>
      ))}
      {variant === "stacked"
        ? geo.times.map((time) => {
            let base = 0;
            return (
              <G key={`stack-${time}`}>
                {keyedSeries.map(({ item: entry, key, index }) => {
                  const value = Math.max(0, entry.points.find((p) => p.t_ms === time)?.v ?? 0);
                  if (value === 0) return null;
                  const y0 = yOf(geo, base);
                  base += value;
                  const y1 = yOf(geo, base);
                  return (
                    <Rect
                      key={key}
                      x={xOf(geo, time) - barW / 2}
                      y={y1}
                      width={barW}
                      height={Math.max(0.5, y0 - y1)}
                      fill={pick(entry, index)}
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
              point.v === null ? null : (
                <Rect
                  key={`${key}-${point.t_ms}`}
                  x={xOf(geo, point.t_ms) - barW / 2 + index * (barW / series.length)}
                  y={yOf(geo, point.v)}
                  width={Math.max(1, barW / Math.max(1, series.length))}
                  height={Math.max(0, bottom - yOf(geo, point.v))}
                  fill={pick(entry, index)}
                />
              ),
            ),
          )
        : null}
      {variant === "line"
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
                  fill={pick(entry, index)}
                />
              );
            }
            return (
              <Polyline
                key={key}
                points={points
                  .map(
                    (point) =>
                      `${xOf(geo, point.t_ms).toFixed(1)},${yOf(geo, point.v ?? 0).toFixed(1)}`,
                  )
                  .join(" ")}
                fill="none"
                stroke={pick(entry, index)}
                strokeWidth={1.75}
                strokeLinejoin="round"
              />
            );
          })
        : null}
      {hoverT !== null ? (
        <Line
          x1={xOf(geo, hoverT)}
          x2={xOf(geo, hoverT)}
          y1={TOP_PAD}
          y2={bottom}
          stroke={colors.crosshair}
          strokeWidth={1}
          strokeDasharray="3,3"
        />
      ) : null}
    </Svg>
  );
}

const ThemedTimeSeriesSvg = withUnistyles(TimeSeriesSvg, chartColors);

function LegendDot({ tone, colors }: { tone: SeriesTone; colors?: ChartColors }) {
  if (!colors) return null;
  return (
    <Svg width={10} height={10}>
      <Rect x={1} y={1} width={8} height={8} rx={2} fill={toneColor(colors, tone)} />
    </Svg>
  );
}
export const ThemedLegendDot = withUnistyles(LegendDot, chartColors);

/** Legend: SigNoz-style chips, or rows with each series' average, maximum and last value. */
export function SeriesLegend({
  series,
  unit,
  colorFor,
  mode,
}: {
  series: readonly SignozSeries[];
  unit: string;
  colorFor?: TimeSeriesProps["colorFor"];
  mode: "inline" | "stats";
}) {
  const { t } = useTranslation();
  const entries = keyed(series.slice(0, 20), seriesLabel);
  if (mode === "inline") {
    return (
      <View style={styles.legendInline}>
        {entries.map(({ item: entry, key, index }) => (
          <View key={key} style={styles.legendChip}>
            <ThemedLegendDot tone={colorFor ? colorFor(entry, index) : index} />
            <Text style={styles.legendChipText} numberOfLines={1}>
              {seriesLabel(entry)}
            </Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.legend}>
      {entries.map(({ item: entry, key, index }) => {
        const stats = seriesStats(entry);
        return (
          <View key={key} style={styles.legendRow}>
            <ThemedLegendDot tone={colorFor ? colorFor(entry, index) : index} />
            <Text style={styles.legendLabel} numberOfLines={1}>
              {seriesLabel(entry)}
            </Text>
            <Text style={styles.legendValue}>
              {t("signozCockpit.chart.legend", {
                avg: formatUnitValue(stats.avg, unit),
                max: formatUnitValue(stats.max, unit),
                last: formatUnitValue(stats.last, unit),
              })}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function nearestTime(geo: Geometry, x: number): number | null {
  if (geo.times.length === 0) return null;
  const t = geo.minT + ((x - AXIS_LEFT) / geo.plotW) * (geo.maxT - geo.minT);
  let best = geo.times[0];
  for (const time of geo.times) if (Math.abs(time - t) < Math.abs(best - t)) best = time;
  return best;
}

/** Pointer x inside the overlay: `locationX` (touch/press) or `offsetX` (web pointer move). */
function eventX(event: { nativeEvent: unknown }): number | null {
  const native = event.nativeEvent as { locationX?: number; offsetX?: number };
  return native.locationX ?? native.offsetX ?? null;
}

function Tooltip({
  geo,
  hoverT,
  series,
  unit,
  colorFor,
}: {
  geo: Geometry;
  hoverT: number;
  series: readonly SignozSeries[];
  unit: string;
  colorFor?: TimeSeriesProps["colorFor"];
}) {
  const rows = keyed(series, seriesLabel)
    .map(({ item: entry, key, index }) => ({
      key,
      label: seriesLabel(entry),
      tone: colorFor ? colorFor(entry, index) : index,
      value: entry.points.find((point) => point.t_ms === hoverT)?.v ?? null,
    }))
    .filter((row) => row.value !== null)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    .slice(0, 10);
  const x = xOf(geo, hoverT);
  const onLeft = x > geo.width / 2;
  const position = onLeft ? { right: geo.width - x + 10 } : { left: x + 10 };
  return (
    <View style={[styles.tooltip, position]} pointerEvents="none" testID="signoz-chart-tooltip">
      <Text style={styles.tooltipTime}>{formatDateTime(hoverT)}</Text>
      {rows.map((row) => (
        <View key={row.key} style={styles.tooltipRow}>
          <ThemedLegendDot tone={row.tone} />
          <Text style={styles.tooltipLabel} numberOfLines={1}>
            {row.label}
          </Text>
          <Text style={styles.tooltipValue}>{formatUnitValue(row.value, unit)}</Text>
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
  unit,
  height = 200,
  variant = "line",
  colorFor,
  legend = "inline",
  domain,
  testID,
}: TimeSeriesProps) {
  const [width, onLayout] = useWidth();
  const [hoverT, setHoverT] = useState<number | null>(null);
  const empty = series.every((entry) => entry.points.every((point) => point.v === null));
  const geo = useGeometry(series, width, height, variant, domain);
  const boxStyle = useMemo(() => ({ height }), [height]);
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
          unit={unit}
          variant={variant}
          colorFor={colorFor}
          hoverT={hoverT}
        />
        <Pressable
          style={styles.overlay}
          onPressIn={track}
          onPressOut={clear}
          onHoverOut={clear}
          onPointerMove={track}
          accessibilityLabel={series.map(seriesLabel).join(", ")}
        />
        {hoverT !== null ? (
          <Tooltip geo={geo} hoverT={hoverT} series={series} unit={unit} colorFor={colorFor} />
        ) : null}
      </>
    );
  }
  return (
    <View testID={testID}>
      <View style={boxStyle} onLayout={onLayout}>
        {plot}
      </View>
      {legend !== "none" && !empty ? (
        <SeriesLegend series={series} unit={unit} colorFor={colorFor} mode={legend} />
      ) : null}
    </View>
  );
}

// ── sparkline ───────────────────────────────────────────────────────────

function SparklineSvg({
  values,
  width,
  height,
  danger,
  colors,
}: {
  values: readonly (number | null)[];
  width: number;
  height: number;
  danger?: boolean;
  colors?: ChartColors;
}): ReactElement | null {
  if (!colors) return null;
  const finite = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (finite.length < 2) return <Svg width={width} height={height} />;
  const max = Math.max(...finite) || 1;
  const step = width / Math.max(1, values.length - 1);
  const points = values
    .map((value, index) =>
      value === null
        ? null
        : `${(index * step).toFixed(1)},${(height - 2 - (value / max) * (height - 4)).toFixed(1)}`,
    )
    .filter(Boolean)
    .join(" ");
  return (
    <Svg width={width} height={height}>
      <Polyline
        points={points}
        fill="none"
        stroke={danger ? colors.danger : seriesColor(colors, 0)}
        strokeWidth={1.5}
      />
    </Svg>
  );
}
export const Sparkline = withUnistyles(SparklineSvg, chartColors);

// ── pie ─────────────────────────────────────────────────────────────────

function arcPath(
  cx: number,
  cy: number,
  r: number,
  inner: number,
  from: number,
  to: number,
): string {
  const large = to - from > Math.PI ? 1 : 0;
  const p = (radius: number, angle: number) =>
    `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  return [
    `M ${p(r, from)}`,
    `A ${r} ${r} 0 ${large} 1 ${p(r, to)}`,
    `L ${p(inner, to)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${p(inner, from)}`,
    "Z",
  ].join(" ");
}

function PieSvg({
  entries,
  size,
  colors,
}: {
  entries: readonly { label: string; value: number | null }[];
  size: number;
  colors?: ChartColors;
}): ReactElement | null {
  if (!colors) return null;
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.value ?? 0), 0);
  if (total <= 0) return null;
  const cx = size / 2;
  const r = size / 2 - 2;
  let angle = -Math.PI / 2;
  return (
    <Svg width={size} height={size}>
      {keyed(entries, (entry) => entry.label).map(({ item: entry, key, index }) => {
        const share = Math.max(0, entry.value ?? 0) / total;
        if (share <= 0) return null;
        const from = angle;
        const to = angle + Math.min(share, 0.9999) * Math.PI * 2;
        angle = to;
        return (
          <Path
            key={key}
            d={arcPath(cx, cx, r, r * 0.58, from, to)}
            fill={seriesColor(colors, index)}
          />
        );
      })}
    </Svg>
  );
}
const ThemedPieSvg = withUnistyles(PieSvg, chartColors);

export function PieChart({
  entries,
  unit,
}: {
  entries: readonly { label: string; value: number | null }[];
  unit: string;
}) {
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.value ?? 0), 0);
  if (total <= 0) {
    return <NoData />;
  }
  return (
    <View style={styles.pieRow}>
      <ThemedPieSvg entries={entries} size={140} />
      <View style={styles.pieLegend}>
        {keyed(entries.slice(0, 10), (entry) => entry.label).map(({ item: entry, key, index }) => (
          <View key={key} style={styles.legendRow}>
            <ThemedLegendDot tone={index} />
            <Text style={styles.legendLabel} numberOfLines={1}>
              {entry.label || "–"}
            </Text>
            <Text style={styles.legendValue}>
              {formatUnitValue(entry.value, unit)} ·{" "}
              {((Math.max(0, entry.value ?? 0) / total) * 100).toFixed(1)} %
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// ── horizontal bars (scalar bar panels, histograms) ─────────────────────

function BarRowsSvg({
  entries,
  width,
  colors,
}: {
  entries: readonly { label: string; value: number | null }[];
  width: number;
  colors?: ChartColors;
}): ReactElement | null {
  if (!colors) return null;
  const max = Math.max(0, ...entries.map((entry) => entry.value ?? 0)) || 1;
  const rowH = 22;
  return (
    <Svg width={width} height={entries.length * rowH}>
      {keyed(entries, (entry) => entry.label).map(({ item: entry, key, index }) => (
        <Rect
          key={key}
          x={0}
          y={index * rowH + 5}
          width={Math.max(1, ((entry.value ?? 0) / max) * width)}
          height={rowH - 10}
          rx={3}
          fill={seriesColor(colors, 0)}
        />
      ))}
    </Svg>
  );
}
const ThemedBarRowsSvg = withUnistyles(BarRowsSvg, chartColors);

/** Label · bar · value rows. Used for scalar bar panels and histogram buckets. */
export function BarList({
  entries,
  unit,
}: {
  entries: readonly { label: string; value: number | null }[];
  unit: string;
}) {
  const [width, onLayout] = useWidth();
  if (entries.length === 0) {
    return <NoData />;
  }
  const shown = entries.slice(0, 30);
  return (
    <View style={styles.barList}>
      <View style={styles.barLabels}>
        {keyed(shown, (entry) => entry.label).map(({ item: entry, key }) => (
          <Text key={key} style={styles.barLabel} numberOfLines={1}>
            {entry.label || "–"}
          </Text>
        ))}
      </View>
      <View style={styles.barTrack} onLayout={onLayout}>
        {width > 0 ? <ThemedBarRowsSvg entries={shown} width={width} /> : null}
      </View>
      <View style={styles.barValues}>
        {keyed(shown, (entry) => entry.label).map(({ item: entry, key }) => (
          <Text key={key} style={styles.barValue} numberOfLines={1}>
            {formatUnitValue(entry.value, unit)}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  legend: { marginTop: theme.spacing[2], gap: 2 },
  legendInline: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[3],
    marginTop: theme.spacing[2],
  },
  legendChip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 260 },
  legendChipText: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
  },
  overlay: { position: "absolute", left: AXIS_LEFT, top: 0, right: RIGHT_PAD, bottom: AXIS_BOTTOM },
  tooltip: {
    position: "absolute",
    top: TOP_PAD,
    minWidth: 180,
    maxWidth: 320,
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
  legendRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], minHeight: 20 },
  legendLabel: { flexShrink: 1, fontSize: 12, color: theme.colors.foreground },
  legendValue: {
    marginLeft: "auto",
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  noData: { flex: 1, minHeight: 60, alignItems: "center", justifyContent: "center" },
  noDataText: { fontSize: 13, color: theme.colors.foregroundMuted },
  pieRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[4], flexWrap: "wrap" },
  pieLegend: { flex: 1, minWidth: 160, gap: 2 },
  barList: { flexDirection: "row", gap: theme.spacing[2] },
  barLabels: { width: "30%" },
  barTrack: { flex: 1 },
  barValues: { width: 90 },
  barLabel: { height: 22, lineHeight: 22, fontSize: 12, color: theme.colors.foreground },
  barValue: {
    height: 22,
    lineHeight: 22,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
}));
