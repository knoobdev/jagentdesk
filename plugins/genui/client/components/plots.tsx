import React, { memo, useMemo, useState } from "react";
import { Platform, Pressable, View, type TextStyle } from "react-native";
import { Text } from "../typography";
import { formatShare, pieSlices, radarPoint } from "../../shared/logic/chartMath";
import {
  bands,
  axisLabel,
  numberLabel,
  pickRow,
  plot,
  samples,
  zoomRange,
  type Kind,
  type Mark,
  type Point,
} from "../../shared/logic/plot";
import type { Tone } from "../../shared/logic/values";
import { toneColor, useUiRuntime } from "../runtime";
import { webPlot } from "../web";

// Older SDK declarations (0.14) predate the host's optional typography tokens.
function usePlotRuntime() {
  const { theme, compact } = useUiRuntime();
  const tokens = (theme as typeof theme & { fontSize?: { sm?: number; base?: number } }).fontSize;
  return { theme, compact, fontSize: tokens?.sm ?? 12, size: tokens?.base ?? 14 };
}

interface ChartProps {
  labels: string[];
  series: { name: string; values: (number | null)[]; tone: Tone }[];
  unit: string;
}

function nativeMark({ points, color, fill, stroke, dots }: Mark, key: number) {
  const style = { position: "absolute", backgroundColor: color } as const;
  return (
    <React.Fragment key={key}>
      {fill ? bands(points).map((rect, i) => <View key={`b${i}`} style={[style, rect, { opacity: fill }]} />) : null}
      {stroke
        ? points.slice(1).map(([x, y], i) => {
            const [u, v] = points[i];
            const width = Math.hypot(x - u, y - v) + 0.6;
            return (
              <View
                key={`s${i}`}
                style={[
                  style,
                  {
                    left: (u + x - width) / 2,
                    top: (v + y - stroke) / 2,
                    width,
                    height: stroke,
                    borderRadius: stroke / 2,
                    transform: [{ rotate: `${Math.atan2(y - v, x - u)}rad` }],
                  },
                ]}
              />
            );
          })
        : null}
      {dots
        ? points.map(([x, y], i) => (
            <View
              key={`p${i}`}
              style={[
                style,
                {
                  left: x - dots,
                  top: y - dots,
                  width: dots * 2,
                  height: dots * 2,
                  borderRadius: dots,
                },
              ]}
            />
          ))
        : null}
    </React.Fragment>
  );
}

const Drawing = memo(function Drawing({ marks, width, height }: { marks: Mark[]; width: number; height: number }) {
  return (
    <View pointerEvents="none" style={{ width, height }}>
      {webPlot(marks, width, height) ?? marks.map(nativeMark)}
    </View>
  );
});

function Controls({ actions }: { actions: [string, string, (() => void) | null][] }) {
  const { theme, size } = usePlotRuntime();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      {actions.map(([symbol, label, action]) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={!action}
          onPress={action ?? undefined}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
            opacity: action ? 1 : 0.4,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: size + 5 }}>{symbol}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Readout({ labels, series, unit, index, compare }: ChartProps & { index: number; compare?: boolean }) {
  const { theme, fontSize } = usePlotRuntime();
  const first = series[0].values[index],
    second = series[1]?.values[index];
  const delta = first == null || second == null ? null : second - first;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize, fontWeight: "600", flexShrink: 1 }}>
          {labels[index] || `#${index + 1}`}
        </Text>
        {compare && series.length === 2 && (
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foregroundMuted, fontSize, maxWidth: "72%", fontVariant: ["tabular-nums"] }}
          >
            {series[1].name} − {series[0].name} ={" "}
            {delta == null || !Number.isFinite(delta)
              ? "—"
              : `${delta > 0 ? "+" : ""}${Number(delta.toPrecision(10))} ${unit}`.trim()}
          </Text>
        )}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {series.map((s, i) => {
          const value = s.values[index];
          return (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: toneColor(theme, s.tone) }} />
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize, flexShrink: 1 }}>
                {s.name}
              </Text>
              <Text selectable style={{ color: theme.colors.foreground, fontSize, fontVariant: ["tabular-nums"] }}>
                {value == null ? "—" : `${numberLabel(value)} ${unit}`.trim()}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function Cartesian({ kind, labels, series, unit, stacked }: ChartProps & { kind: Kind; stacked: boolean }) {
  const { theme, compact, fontSize } = usePlotRuntime();
  const [width, setWidth] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const height = compact ? 156 : 202;
  const values = useMemo(() => series.map((s) => s.values), [series]);
  const rows = useMemo(() => samples(kind, labels, values), [kind, labels, values]);
  const end = Math.min(rows.length, range?.end ?? rows.length);
  const start = Math.min(range?.start ?? 0, Math.max(0, end - 2));
  const size = end - start;
  const current = Math.min(end - 1, Math.max(start, cursor));
  const i = current - start;
  const colors = useMemo(() => series.map((s) => toneColor(theme, s.tone)), [series, theme]);
  const gutter = Math.min(width * 0.32, Math.ceil(fontSize * 5.2));
  const w = Math.max(1, width - gutter - 22);
  const model = useMemo(
    () => plot(kind, rows.slice(start, end), values, colors, stacked, w, height),
    [kind, rows, start, end, values, colors, stacked, w, height],
  );
  const axisText: TextStyle = {
    position: "absolute",
    color: theme.colors.foregroundMuted,
    fontSize,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  };
  const muted = { fontSize, color: theme.colors.foregroundMuted };
  const zoom = (target: number) => setRange(target >= rows.length ? null : zoomRange(rows.length, target, current));
  function move(direction: number) {
    const next = current + direction;
    if (next < start || next >= end) setRange(zoomRange(rows.length, size, next));
    setCursor(next);
  }
  function inspect(x: number, y: number) {
    if (model && Number.isFinite(x) && Number.isFinite(y))
      setCursor(start + pickRow(model.xs, model.positions, x, y, kind === "scatter"));
  }
  if (!rows.length) return <Text style={muted}>{kind === "scatter" ? "No numeric x/y pairs" : "No data"}</Text>;
  const labelWidth = Math.min(96, Math.max(42, w / Math.min(8, size + 2)));
  const labelLeft = (x: number) => Math.min(w + 22 - labelWidth, Math.max(-gutter + 4, x - labelWidth / 2));
  let last = -Infinity;
  return (
    <View onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} style={{ gap: 8 }}>
      <Readout {...{ series, labels, unit }} index={rows[current].index} compare={kind === "line"} />
      <View style={{ height: height + 44, marginLeft: gutter, marginRight: 22, paddingTop: 12 }}>
        {!model ? (
          <Text style={muted}>No plottable values in this range</Text>
        ) : width > 0 ? (
          <View style={{ width: w, height }}>
            {model.ticks.map(({ value, y }, k) => (
              <React.Fragment key={k}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[axisText, { top: y - 9, right: w + 8, width: gutter - 10, textAlign: "right" }]}
                >
                  {axisLabel(value)}
                </Text>
                <View
                  style={{
                    position: "absolute",
                    top: y,
                    width: w,
                    height: 1,
                    backgroundColor: value === 0 ? theme.colors.foregroundMuted : theme.colors.border,
                  }}
                />
              </React.Fragment>
            ))}
            {model.xs.map((x, k) => {
              const left = labelLeft(x);
              if (
                k &&
                (left - last < labelWidth || (k !== size - 1 && labelLeft(model.xs[size - 1]) - left < labelWidth))
              )
                return null;
              last = left;
              return (
                <Text
                  key={k}
                  numberOfLines={1}
                  style={[axisText, { top: height + 10, width: labelWidth, left, textAlign: "center" }]}
                >
                  {labels[rows[start + k].index]}
                </Text>
              );
            })}
            <Drawing marks={model.marks} width={w} height={height} />
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: model.xs[i] - 0.5,
                width: 1,
                height,
                backgroundColor: theme.colors.foregroundMuted,
                opacity: 0.55,
              }}
            />
            {kind !== "bar" &&
              model.positions.map((ys, j) =>
                ys[i] == null ? null : (
                  <View
                    key={j}
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      left: model.xs[i] - 5,
                      top: ys[i]! - 5,
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      borderWidth: 2,
                      borderColor: theme.colors.surface1,
                      backgroundColor: colors[j],
                    }}
                  />
                ),
              )}
            <Pressable
              accessible={false}
              style={{ position: "absolute", left: -7, top: -7, width: w + 14, height: height + 14 }}
              onPointerMove={({ nativeEvent: e }) => {
                if (Platform.OS === "web" && e.pointerType !== "touch") inspect(e.offsetX - 7, e.offsetY - 7);
              }}
              onPress={({ nativeEvent: e }) => inspect(e.locationX - 7, e.locationY - 7)}
            />
          </View>
        ) : null}
      </View>
      {rows.length > 1 && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <Controls
            actions={[
              ["‹", "Previous sample", current > 0 ? () => move(-1) : null],
              ["›", "Next sample", current + 1 < rows.length ? () => move(1) : null],
              ["−", "Zoom out", size < rows.length ? () => zoom(size * 2) : null],
              ["+", "Zoom in", size > 2 ? () => zoom(size / 2) : null],
              ["↺", "Reset zoom", range ? () => setRange(null) : null],
            ]}
          />
          <Text style={muted}>
            {start + 1}–{end} / {rows.length}
          </Text>
        </View>
      )}
    </View>
  );
}

export function Radar({ series, labels, unit }: ChartProps) {
  const { theme, fontSize } = usePlotRuntime();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const n = labels.length;
  if (n < 3) return <Text style={{ color: theme.colors.foregroundMuted }}>Radar needs at least three axes</Text>;
  const radius = Math.max(30, Math.min(114, width / 2 - 73));
  const cx = width / 2,
    cy = radius + 32;
  const p = (i: number, r: number) => radarPoint(cx, cy, radius, i, n, r);
  const grid = theme.colors.border;
  const marks: Mark[] = [0.25, 0.5, 0.75, 1].map((r) => ({
    points: [...labels.map((_, i) => p(i, r)), p(0, r)],
    stroke: 1,
    color: grid,
  }));
  labels.forEach((_, i) => marks.push({ points: [[cx, cy], p(i, 1)], stroke: 1, color: grid }));
  let min = 0,
    max = 0;
  for (const s of series)
    for (const v of s.values)
      if (v != null) {
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
  series.forEach((s) => {
    const color = toneColor(theme, s.tone);
    const points = labels.map((_, i) => (s.values[i] == null ? null : p(i, (s.values[i]! - min) / (max - min || 1))));
    points.forEach((a, i) => {
      const b = points[(i + 1) % n];
      if (a && b) marks.push({ points: [a, b], color, stroke: 2 });
    });
    marks.push({ points: points.filter((a): a is Point => a != null), color, dots: 3 });
  });
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Readout {...{ labels, series, unit }} index={Math.min(n - 1, index)} />
      <View style={{ height: cy * 2 }}>
        {width > 0 ? (
          <>
            <Drawing marks={marks} width={width} height={cy * 2} />
            {labels.map((label, i) => {
              const [x, y] = p(i, 1 + 31 / radius);
              return (
                <Pressable
                  key={i}
                  onPress={() => setIndex(i)}
                  style={{
                    position: "absolute",
                    width: 80,
                    height: 44,
                    justifyContent: "center",
                    left: Math.min(width - 80, Math.max(0, x - 40)),
                    top: y - 22,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      textAlign: "center",
                      fontSize,
                      color: i === index ? theme.colors.foreground : theme.colors.foregroundMuted,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </>
        ) : null}
      </View>
      <Text style={{ fontSize, color: theme.colors.foregroundMuted }}>
        {axisLabel(min)} → {axisLabel(max)} {unit}
      </Text>
    </View>
  );
}

export function Pie({ series, labels, unit }: ChartProps) {
  const { theme, fontSize } = usePlotRuntime();
  const slices = pieSlices(labels, series[0].values, 8);
  const total = slices.reduce((a, b) => a + b.value, 0);
  const tones: Tone[] = ["info", "good", "warn", "bad", "neutral"];
  if (!total || !Number.isFinite(total))
    return <Text style={{ color: theme.colors.foregroundMuted }}>No positive values</Text>;
  let angle = 0;
  const marks: Mark[] = slices.map(({ value }, i) => {
    const arc = (value / total) * 2 * Math.PI;
    const steps = Math.max(1, Math.ceil(arc * 22));
    const points: Point[] = [[80, 80]];
    for (let j = 0; j <= steps; j++) {
      const a = angle + (arc * j) / steps;
      points.push([80 + Math.sin(a) * 78, 80 - Math.cos(a) * 78]);
    }
    angle += arc;
    return { points, color: toneColor(theme, tones[i % tones.length]), fill: i < tones.length ? 1 : 0.55 };
  });
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <Drawing marks={marks} width={160} height={160} />
      <View style={{ gap: 8, flexGrow: 1, flexBasis: 180, maxWidth: "100%" }}>
        {slices.map(({ label, value }, i) => (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: marks[i].color, opacity: marks[i].fill }} />
            <Text style={{ flex: 1, fontSize, color: theme.colors.foreground }}>{label}</Text>
            <Text style={{ fontSize, color: theme.colors.foregroundMuted }}>
              {numberLabel(value)} {unit} · {formatShare(value / total)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
