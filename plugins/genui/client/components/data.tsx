import { Icon, copyText, useToast } from "@jagentdesk/plugin/client/react-native";
import { ScrollView } from "../host-scroll";
import { InlineMarkdown } from "../markdown";
import React, { useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../typography";
import { calendarLayout, calendarStats, dayLabel, readDays } from "../../shared/logic/calendarMath";
import { percentages, funnelStages, formatShare } from "../../shared/logic/chartMath";
import { numberLabel } from "../../shared/logic/plot";
import { Cartesian, Radar, Pie } from "./plots";
import { buildTree, defaultExpanded, timelineEntries, visibleRows } from "../../shared/logic/content-model";
import {
  addMonths,
  dayKey,
  initialMonth,
  localToday,
  monthAgenda,
  monthKey,
  monthWeeks,
  parseEvents,
  parseMonth,
} from "../../shared/logic/explain-logic";
import {
  asRecord,
  finiteNumber,
  formatNumber,
  isNode,
  isObject,
  list,
  optionalText,
  text,
  tone,
  type Props,
  type Tone,
} from "../../shared/logic/values";
import { ErrorLine, RenderNode } from "../node-renderer";
import { InTableContext, propsKey, toneColor, usePersistedState, useUiRuntime } from "../runtime";
import { hasOwnNumber } from "../../shared/logic/reply";
import { COL_MIN, columnWeights, columnWidths } from "../../shared/logic/table-widths";
import { useItemFeedback } from "./feedback";

export function Table({ props }: { props: Props }) {
  const { theme, compact } = useUiRuntime();
  const columns = list(props.columns).map((col) => {
    const rec = asRecord(col);
    return rec ? text(rec.label ?? rec.key) : text(col);
  });
  const rows = list(props.rows);
  const feedback = useItemFeedback(`table:${propsKey(props.rows)}`, { comments: props.comments === true, editable: false });
  const weights = columnWeights(columns, rows);
  // Give the table the visible width so cells wrap inside it; scroll only when the minimum widths don't fit.
  const [boxWidth, setBoxWidth] = useState(0);
  const [scrollX, setScrollX] = useState(0);
  const tableWidth = boxWidth ? Math.max(boxWidth, columns.length * COL_MIN) : 0;
  const widths = tableWidth ? columnWidths(weights, tableWidth - 2) : null;
  const overflow = tableWidth > boxWidth + 1;
  const cellStyle = (i: number) => (widths ? { width: widths[i], paddingHorizontal: 10, paddingVertical: 8 } : { flexGrow: weights[i], flexShrink: 1, flexBasis: 0, minWidth: COL_MIN, paddingHorizontal: 10, paddingVertical: 8 });

  return (
    <InTableContext.Provider value={true}>
      <View style={{ width: "100%", minWidth: 0 }}>
      <ScrollView key={overflow ? "table-overflow" : "table-fit"} horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }} showsHorizontalScrollIndicator={overflow || !compact} persistentScrollbar={Platform.OS === "android" && overflow} onLayout={(e) => setBoxWidth(e.nativeEvent.layout.width)} onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)} scrollEventThrottle={32}>
        <View
          style={{
            width: tableWidth || undefined,
            borderRadius: 8,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            overflow: "hidden",
            minWidth: "100%",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              backgroundColor: theme.colors.surface2,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.colors.border,
            }}
          >
            {columns.map((col, idx) => (
              <View
                key={`${col}:${idx}`}
                style={cellStyle(idx)}
              >
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                  {col}
                </Text>
              </View>
            ))}
          </View>
          {rows.map((row, rIdx) => {
            const rec = asRecord(row);
            const cells = Array.isArray(row)
              ? row
              : rec
                ? columns.map((c) => rec[c] ?? null)
                : [row];
            const first = isNode(cells[0]) ? "" : text(cells[0]);
            const controls = feedback.controls(rIdx, `row ${rIdx + 1}${first ? ` (${first})` : ""}`, {});
            return (
              <View
                key={rIdx}
                style={{
                  borderTopWidth: rIdx === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.border,
                }}
              >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                {columns.map((_, cIdx) => {
                  const cell = cells[cIdx];
                  return (
                    <View
                      key={cIdx}
                      style={cellStyle(cIdx)}
                    >
                      {isNode(cell) ? (
                        <RenderNode node={cell} />
                      ) : Array.isArray(cell) ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
                          {cell.map((part, partIdx) =>
                            isNode(part) ? (
                              <RenderNode key={partIdx} node={part} />
                            ) : (
                              <Text key={partIdx} selectable style={{ color: theme.colors.foreground, fontSize: 12.5 }}>
                                <InlineMarkdown text={text(part)} theme={theme} />
                              </Text>
                            ),
                          )}
                        </View>
                      ) : (
                        <Text selectable style={{ color: theme.colors.foreground, fontSize: 12.5 }}>
                          <InlineMarkdown text={text(cell)} theme={theme} />
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
              {controls ? <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}>{controls}</View> : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
      {/* Right-edge fade while more columns are hidden to the right. */}
      {overflow && scrollX < tableWidth - boxWidth - 4 ? (
        <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: 24, flexDirection: "row" }}>
          {[0.15, 0.35, 0.55, 0.75, 0.9].map((a) => (
            <View key={a} style={{ flex: 1, backgroundColor: theme.colors.surface0, opacity: a }} />
          ))}
        </View>
      ) : null}
      </View>
    </InTableContext.Provider>
  );
}

interface ParsedSeries {
  name: string;
  values: (number | null)[];
  tone: Tone;
}

function parseChartSeries(raw: unknown): ParsedSeries[] {
  if (Array.isArray(raw)) {
    return [
      {
        name: "Value",
        values: raw.map((v) => finiteNumber(v)),
        tone: "info",
      },
    ];
  }
  if (isObject(raw)) {
    const tones: Tone[] = ["info", "good", "warn", "bad", "neutral"];
    return Object.entries(raw).map(([name, entry], idx) => {
      if (Array.isArray(entry)) {
        return {
          name,
          values: entry.map((v) => finiteNumber(v)),
          tone: tones[idx % tones.length]!,
        };
      }
      if (isObject(entry) && Array.isArray(entry.values)) {
        return {
          name,
          values: entry.values.map((v) => finiteNumber(v)),
          tone: entry.tone == null ? tones[idx % tones.length]! : tone(entry.tone as never),
        };
      }
      return { name, values: [], tone: tones[idx % tones.length]! };
    });
  }
  return [];
}

export function Chart({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const chartType = text(props.type) || "bar";
  const labels = useMemo(() => list(props.labels).map((l) => text(l)), [props.labels]);
  const series = useMemo(() => parseChartSeries(props.series), [props.series]);
  const unit = optionalText(props.unit) ?? "";
  const fmtVal = (v: number) => `${numberLabel(v)} ${unit}`.trim();

  if (series.length === 0) return <ErrorLine message="Chart series is empty" />;

  const config = { series, labels, unit };
  if (chartType === "line" || chartType === "area" || chartType === "scatter" ||
      (chartType === "bar" && (props.stacked === true || series.some(s => s.values.some(v => v != null && v < 0))))) {
    return <Cartesian key={`${chartType}:${labels.length}`} {...config} kind={chartType} stacked={props.stacked === true} />;
  }
  if (chartType === "pie") return <Pie {...config} />;
  if (chartType === "radar") return <Radar {...config} />;
  if (chartType === "funnel") {
    const stages = funnelStages(labels, series[0].values);
    if (stages.length === 0) {
      return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No positive values</Text>;
    }
    return (
      <View style={{ gap: 8 }}>
        {stages.map((s, i) => (
          <View key={i} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 12.5, flexShrink: 1 }}>{s.label}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {fmtVal(s.value)}
                {s.ofFirst == null ? "" : ` · ${formatShare(s.ofFirst)}`}
              </Text>
            </View>
            <View
              style={{
                height: 16,
                borderRadius: 3,
                alignSelf: "center",
                width: `${s.width * 100}%`,
                backgroundColor: toneColor(theme, series[0].tone),
              }}
            />
          </View>
        ))}
      </View>
    );
  }

  if (chartType === "heatmap") {
    const allNums = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const maxVal = Math.max(1, ...allNums);
    return (
      <ScrollView horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }}>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", gap: 4, paddingLeft: 80 }}>
            {labels.map((l, idx) => (
              <View key={idx} style={{ width: 54, alignItems: "center" }}>
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {l}
                </Text>
              </View>
            ))}
          </View>
          {series.map((row, rIdx) => (
            <View key={rIdx} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text
                numberOfLines={1}
                style={{ width: 76, color: theme.colors.foregroundMuted, fontSize: 11.5 }}
              >
                {row.name}
              </Text>
              {labels.map((_, cIdx) => {
                const v = row.values[cIdx] ?? 0;
                const intensity = Math.max(0.12, Math.min(1, v / maxVal));
                return (
                  <View
                    key={cIdx}
                    style={{
                      width: 54,
                      height: 28,
                      borderRadius: 4,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.border,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: v > 0 ? intensity : 0.4,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>{formatNumber(v)}</Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    );
  }

  const allValues = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const maxAbs = Math.max(1, ...allValues.map((v) => Math.abs(v)));

  return (
    <View style={{ gap: 10 }}>
      {series.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {series.map((s, idx) => (
            <View key={idx} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: toneColor(theme, s.tone),
                }}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{s.name}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        {labels.map((label, lIdx) => (
          <View key={`${label}:${lIdx}`} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{label}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {series
                  .map((s) => {
                    const v = s.values[lIdx];
                    return v === null || v === undefined ? "—" : fmtVal(v);
                  })
                  .join(" / ")}
              </Text>
            </View>
            <View style={{ gap: 3 }}>
              {series.map((s, sIdx) => {
                const v = s.values[lIdx] ?? 0;
                const pct = Math.min(100, Math.max(2, Math.round((Math.abs(v) / maxAbs) * 100)));
                return (
                  <View
                    key={sIdx}
                    style={{
                      height: series.length > 1 ? 7 : 9,
                      borderRadius: 4,
                      backgroundColor: theme.colors.surface2,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        backgroundColor: toneColor(theme, s.tone),
                        borderRadius: 4,
                      }}
                    />
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function Sparkline({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const values = list(props.values)
    .map((v) => finiteNumber(v))
    .filter((v): v is number => v !== null);
  const t = tone(props.tone);
  const color = toneColor(theme, t === "neutral" ? "info" : t);
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 24 }}>
        {values.map((v, idx) => {
          const h = Math.max(3, Math.round(((v - min) / span) * 22));
          return (
            <View
              key={idx}
              style={{
                width: 4,
                height: h,
                borderRadius: 2,
                backgroundColor: color,
              }}
            />
          );
        })}
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
        {formatNumber(values[values.length - 1]!)}
      </Text>
    </View>
  );
}

export function Progress({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const value = finiteNumber(props.value) ?? 0;
  const max = finiteNumber(props.max) ?? 100;
  const label = optionalText(props.label);
  const t = tone(props.tone);
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  const color = toneColor(theme, t === "neutral" ? "info" : t);

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {label ? <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{label}</Text> : <View />}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{pct}%</Text>
      </View>
      <View
        style={{
          height: 8,
          borderRadius: 4,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View style={{ width: `${pct}%`, height: "100%", backgroundColor: color, borderRadius: 4 }} />
      </View>
    </View>
  );
}

export function Gauge({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const value = finiteNumber(props.value) ?? 0;
  const min = finiteNumber(props.min) ?? 0;
  const max = finiteNumber(props.max) ?? 100;
  const label = optionalText(props.label);
  const t = tone(props.tone);
  const span = Math.max(1, max - min);
  const pct = Math.min(100, Math.max(0, Math.round(((value - min) / span) * 100)));
  const color = toneColor(theme, t === "neutral" ? "info" : t);

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        padding: 12,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label ?? "Gauge"}</Text>
        <Text style={{ color, fontSize: 18, fontWeight: "700" }}>
          {formatNumber(value)} <Text style={{ fontSize: 11, fontWeight: "400" }}>/ {formatNumber(max)}</Text>
        </Text>
      </View>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: theme.colors.surface1, overflow: "hidden" }}>
        <View style={{ width: `${pct}%`, height: "100%", backgroundColor: color, borderRadius: 5 }} />
      </View>
    </View>
  );
}

export function SegmentedBar({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const unit = optionalText(props.unit) ?? "";
  const parts = list(props.parts).flatMap((p) => {
    const rec = asRecord(p);
    if (!rec) return [];
    const val = finiteNumber(rec.value);
    if (val === null || val <= 0) return [];
    return [{ label: text(rec.label), value: val, tone: tone(rec.tone) }];
  });
  const shares = percentages(parts.map((p) => p.value));
  const tones: Tone[] = ["info", "good", "warn", "bad", "neutral"];

  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          height: 12,
          borderRadius: 6,
          overflow: "hidden",
          backgroundColor: theme.colors.surface2,
          gap: 2,
        }}
      >
        {parts.map((part, idx) => {
          const t = part.tone === "neutral" ? tones[idx % tones.length]! : part.tone;
          return (
            <View
              key={idx}
              style={{
                flex: Math.max(1, shares[idx] ?? 1),
                backgroundColor: toneColor(theme, t),
              }}
            />
          );
        })}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {parts.map((part, idx) => {
          const t = part.tone === "neutral" ? tones[idx % tones.length]! : part.tone;
          return (
            <View key={idx} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: toneColor(theme, t) }} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                {part.label}:{" "}
                <Text style={{ color: theme.colors.foregroundMuted }}>
                  {formatNumber(part.value)}
                  {unit ? ` ${unit}` : ""} ({shares[idx] ?? 0}%)
                </Text>
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function Steps({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const items = list(props.items);
  const feedback = useItemFeedback(`steps:${propsKey(props.items)}`, {
    comments: props.comments === true,
    editable: props.editable === true,
  });

  return (
    <View style={{ gap: 8 }}>
      {items.map((item, idx) => {
        const obj = asRecord(item) ?? { title: text(item) };
        const original = { title: text(obj.title ?? obj.label), detail: optionalText(obj.detail) ?? "" };
        const { title, detail } = feedback.fields(idx, original);
        const status = text(obj.status);
        const color =
          status === "done"
            ? theme.colors.statusSuccess
            : status === "blocked"
              ? theme.colors.statusDanger
              : status === "current"
                ? theme.colors.accent
                : theme.colors.foregroundMuted;
        return (
          <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                borderWidth: 1.5,
                borderColor: color,
                backgroundColor: theme.colors.surface2,
                alignItems: "center",
                justifyContent: "center",
                marginTop: 1,
              }}
            >
              <Text style={{ color, fontSize: 11, fontWeight: "700" }}>{idx + 1}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {title}
              </Text>
              {detail ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  <InlineMarkdown text={detail} theme={theme} />
                </Text>
              ) : null}
              {feedback.controls(idx, hasOwnNumber(original.title) ? `step "${original.title}"` : `step ${idx + 1} (${original.title})`, original)}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function Timeline({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const entries = timelineEntries(list(props.items));

  return (
    <View style={{ gap: 10 }}>
      {entries.map((entry, idx) => (
        <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: toneColor(theme, entry.tone),
              marginTop: 6,
            }}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}>
                {entry.title}
              </Text>
              {entry.time ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>{entry.time}</Text>
              ) : null}
            </View>
            {entry.detail ? (
              <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                <InlineMarkdown text={entry.detail} theme={theme} />
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Calendar({ props }: { props: Props }) {
  const { theme, compact } = useUiRuntime();
  const { events } = parseEvents(props.events);
  const requested = parseMonth(props.month);
  const today = useMemo(() => localToday(new Date()), []);
  const startMonth = useMemo(() => initialMonth(events, requested, today), [events, requested, today]);
  const [month, setMonth] = useState(startMonth);

  const weeks = useMemo(() => monthWeeks(month, 1), [month]);
  const agenda = useMemo(() => monthAgenda(events, month), [events, month]);
  const byDay = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const ev of events) {
      map.set(ev.key, [...(map.get(ev.key) ?? []), ev]);
    }
    return map;
  }, [events]);

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
          {monthKey(month)}
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            hitSlop={10}
            onPress={() => setMonth((m) => addMonths(m, -1))}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 4, backgroundColor: theme.colors.surface1 }}
          >
            <Icon name="ChevronLeft" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable
            hitSlop={10}
            onPress={() => setMonth((m) => addMonths(m, 1))}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 4, backgroundColor: theme.colors.surface1 }}
          >
            <Icon name="ChevronRight" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>
      </View>
      {compact ? (
        agenda.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>No events this month</Text>
        ) : (
          agenda.map((entry) => (
            <View key={entry.key} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, width: 28, textAlign: "right" }}>{entry.day}</Text>
              <View style={{ flex: 1, gap: 2 }}>
                {entry.events.map((ev, eIdx) => (
                  <Text key={eIdx} style={{ color: toneColor(theme, ev.tone), fontSize: 13, fontWeight: "500" }}>
                    {ev.title}
                  </Text>
                ))}
              </View>
            </View>
          ))
        )
      ) : null}
      {(compact ? [] : weeks).map((week, wIdx) => (
        <View key={wIdx} style={{ flexDirection: "row", gap: 4 }}>
          {week.map((day, dIdx) => {
            const key = day === null ? "" : dayKey({ ...month, day });
            const dayEvents = key ? byDay.get(key) ?? [] : [];
            return (
              <View
                key={dIdx}
                style={{
                  flex: 1,
                  minHeight: 44,
                  borderRadius: 6,
                  padding: 4,
                  backgroundColor: day === null ? "transparent" : theme.colors.surface1,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.colors.border,
                  gap: 2,
                }}
              >
                {day !== null ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}>{day}</Text>
                ) : null}
                {dayEvents.slice(0, 2).map((ev, eIdx) => (
                  <Text
                    key={eIdx}
                    numberOfLines={1}
                    style={{ color: toneColor(theme, ev.tone), fontSize: 10, fontWeight: "500" }}
                  >
                    {ev.title}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function CalendarHeatmap({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const { values } = useMemo(() => readDays(props.days), [props.days]);
  const label = optionalText(props.label);
  const stats = useMemo(() => calendarStats(values), [values]);
  const days = [...values.keys()].sort((a, b) => a - b);
  if (days.length === 0) return <ErrorLine message="CalendarHeatmap has no valid dates" />;
  const first = days[0]!;
  const last = Math.max(first + 28, days[days.length - 1]!);
  const layout = calendarLayout(first, last);
  const peakVal = stats.peak?.value ?? 1;

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "500" }}>
          {label ?? "Activity"}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
          {formatNumber(stats.total)} total · {stats.active} active days
          {stats.peak ? ` · peak ${formatNumber(stats.peak.value)} (${dayLabel(stats.peak.day)})` : ""}
        </Text>
      </View>
      <ScrollView horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }}>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {Array.from({ length: Math.min(53, layout.weeks) }, (_, w) => (
            <View key={w} style={{ gap: 3 }}>
              {Array.from({ length: 7 }, (__, d) => {
                const day = layout.start + w * 7 + d;
                const val = values.get(day) ?? 0;
                const active = val > 0;
                return (
                  <View
                    key={d}
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 2,
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      opacity: active ? Math.max(0.25, Math.min(1, val / peakVal)) : 0.4,
                    }}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export function Tree({ props }: { props: Props }) {
  const { theme, monoFont } = useUiRuntime();
  const roots = useMemo(() => buildTree(list(props.items)), [props.items]);
  const initialOpen = useMemo(() => [...defaultExpanded(roots)], [roots]);
  const [openIds, setOpenIds] = usePersistedState<string[]>(
    `tree:${propsKey(props.items)}`,
    initialOpen,
    (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null),
  );
  const openSet = useMemo(() => new Set(openIds), [openIds]);
  const rows = useMemo(() => visibleRows(roots, (id) => openSet.has(id)), [roots, openSet]);

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        paddingVertical: 6,
      }}
    >
      {rows.map(({ item, depth }) => {
        const isOpen = openSet.has(item.id);
        return (
          <Pressable
            key={item.id}
            onPress={() => {
              if (!item.folder) return;
              setOpenIds((prev) =>
                prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id],
              );
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 10 + depth * 16,
              paddingRight: 10,
              paddingVertical: 5,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <Icon
                name={item.folder ? (isOpen ? "FolderOpen" : "Folder") : "FileText"}
                size={13}
                color={item.folder ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text selectable style={{ color: theme.colors.foreground, fontFamily: monoFont, fontSize: 12 }}>
                {item.label}
              </Text>
            </View>
            {item.note !== null ? (
              isNode(item.note) ? (
                <RenderNode node={item.note} />
              ) : (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
                  {text(item.note)}
                </Text>
              )
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const PROSE_LANGUAGES = new Set(["markdown", "md", "text", "txt"]);

export function Code({ props }: { props: Props }) {
  const { theme, monoFont } = useUiRuntime();
  const toast = useToast();
  const code = text(props.code);
  const language = optionalText(props.language);
  const wrap = language !== null && PROSE_LANGUAGES.has(language.toLowerCase());
  const codeText = (
    <Text
      selectable
      style={{
        color: theme.colors.foreground,
        fontFamily: monoFont,
        fontSize: 12,
        lineHeight: 18,
      }}
    >
      {code}
    </Text>
  );

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }}>
          {language ?? "code"}
        </Text>
        <Pressable
          onPress={() => {
            void copyText(code).then(
              () => toast.show("Copied", { variant: "success" }),
              () => toast.error("Could not copy"),
            );
          }}
        >
          <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {wrap ? (
        <View style={{ padding: 10 }}>{codeText}</View>
      ) : (
        <ScrollView horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }}>
          <View style={{ padding: 10 }}>{codeText}</View>
        </ScrollView>
      )}
    </View>
  );
}

export function Snippet({ props }: { props: Props }) {
  const { theme, monoFont, typography, openFile } = useUiRuntime();
  const filePath = text(props.path);
  const from = finiteNumber(props.from) ?? 1;
  const code = text(props.code);
  const error = typeof props.error === "string" && props.error !== "" ? props.error : null;
  const pending = error === null && (props.code === null || props.code === undefined);
  const lines = code.split("\n");

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <Pressable
        onPress={() => {
          if (openFile) void openFile(filePath, Math.round(from));
        }}
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontFamily: monoFont }}>
          {filePath}:{Math.round(from)}
        </Text>
      </Pressable>
      <ScrollView horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }}>
        <View style={{ padding: 10, gap: 1 }}>
          {error !== null || pending ? (
            <Text
              style={{
                color: error !== null ? theme.colors.statusDanger : theme.colors.foregroundMuted,
                fontFamily: monoFont,
                fontSize: 12,
              }}
            >
              {error ?? "Loading…"}
            </Text>
          ) : null}
          {(error !== null || pending ? [] : lines).map((line, idx) => (
            <View key={idx} style={{ flexDirection: "row", gap: 10 }}>
              <Text
                style={{
                  width: Math.round(34 * (typography?.codeScale ?? 1)),
                  textAlign: "right",
                  color: theme.colors.foregroundMuted,
                  fontFamily: monoFont,
                  fontSize: 11.5,
                }}
              >
                {Math.round(from) + idx}
              </Text>
              <Text
                selectable
                style={{
                  color: theme.colors.foreground,
                  fontFamily: monoFont,
                  fontSize: 12,
                }}
              >
                {line}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export function Diff({ props }: { props: Props }) {
  const { theme, monoFont } = useUiRuntime();
  const patch = text(props.patch);
  const lines = patch.split("\n");

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <ScrollView horizontal nestedScrollEnabled style={{ width: "100%", minWidth: 0 }}>
        <View style={{ paddingVertical: 8, minWidth: "100%" }}>
          {lines.map((line, idx) => {
            const added = line.startsWith("+") && !line.startsWith("+++");
            const removed = line.startsWith("-") && !line.startsWith("---");
            const hunk = line.startsWith("@@");
            const color = added
              ? theme.colors.statusSuccess
              : removed
                ? theme.colors.statusDanger
                : hunk
                  ? theme.colors.accent
                  : theme.colors.foreground;
            return (
              <View
                key={idx}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 1,
                }}
              >
                <Text
                  selectable
                  style={{
                    color,
                    fontFamily: monoFont,
                    fontSize: 12,
                    lineHeight: 17,
                  }}
                >
                  {line}
                </Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
