import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Filter,
  RotateCcw,
  type LucideIcon,
} from "lucide-react-native";
import {
  AdaptiveModalSheet,
  Button,
  type Theme,
  CODE_SURFACE_DATASET,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitContext } from "./context";
import { useSignoz } from "./data";
import {
  applyCompletion,
  combineFilter,
  completionAt,
  formatCompact,
  type FacetExclusions,
  type QueryCompletion,
} from "./model";

// The explorer frame SigNoz uses for Logs, Traces and Exceptions: a "Filters" facet column on the
// left, view tabs and the query bar on top, results below. Re-drawn with the app's tokens.

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const accentIcon = (theme: Theme) => ({ color: theme.colors.accentForeground });
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedCheck = withUnistyles(Check);
const ThemedReset = withUnistyles(RotateCcw);
const ThemedFilter = withUnistyles(Filter);

// Shared accessibility states (stable references for the react-perf lint).
const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;
const CHECKED = { checked: true } as const;
const UNCHECKED = { checked: false } as const;
const EXPANDED = { expanded: true } as const;
const COLLAPSED = { expanded: false } as const;

// ── layout ──────────────────────────────────────────────────────────────

/**
 * Facets beside the results on desktop; on phones the facets move into a sheet opened from the
 * toolbar's "Filters" button.
 */
export function ExplorerLayout({
  ctx,
  facets,
  children,
  facetsOpen,
  onCloseFacets,
  testID,
}: {
  ctx: CockpitContext;
  facets: ReactNode;
  children: ReactNode;
  facetsOpen: boolean;
  onCloseFacets: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const header = useMemo(() => ({ title: t("signozCockpit.explorer.filters") }), [t]);
  if (ctx.compact) {
    return (
      <View style={styles.compactRoot} testID={testID}>
        {children}
        <AdaptiveModalSheet
          header={header}
          visible={facetsOpen}
          onClose={onCloseFacets}
          testID="signoz-facets-sheet"
        >
          {facets}
        </AdaptiveModalSheet>
      </View>
    );
  }
  return (
    <View style={styles.layout} testID={testID}>
      <ScrollView style={styles.facetColumn} contentContainerStyle={styles.facetContent}>
        {facets}
      </ScrollView>
      <View style={styles.main}>{children}</View>
    </View>
  );
}

/** "Filters" button for phones, where the facet column is a sheet. */
export function FacetsButton({ onPress, count }: { onPress: () => void; count: number }) {
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onPress}
      style={styles.facetsButton}
      accessibilityRole="button"
      testID="signoz-facets-open"
    >
      <ThemedFilter size={14} uniProps={mutedIcon} />
      <Text style={styles.facetsButtonText}>
        {count > 0
          ? t("signozCockpit.explorer.filtersCount", { count })
          : t("signozCockpit.explorer.filters")}
      </Text>
    </Pressable>
  );
}

// ── view tabs ───────────────────────────────────────────────────────────

export interface ViewTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

function ViewTabButton<T extends string>({
  tab,
  active,
  onPick,
}: {
  tab: ViewTab<T>;
  active: boolean;
  onPick: (id: T) => void;
}) {
  const pick = useCallback(() => onPick(tab.id), [onPick, tab.id]);
  const Icon = useMemo(() => withUnistyles(tab.icon), [tab.icon]);
  return (
    <Pressable
      onPress={pick}
      style={[styles.tab, active ? styles.tabActive : null]}
      accessibilityRole="tab"
      accessibilityState={active ? SELECTED : UNSELECTED}
      testID={`signoz-view-${tab.id}`}
    >
      <Icon size={14} uniProps={active ? accentIcon : mutedIcon} />
      <Text style={[styles.tabText, active ? styles.tabTextActive : null]}>{tab.label}</Text>
    </Pressable>
  );
}

/** "List View / Time Series / Table" — the explorer's result views. */
export function ViewTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly ViewTab<T>[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {tabs.map((tab) => (
        <ViewTabButton key={tab.id} tab={tab} active={tab.id === value} onPick={onChange} />
      ))}
    </View>
  );
}

// ── query bar ───────────────────────────────────────────────────────────

function SuggestionRow({
  label,
  detail,
  onPick,
}: {
  label: string;
  detail?: string;
  onPick: (label: string) => void;
}) {
  const pick = useCallback(() => onPick(label), [label, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={styles.suggestion}
      accessibilityRole="button"
      testID={`signoz-suggest-${label}`}
    >
      <Text style={styles.suggestionText} numberOfLines={1} dataSet={CODE_SURFACE_DATASET}>
        {label}
      </Text>
      {detail ? <Text style={styles.suggestionDetail}>{detail}</Text> : null}
    </Pressable>
  );
}

/**
 * The SigNoz filter query bar (its search syntax: `key = 'v' AND key2 IN ['a','b']`). Suggests
 * field keys from `signoz.fields.keys` and values after an operator from `signoz.fields.values`.
 * Enter runs the query.
 */
export function QueryBar({
  ctx,
  signal,
  value,
  onChange,
  onRun,
  placeholder,
  testID,
}: {
  ctx: CockpitContext;
  signal: "logs" | "traces";
  value: string;
  onChange: (text: string) => void;
  onRun: () => void;
  placeholder: string;
  testID?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [completion, setCompletion] = useState<QueryCompletion>(null);
  useEffect(() => {
    const timer = setTimeout(() => setCompletion(focused ? completionAt(value) : null), 200);
    return () => clearTimeout(timer);
  }, [focused, value]);
  const keys = useSignoz(
    ctx.serverId,
    "signoz.fields.keys.request",
    completion?.kind === "key"
      ? { connectionId: ctx.connectionId, signal, search: completion.prefix, limit: 12 }
      : null,
  );
  const values = useSignoz(
    ctx.serverId,
    "signoz.fields.values.request",
    completion?.kind === "value"
      ? {
          connectionId: ctx.connectionId,
          signal,
          name: completion.key,
          search: completion.prefix,
          limit: 12,
        }
      : null,
  );
  const suggestions = useMemo(() => {
    if (completion?.kind === "key") {
      const seen = new Set<string>();
      return (keys.data?.keys ?? [])
        .filter((key) => !seen.has(key.name) && seen.add(key.name))
        .map((key) => ({ label: key.name, detail: key.fieldDataType || key.fieldContext }));
    }
    if (completion?.kind === "value")
      return (values.data?.values ?? []).map((label) => ({ label, detail: "" }));
    return [];
  }, [completion?.kind, keys.data, values.data]);
  const pick = useCallback(
    (label: string) => {
      if (completion) onChange(applyCompletion(value, completion, label));
      setCompletion(null);
    },
    [completion, onChange, value],
  );
  const focus = useCallback(() => setFocused(true), []);
  // Leave time for a suggestion press to land before the list closes.
  const blur = useCallback(() => setTimeout(() => setFocused(false), 150), []);
  return (
    <View style={styles.queryWrap}>
      <ThemedQueryInput
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onRun}
        onFocus={focus}
        onBlur={blur}
        placeholder={placeholder}
        style={styles.queryInput}
        dataSet={CODE_SURFACE_DATASET}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="search"
        testID={testID}
      />
      {focused && suggestions.length > 0 ? (
        <View style={styles.suggestions} testID="signoz-query-suggestions">
          {suggestions.map((entry) => (
            <SuggestionRow
              key={entry.label}
              label={entry.label}
              detail={entry.detail}
              onPick={pick}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
const ThemedQueryInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundExtraMuted,
}));

// ── facets ──────────────────────────────────────────────────────────────

export interface FacetField {
  key: string;
  label: string;
  /** Open when the panel first shows (SigNoz opens Severity and Environment). */
  open?: boolean;
}

export function Checkbox({ checked }: { checked: boolean }) {
  return (
    <View style={[styles.checkbox, checked ? styles.checkboxOn : null]}>
      {checked ? <ThemedCheck size={11} uniProps={accentIcon} strokeWidth={3} /> : null}
    </View>
  );
}

function FacetValueRow({
  field,
  value,
  count,
  checked,
  onToggle,
}: {
  field: string;
  value: string;
  count: number | null;
  checked: boolean;
  onToggle: (field: string, value: string) => void;
}) {
  const toggle = useCallback(() => onToggle(field, value), [field, onToggle, value]);
  return (
    <Pressable
      onPress={toggle}
      style={styles.facetValue}
      accessibilityRole="checkbox"
      accessibilityState={checked ? CHECKED : UNCHECKED}
      testID={`signoz-facet-${field}-${value}`}
    >
      <Checkbox checked={checked} />
      <Text
        style={[styles.facetValueText, checked ? null : styles.facetValueOff]}
        numberOfLines={1}
      >
        {value || "(empty)"}
      </Text>
      {count !== null ? <Text style={styles.facetCount}>{formatCompact(count)}</Text> : null}
    </Pressable>
  );
}

function FacetGroup({
  ctx,
  signal,
  field,
  expression,
  exclusions,
  onToggle,
}: {
  ctx: CockpitContext;
  signal: "logs" | "traces";
  field: FacetField;
  expression: string;
  exclusions: FacetExclusions;
  onToggle: (field: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(field.open === true);
  const toggleOpen = useCallback(() => setOpen((value) => !value), []);
  // Counts ignore this facet's own exclusions, so an unticked value stays listed.
  const counts = useSignoz(
    ctx.serverId,
    "signoz.query.aggregate.request",
    open
      ? {
          connectionId: ctx.connectionId,
          start_ms: ctx.range.start_ms,
          end_ms: ctx.range.end_ms,
          signal,
          aggregations: ["count()"],
          groupBy: [field.key],
          filter: combineFilter(expression, exclusions, field.key),
          requestType: "scalar",
          limit: 30,
        }
      : null,
  );
  const rows = useMemo(() => {
    const result = counts.data?.result;
    if (!result || result.kind !== "scalar") return [];
    const keyIndex = result.columns.findIndex((column) => column.kind === "group");
    const countIndex = result.columns.findIndex((column) => column.kind === "aggregation");
    return result.rows
      .map((row) => ({ value: String(row[keyIndex] ?? ""), count: Number(row[countIndex] ?? 0) }))
      .filter((row) => row.value !== "" && row.value !== "<nil>");
  }, [counts.data]);
  const excluded = exclusions[field.key] ?? [];
  return (
    <View style={styles.facetGroup}>
      <Pressable
        onPress={toggleOpen}
        style={styles.facetHead}
        accessibilityRole="button"
        accessibilityState={open ? EXPANDED : COLLAPSED}
        testID={`signoz-facet-group-${field.key}`}
      >
        {open ? (
          <ThemedChevronDown size={14} uniProps={mutedIcon} />
        ) : (
          <ThemedChevronRight size={14} uniProps={mutedIcon} />
        )}
        <Text style={styles.facetTitle} numberOfLines={1}>
          {field.label}
        </Text>
        {excluded.length > 0 ? <View style={styles.facetActiveDot} /> : null}
      </Pressable>
      {open ? (
        <View style={styles.facetValues}>
          {counts.loading ? (
            <Text style={styles.facetEmpty}>{t("signozCockpit.explorer.loadingValues")}</Text>
          ) : null}
          {counts.error ? <Text style={styles.facetEmpty}>{counts.error.message}</Text> : null}
          {!counts.loading && !counts.error && rows.length === 0 && excluded.length === 0 ? (
            <Text style={styles.facetEmpty}>{t("signozCockpit.explorer.noValues")}</Text>
          ) : null}
          {rows.map((row) => (
            <FacetValueRow
              key={row.value}
              field={field.key}
              value={row.value}
              count={row.count}
              checked={!excluded.includes(row.value)}
              onToggle={onToggle}
            />
          ))}
          {excluded
            .filter((value) => !rows.some((row) => row.value === value))
            .map((value) => (
              <FacetValueRow
                key={value}
                field={field.key}
                value={value}
                count={null}
                checked={false}
                onToggle={onToggle}
              />
            ))}
        </View>
      ) : null}
    </View>
  );
}

/** SigNoz's "Filters" column: collapsible field groups of tickable values with counts. */
export function FacetPanel({
  ctx,
  signal,
  fields,
  expression,
  exclusions,
  onToggle,
  onReset,
  inSheet = false,
}: {
  ctx: CockpitContext;
  signal: "logs" | "traces";
  fields: readonly FacetField[];
  expression: string;
  exclusions: FacetExclusions;
  onToggle: (field: string, value: string) => void;
  onReset: () => void;
  /** In the phone sheet the sheet header already says "Filters". */
  inSheet?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View testID="signoz-facets">
      <View style={styles.facetsHeader}>
        <Text style={styles.facetsHeaderText}>
          {inSheet ? "" : t("signozCockpit.explorer.filters")}
        </Text>
        <Pressable
          onPress={onReset}
          accessibilityRole="button"
          accessibilityLabel={t("signozCockpit.explorer.resetFilters")}
          style={styles.iconButton}
          testID="signoz-facets-reset"
        >
          <ThemedReset size={14} uniProps={mutedIcon} />
        </Pressable>
      </View>
      {fields.map((field) => (
        <FacetGroup
          key={field.key}
          ctx={ctx}
          signal={signal}
          field={field}
          expression={expression}
          exclusions={exclusions}
          onToggle={onToggle}
        />
      ))}
    </View>
  );
}

/** Facets whose values and counts come with the page (exceptions): no query per group. */
export function LocalFacetPanel({
  fields,
  values,
  exclusions,
  onToggle,
  onReset,
  inSheet = false,
}: {
  fields: readonly FacetField[];
  values: Readonly<Record<string, readonly { value: string; count: number }[]>>;
  exclusions: FacetExclusions;
  onToggle: (field: string, value: string) => void;
  onReset: () => void;
  /** In the phone sheet the sheet header already says "Filters". */
  inSheet?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View testID="signoz-facets">
      <View style={styles.facetsHeader}>
        <Text style={styles.facetsHeaderText}>
          {inSheet ? "" : t("signozCockpit.explorer.filters")}
        </Text>
        <Pressable
          onPress={onReset}
          accessibilityRole="button"
          accessibilityLabel={t("signozCockpit.explorer.resetFilters")}
          style={styles.iconButton}
          testID="signoz-facets-reset"
        >
          <ThemedReset size={14} uniProps={mutedIcon} />
        </Pressable>
      </View>
      {fields.map((field) => (
        <LocalFacetGroup
          key={field.key}
          field={field}
          rows={values[field.key] ?? []}
          excluded={exclusions[field.key] ?? []}
          onToggle={onToggle}
        />
      ))}
    </View>
  );
}

function LocalFacetGroup({
  field,
  rows,
  excluded,
  onToggle,
}: {
  field: FacetField;
  rows: readonly { value: string; count: number }[];
  excluded: readonly string[];
  onToggle: (field: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(field.open === true);
  const toggleOpen = useCallback(() => setOpen((value) => !value), []);
  return (
    <View style={styles.facetGroup}>
      <Pressable
        onPress={toggleOpen}
        style={styles.facetHead}
        accessibilityRole="button"
        testID={`signoz-facet-group-${field.key}`}
      >
        {open ? (
          <ThemedChevronDown size={14} uniProps={mutedIcon} />
        ) : (
          <ThemedChevronRight size={14} uniProps={mutedIcon} />
        )}
        <Text style={styles.facetTitle} numberOfLines={1}>
          {field.label}
        </Text>
        {excluded.length > 0 ? <View style={styles.facetActiveDot} /> : null}
      </Pressable>
      {open ? (
        <View style={styles.facetValues}>
          {rows.length === 0 ? (
            <Text style={styles.facetEmpty}>{t("signozCockpit.explorer.noValues")}</Text>
          ) : null}
          {rows.map((row) => (
            <FacetValueRow
              key={row.value}
              field={field.key}
              value={row.value}
              count={row.count}
              checked={!excluded.includes(row.value)}
              onToggle={onToggle}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Facet exclusions state: tick/untick a value, reset all. */
export function useFacetExclusions(): {
  exclusions: FacetExclusions;
  toggle: (field: string, value: string) => void;
  reset: () => void;
  count: number;
} {
  const [exclusions, setExclusions] = useState<FacetExclusions>({});
  const toggle = useCallback((field: string, value: string) => {
    setExclusions((previous) => {
      const current = previous[field] ?? [];
      const next = current.includes(value)
        ? current.filter((entry) => entry !== value)
        : [...current, value];
      return { ...previous, [field]: next };
    });
  }, []);
  const reset = useCallback(() => setExclusions({}), []);
  const count = Object.values(exclusions).filter((values) => values.length > 0).length;
  return { exclusions, toggle, reset, count };
}

// ── toolbar ─────────────────────────────────────────────────────────────

export function Toolbar({ children }: { children: ReactNode }) {
  return <View style={styles.toolbar}>{children}</View>;
}

export function ToolbarSpacer() {
  return <View style={styles.spacer} />;
}

export function RunQueryButton({ onPress, compact }: { onPress: () => void; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" variant="default" onPress={onPress} testID="signoz-run-query">
      {compact ? t("signozCockpit.explorer.run") : t("signozCockpit.explorer.runQuery")}
    </Button>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  layout: {
    flex: 1,
    flexDirection: "row",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  compactRoot: { flex: 1 },
  facetColumn: {
    width: 248,
    flexGrow: 0,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
  facetContent: { paddingBottom: theme.spacing[6] },
  main: { flex: 1, minWidth: 0 },
  facetsButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  facetsButtonText: { fontSize: 13, color: theme.colors.foreground },
  tabs: {
    flexDirection: "row",
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  tabActive: { backgroundColor: theme.colors.accent },
  tabText: { fontSize: 13, color: theme.colors.foreground },
  tabTextActive: { color: theme.colors.accentForeground, fontWeight: theme.fontWeight.medium },
  queryWrap: { position: "relative", zIndex: 5 },
  queryInput: {
    height: 40,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
  },
  suggestions: {
    position: "absolute",
    top: 42,
    left: 0,
    right: 0,
    maxWidth: 520,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.md,
  },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 30,
    paddingHorizontal: theme.spacing[3],
  },
  suggestionText: {
    flex: 1,
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  suggestionDetail: { fontSize: 11, color: theme.colors.foregroundMuted },
  facetsHeader: {
    flexDirection: "row",
    alignItems: "center",
    height: 44,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  facetsHeaderText: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  iconButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  facetGroup: { borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  facetHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 40,
    paddingHorizontal: theme.spacing[3],
  },
  facetTitle: { flex: 1, fontSize: 13, color: theme.colors.foreground },
  facetActiveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accent },
  facetValues: { paddingBottom: theme.spacing[2] },
  facetValue: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 30,
    paddingLeft: theme.spacing[6],
    paddingRight: theme.spacing[3],
  },
  facetValueText: { flex: 1, fontSize: 13, color: theme.colors.foreground },
  facetValueOff: { color: theme.colors.foregroundMuted },
  facetCount: { fontSize: 12, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  facetEmpty: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    paddingLeft: theme.spacing[6],
    paddingVertical: 6,
  },
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: theme.colors.borderAccent,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface1,
  },
  checkboxOn: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    minHeight: 44,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  spacer: { flex: 1 },
}));
