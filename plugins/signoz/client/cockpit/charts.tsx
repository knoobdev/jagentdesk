import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozSeries } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import {
  formatAxisTime,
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
  grid: string;
  axisText: string;
  surface: string;
}

function chartColors(theme: Theme): { colors: ChartColors } {
  const t = theme.colors.terminal;
  return {
    colors: {
      series: [t.blue, t.magenta, t.cyan, t.green, t.yellow, t.brightBlue, t.brightMagenta, t.red],
      danger: theme.colors.statusDanger,
      grid: theme.colors.border,
      axisText: theme.colors.foregroundMuted,
      surface: theme.colors.surface1,
    },
  };
}

export function seriesColor(colors: ChartColors, index: number): string {
  return colors.series[index % colors.series.length];
}

const AXIS_LEFT = 56;
const AXIS_BOTTOM = 20;
const TOP_PAD = 8;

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

interface TimeSeriesProps {
  series: readonly SignozSeries[];
  unit: string;
  height?: number;
  variant?: "line" | "bar";
  /** Pin series to colours (e.g. errors red). */
  colorFor?: (series: SignozSeries, index: number) => "danger" | number;
  testID?: string;
  /** Hide the legend (sparkline-like use). */
  legend?: boolean;
}

function tickAnchor(index: number, count: number): "start" | "end" | "middle" {
  if (index === 0) return "start";
  return index === count - 1 ? "end" : "middle";
}

function TimeSeriesSvg({
  width,
  height,
  series,
  unit,
  variant,
  colorFor,
  colors,
}: Omit<TimeSeriesProps, "testID" | "legend"> & {
  width: number;
  height: number;
  colors?: ChartColors;
}): ReactElement | null {
  const bounds = useMemo(() => seriesBounds(series), [series]);
  if (!colors || !bounds || width <= AXIS_LEFT + 10) return null;
  const plotW = width - AXIS_LEFT - 4;
  const plotH = height - AXIS_BOTTOM - TOP_PAD;
  const top = niceMax(bounds.maxV);
  const spanT = Math.max(1, bounds.maxT - bounds.minT);
  const x = (t: number) => AXIS_LEFT + ((t - bounds.minT) / spanT) * plotW;
  const y = (v: number) => TOP_PAD + plotH - (Math.max(0, v) / top) * plotH;
  const ticksY = [0, top / 2, top];
  const ticksX = [0, 1 / 3, 2 / 3, 1].map((fraction) => bounds.minT + fraction * spanT);
  const pickColor = (entry: SignozSeries, index: number) => {
    const slot = colorFor ? colorFor(entry, index) : index;
    return slot === "danger" ? colors.danger : seriesColor(colors, slot);
  };
  const pointCount = Math.max(1, ...series.map((entry) => entry.points.length));
  const barW = Math.max(1, Math.min(14, (plotW / pointCount) * 0.7));
  return (
    <Svg width={width} height={height}>
      {ticksY.map((tick) => (
        <G key={`y-${tick}`}>
          <Line
            x1={AXIS_LEFT}
            x2={width - 4}
            y1={y(tick)}
            y2={y(tick)}
            stroke={colors.grid}
            strokeWidth={1}
          />
          <SvgText
            x={AXIS_LEFT - 6}
            y={y(tick) + 4}
            fontSize={11}
            fill={colors.axisText}
            textAnchor="end"
          >
            {formatUnitValue(tick, unit)}
          </SvgText>
        </G>
      ))}
      {ticksX.map((tick, index) => (
        <SvgText
          key={`x-${tick}`}
          x={x(tick)}
          y={height - 4}
          fontSize={11}
          fill={colors.axisText}
          textAnchor={tickAnchor(index, ticksX.length)}
        >
          {formatAxisTime(tick, spanT)}
        </SvgText>
      ))}
      {variant === "bar"
        ? keyed(series, (entry) => entry.label).map(({ item: entry, key, index }) =>
            entry.points.map((point) =>
              point.v === null ? null : (
                <Rect
                  key={`${key}-${point.t_ms}`}
                  x={
                    x(point.t_ms) -
                    barW / 2 +
                    (index - (series.length - 1) / 2) * (barW / series.length)
                  }
                  y={y(point.v)}
                  width={Math.max(1, barW / Math.max(1, series.length))}
                  height={Math.max(0, TOP_PAD + plotH - y(point.v))}
                  fill={pickColor(entry, index)}
                />
              ),
            ),
          )
        : keyed(series, (entry) => entry.label).map(({ item: entry, key, index }) => {
            const points = entry.points
              .filter((point) => point.v !== null && Number.isFinite(point.v))
              .map((point) => `${x(point.t_ms).toFixed(1)},${y(point.v ?? 0).toFixed(1)}`);
            if (points.length === 0) return null;
            if (points.length === 1) {
              const [px, py] = points[0].split(",").map(Number);
              return <Circle key={key} cx={px} cy={py} r={2.5} fill={pickColor(entry, index)} />;
            }
            return (
              <Polyline
                key={key}
                points={points.join(" ")}
                fill="none"
                stroke={pickColor(entry, index)}
                strokeWidth={1.75}
                strokeLinejoin="round"
              />
            );
          })}
    </Svg>
  );
}

const ThemedTimeSeriesSvg = withUnistyles(TimeSeriesSvg, chartColors);

function LegendDot({
  index,
  danger,
  colors,
}: {
  index: number;
  danger: boolean;
  colors?: ChartColors;
}) {
  if (!colors) return null;
  return (
    <Svg width={10} height={10}>
      <Circle cx={5} cy={5} r={4} fill={danger ? colors.danger : seriesColor(colors, index)} />
    </Svg>
  );
}
const ThemedLegendDot = withUnistyles(LegendDot, chartColors);

/** Legend under a chart: each series with its average, maximum and last value. */
export function SeriesLegend({
  series,
  unit,
  colorFor,
}: {
  series: readonly SignozSeries[];
  unit: string;
  colorFor?: TimeSeriesProps["colorFor"];
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.legend}>
      {keyed(series.slice(0, 12), (entry) => entry.label).map(({ item: entry, key, index }) => {
        const stats = seriesStats(entry);
        const slot = colorFor ? colorFor(entry, index) : index;
        return (
          <View key={key} style={styles.legendRow}>
            <ThemedLegendDot index={slot === "danger" ? 0 : slot} danger={slot === "danger"} />
            <Text style={styles.legendLabel} numberOfLines={1}>
              {entry.label || entry.aggregation.toString()}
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

export function TimeSeriesChart({
  series,
  unit,
  height = 180,
  variant = "line",
  colorFor,
  testID,
  legend = true,
}: TimeSeriesProps) {
  const [width, onLayout] = useWidth();
  const empty = series.every((entry) => entry.points.every((point) => point.v === null));
  const boxStyle = useMemo(() => ({ height }), [height]);
  let plot: ReactElement | null = null;
  if (empty) plot = <NoData />;
  else if (width > 0) {
    plot = (
      <ThemedTimeSeriesSvg
        width={width}
        height={height}
        series={series}
        unit={unit}
        variant={variant}
        colorFor={colorFor}
      />
    );
  }
  return (
    <View testID={testID}>
      <View style={boxStyle} onLayout={onLayout}>
        {plot}
      </View>
      {legend && !empty ? <SeriesLegend series={series} unit={unit} colorFor={colorFor} /> : null}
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
            <ThemedLegendDot index={index} danger={false} />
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
