import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  MessageSquarePlus,
  Search,
} from "lucide-react-native";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownTrigger,
  SkeletonLines,
  buildSettingsHostSectionRoute,
  draftAgentMessage,
  openExternalUrl,
  router,
  useSessionStore,
  type Href,
  type Theme,
  CODE_SURFACE_DATASET,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { buildAskDraft, type AskSubject, type SeverityTone } from "./model";
import type { SignozRequestError } from "./data";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedSearch = withUnistyles(Search);
const ThemedArrowLeft = withUnistyles(ArrowLeft);

// ── layout ──────────────────────────────────────────────────────────────

/** A titled card: surface1, 1 px border, 14 px radius (spec 38 §4.6). */
export function Card({
  title,
  actions,
  children,
  style,
  testID,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View style={[styles.card, style]} testID={testID}>
      {title || actions ? (
        <View style={styles.cardHead}>
          {title ? (
            <Text style={styles.cardTitle} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {actions ? <View style={styles.cardActions}>{actions}</View> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

/** A detail page's back link + title row, with the entity actions on the right. */
export function DetailHeader({
  backLabel,
  onBack,
  title,
  subtitle,
  actions,
  testID,
}: {
  backLabel: string;
  onBack: () => void;
  title: string;
  subtitle?: string | null;
  actions?: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.detailHeader} testID={testID}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        style={styles.backLink}
        testID="signoz-detail-back"
      >
        <ThemedArrowLeft size={16} uniProps={mutedIcon} />
        <Text style={styles.backText}>{backLabel}</Text>
      </Pressable>
      <View style={styles.detailTitleRow}>
        <View style={styles.detailTitleBlock}>
          <Text style={styles.detailTitle} numberOfLines={2} selectable>
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.detailSubtitle} numberOfLines={2} selectable>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {actions ? <View style={styles.detailActions}>{actions}</View> : null}
      </View>
    </View>
  );
}

/** A bordered table surface: SigNoz's tables sit in one framed block. */
export function TableFrame({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.tableFrame} testID={testID}>
      {children}
    </View>
  );
}

/** Table footer line: "3 services", "1 of 1 exception". */
export function TableFooter({ text }: { text: string }) {
  return <Text style={styles.tableFooter}>{text}</Text>;
}

/** Table column header row (desktop only; phones use two-line rows). */
export function ColumnHeader({ children }: { children: ReactNode }) {
  return <View style={styles.columnHeader}>{children}</View>;
}

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

/** Sorts rows by the getter of the active column; numbers numerically, text by locale. */
export function sortRows<T>(
  rows: readonly T[],
  sort: SortState | null,
  getters: Record<string, (row: T) => number | string>,
): T[] {
  if (!sort || !getters[sort.key]) return [...rows];
  const get = getters[sort.key];
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = get(a);
    const right = get(b);
    if (typeof left === "number" && typeof right === "number") return (left - right) * sign;
    return String(left).localeCompare(String(right)) * sign;
  });
}

/** Clicking a column cycles descending → ascending → off, like SigNoz's table headers. */
export function useSort(initial: SortState | null): [SortState | null, (key: string) => void] {
  const [sort, setSort] = useState<SortState | null>(initial);
  const toggle = useCallback((key: string) => {
    setSort((current) => {
      if (!current || current.key !== key) return { key, dir: "desc" };
      if (current.dir === "desc") return { key, dir: "asc" };
      return null;
    });
  }, []);
  return [sort, toggle];
}

/** A table header cell; with `sortKey` it is a button that sorts by that column. */
export function HeaderCell({
  label,
  flex,
  width,
  align,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  flex?: number;
  width?: number;
  align?: "left" | "right";
  sortKey?: string;
  sort?: SortState | null;
  onSort?: (key: string) => void;
}) {
  const press = useCallback(() => {
    if (sortKey && onSort) onSort(sortKey);
  }, [onSort, sortKey]);
  const boxStyle = [flex ? { flex } : null, width ? { width } : null];
  const text = (
    <Text style={[styles.headerCell, align === "right" ? styles.right : null]} numberOfLines={2}>
      {label}
    </Text>
  );
  if (!sortKey || !onSort) return <View style={[styles.headerBox, ...boxStyle]}>{text}</View>;
  const active = sort?.key === sortKey ? sort.dir : null;
  return (
    <Pressable
      onPress={press}
      style={[
        styles.headerBox,
        styles.headerSortable,
        align === "right" ? styles.headerRight : null,
        ...boxStyle,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={`signoz-sort-${sortKey}`}
    >
      {text}
      {active === "asc" ? (
        <ThemedSortUp size={12} uniProps={active ? foregroundIcon : mutedIcon} />
      ) : null}
      {active === "desc" ? <ThemedSortDown size={12} uniProps={foregroundIcon} /> : null}
      {active === null ? <ThemedSortBoth size={12} uniProps={mutedIcon} /> : null}
    </Pressable>
  );
}
const ThemedSortUp = withUnistyles(ArrowUp);
const ThemedSortDown = withUnistyles(ArrowDown);
const ThemedSortBoth = withUnistyles(ArrowUpDown);

/** A 44 px table row with a 1 px divider (two-line rows grow to 56 px). */
export function TableRow({
  onPress,
  children,
  selected,
  twoLine,
  testID,
  accessibilityLabel,
}: {
  onPress?: () => void;
  children: ReactNode;
  selected?: boolean;
  twoLine?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const content = [
    styles.row,
    twoLine ? styles.rowTwoLine : null,
    selected ? styles.rowSelected : null,
  ];
  if (!onPress) {
    return (
      <View style={content} testID={testID}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      style={content}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}

export function Cell({
  children,
  flex,
  width,
  align,
  muted,
  mono,
  danger,
}: {
  children: ReactNode;
  flex?: number;
  width?: number;
  align?: "left" | "right";
  muted?: boolean;
  mono?: boolean;
  danger?: boolean;
}) {
  return (
    <Text
      style={[
        styles.cell,
        flex ? { flex } : null,
        width ? { width } : null,
        align === "right" ? styles.right : null,
        muted ? styles.muted : null,
        mono ? styles.mono : null,
        danger ? styles.dangerText : null,
      ]}
      numberOfLines={1}
      dataSet={mono ? CODE_SURFACE_DATASET : undefined}
    >
      {children}
    </Text>
  );
}

// ── chips ───────────────────────────────────────────────────────────────

export type ChipTone = SeverityTone | "success";

/** Status chip: 14 px 500, 2 × 8 px padding, 4 px radius, the status text/background pairs. */
export function ToneChip({
  label,
  tone,
  testID,
}: {
  label: string;
  tone: ChipTone;
  testID?: string;
}) {
  return (
    <View style={[styles.chip, chipBackground(tone)]} testID={testID}>
      <Text style={[styles.chipText, chipText(tone)]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function chipBackground(tone: ChipTone) {
  if (tone === "danger") return styles.chipDanger;
  if (tone === "warning") return styles.chipWarning;
  if (tone === "success") return styles.chipSuccess;
  if (tone === "info") return styles.chipInfo;
  return styles.chipMuted;
}

function chipText(tone: ChipTone) {
  if (tone === "danger") return styles.chipTextDanger;
  if (tone === "warning") return styles.chipTextWarning;
  if (tone === "success") return styles.chipTextSuccess;
  if (tone === "info") return styles.chipTextInfo;
  return styles.chipTextMuted;
}

// ── inputs ──────────────────────────────────────────────────────────────

/** The page search field: 46 px (40 on phones), 10 px radius, 18 px magnifier (spec 38 §4.6). */
export function SearchField({
  value,
  onChangeText,
  onSubmit,
  placeholder,
  compact,
  testID,
  mono,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  placeholder: string;
  compact?: boolean;
  testID?: string;
  mono?: boolean;
}) {
  return (
    <View style={[styles.search, compact ? styles.searchCompact : null]}>
      <ThemedSearch size={18} uniProps={mutedIcon} />
      <ThemedInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        style={[styles.searchInput, mono ? styles.mono : null]}
        dataSet={mono ? CODE_SURFACE_DATASET : undefined}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        testID={testID}
      />
    </View>
  );
}
const ThemedInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

// ── states ──────────────────────────────────────────────────────────────

export function LoadingState({ testID }: { testID?: string }) {
  return (
    <View style={styles.loading} testID={testID ?? "signoz-loading"}>
      <SkeletonLines count={6} lineHeight={14} />
    </View>
  );
}

export function EmptyText({ text, testID }: { text: string; testID?: string }) {
  return (
    <Text style={styles.empty} testID={testID}>
      {text}
    </Text>
  );
}

/** A failed request, worded by its error code, with the way out when there is one. */
export function ErrorState({
  serverId,
  error,
  onRetry,
}: {
  serverId: string;
  error: SignozRequestError;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const openSettings = useCallback(
    () => router.navigate(buildSettingsHostSectionRoute(serverId, "plugins") as Href),
    [serverId],
  );
  const code = error.code ?? "";
  const needsSignIn = code === "sign_in_again" || code === "unauthorized";
  const title = t(`signozCockpit.errors.${errorTitleKey(code)}`);
  return (
    <View style={styles.errorBox} testID={`signoz-error-${code || "generic"}`}>
      <Text style={styles.errorTitle}>{title}</Text>
      <Text style={styles.errorBody} selectable>
        {error.message}
      </Text>
      <View style={styles.errorActions}>
        {needsSignIn ? (
          <Button size="sm" variant="default" onPress={openSettings} testID="signoz-error-sign-in">
            {code === "sign_in_again"
              ? t("signozCockpit.signInAgain")
              : t("signozCockpit.openSettings")}
          </Button>
        ) : null}
        {onRetry && !needsSignIn ? (
          <Button size="sm" variant="secondary" onPress={onRetry} testID="signoz-error-retry">
            {t("signozCockpit.retry")}
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function errorTitleKey(code: string): string {
  switch (code) {
    case "sign_in_again":
    case "unauthorized":
    case "forbidden":
    case "unreachable":
    case "unsupported":
    case "not_found":
    case "no_connection":
    case "read_only":
    case "plugin_disabled":
      return code;
    default:
      return "generic";
  }
}

// ── entity actions ──────────────────────────────────────────────────────

/**
 * "Open in SigNoz" and "Ask agent about this" for one entity. Ask drafts the entity's context into
 * a new agent or the focused agent's composer; it never sends.
 */
export function EntityActions({
  serverId,
  webUrl,
  subject,
  connectionName,
  rangeLabel,
  compact,
}: {
  serverId: string;
  webUrl: string | null;
  subject: AskSubject;
  connectionName: string;
  rangeLabel: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const focused = useSessionStore((state) => {
    const session = state.sessions[serverId];
    const agentId = session?.focusedAgentId ?? null;
    if (!agentId) return null;
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    if (!agent || agent.archivedAt) return null;
    return { id: agentId, title: agent.title?.trim() || t("signozCockpit.ask.untitledAgent") };
  });
  const focusedId = focused?.id ?? null;
  const focusedTitle = focused?.title ?? null;
  const text = useMemo(
    () => buildAskDraft(subject, connectionName, rangeLabel),
    [connectionName, rangeLabel, subject],
  );
  const open = useCallback(() => {
    if (webUrl) void openExternalUrl(webUrl);
  }, [webUrl]);
  const askNew = useCallback(() => draftAgentMessage({ serverId, text }), [serverId, text]);
  const askFocused = useCallback(() => {
    if (focusedId) draftAgentMessage({ serverId, text, agentId: focusedId });
  }, [focusedId, serverId, text]);
  return (
    <View style={styles.entityActions}>
      {webUrl ? (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={ExternalLink}
          onPress={open}
          testID="signoz-open-in-signoz"
          accessibilityLabel={t("signozCockpit.openInSignoz")}
        >
          {compact ? null : t("signozCockpit.openInSignoz")}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger style={styles.askTrigger} testID="signoz-ask-agent">
          <ThemedAskIcon size={16} uniProps={foregroundIcon} />
          {compact ? null : <Text style={styles.askText}>{t("signozCockpit.ask.button")}</Text>}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" width={300}>
          <DropdownMenuItem
            onSelect={askNew}
            description={t("signozCockpit.ask.newAgentHint")}
            testID="signoz-ask-new-agent"
          >
            {t("signozCockpit.ask.newAgent")}
          </DropdownMenuItem>
          {focusedId && focusedTitle ? (
            <DropdownMenuItem
              onSelect={askFocused}
              description={t("signozCockpit.ask.focusedAgentHint")}
              testID="signoz-ask-focused-agent"
            >
              {t("signozCockpit.ask.focusedAgent", { title: focusedTitle })}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}
type EntityActionsProps = Parameters<typeof EntityActions>[0];

/** `EntityActions` as a memoized element, for `actions` props. `subject` must be memoized. */
export function useEntityActionsNode(props: EntityActionsProps): ReactElement {
  const { serverId, webUrl, subject, connectionName, rangeLabel, compact } = props;
  return useMemo(
    () => (
      <EntityActions
        serverId={serverId}
        webUrl={webUrl}
        subject={subject}
        connectionName={connectionName}
        rangeLabel={rangeLabel}
        compact={compact}
      />
    ),
    [compact, connectionName, rangeLabel, serverId, subject, webUrl],
  );
}

const ThemedAskIcon = withUnistyles(MessageSquarePlus);
const foregroundIcon = (theme: Theme) => ({ color: theme.colors.foreground });

function PickerItem({
  value,
  selected,
  onPick,
  label,
}: {
  value: string | null;
  selected: boolean;
  onPick: (value: string | null) => void;
  label: string;
}) {
  const pick = useCallback(() => onPick(value), [onPick, value]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected}>
      {label}
    </DropdownMenuItem>
  );
}

/** A labelled dropdown of plain string options. `noneLabel` adds an "unset" choice. */
export function Picker({
  label,
  value,
  options,
  onPick,
  noneLabel,
  testID,
}: {
  label: string;
  value: string | null;
  options: readonly string[];
  onPick: (value: string | null) => void;
  noneLabel?: string;
  testID?: string;
}) {
  return (
    <View style={styles.pickerBox}>
      <Text style={styles.pickerLabel}>{label}</Text>
      <DropdownMenu>
        <DropdownTrigger style={styles.picker} testID={testID}>
          <Text style={styles.pickerText} numberOfLines={1}>
            {value ?? noneLabel ?? "–"}
          </Text>
        </DropdownTrigger>
        <DropdownMenuContent align="start" width={240} scrollable maxHeight={320}>
          {noneLabel ? (
            <PickerItem value={null} selected={value === null} onPick={onPick} label={noneLabel} />
          ) : null}
          {options.map((option) => (
            <PickerItem
              key={option}
              value={option}
              selected={value === option}
              onPick={onPick}
              label={option}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

// ── key/value ───────────────────────────────────────────────────────────

export function KeyValueList({
  entries,
  emptyText,
  testID,
}: {
  entries: readonly [string, string][];
  emptyText: string;
  testID?: string;
}) {
  if (entries.length === 0) return <EmptyText text={emptyText} />;
  return (
    <View testID={testID}>
      {entries.map(([key, value]) => (
        <View key={key} style={styles.kvRow} dataSet={CODE_SURFACE_DATASET}>
          <Text style={styles.kvKey} numberOfLines={2} selectable>
            {key}
          </Text>
          <Text style={styles.kvValue} selectable>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function sortedEntries(map: Record<string, string>): [string, string][] {
  return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
}

const styles = StyleSheet.create((theme: Theme) => ({
  card: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 14,
    padding: theme.spacing[4],
    gap: theme.spacing[3],
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], minHeight: 24 },
  cardTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  cardActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  detailHeader: { gap: theme.spacing[2], marginBottom: theme.spacing[4] },
  backLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    alignSelf: "flex-start",
    paddingVertical: theme.spacing[1],
  },
  backText: { fontSize: 14, color: theme.colors.foregroundMuted },
  detailTitleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  detailTitleBlock: { flex: 1, minWidth: 200, gap: 2 },
  detailTitle: {
    fontSize: 18,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  detailSubtitle: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
  },
  detailActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  columnHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  headerBox: { justifyContent: "center" },
  tableFrame: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  tableFooter: {
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
    paddingVertical: theme.spacing[2],
  },
  headerSortable: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
  },
  headerRight: { justifyContent: "flex-end" },
  headerCell: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowTwoLine: { minHeight: 56, paddingVertical: theme.spacing[2] },
  rowSelected: { backgroundColor: theme.colors.selectedRow },
  cell: { fontSize: 14, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  right: { textAlign: "right" },
  muted: { color: theme.colors.foregroundMuted },
  mono: { fontFamily: theme.fontFamily.mono, fontSize: 13 },
  dangerText: { color: theme.colors.statusDanger },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, alignSelf: "flex-start" },
  chipText: { fontSize: 14, fontWeight: theme.fontWeight.medium },
  chipDanger: { backgroundColor: theme.colors.statusDangerBackground },
  chipWarning: { backgroundColor: theme.colors.statusWarningBackground },
  chipSuccess: { backgroundColor: theme.colors.statusSuccessBackground },
  chipInfo: { backgroundColor: theme.colors.surface2 },
  chipMuted: { backgroundColor: theme.colors.surface2 },
  chipTextDanger: { color: theme.colors.statusDanger },
  chipTextWarning: { color: theme.colors.statusWarning },
  chipTextSuccess: { color: theme.colors.statusSuccess },
  chipTextInfo: { color: theme.colors.terminal.blue },
  chipTextMuted: { color: theme.colors.foregroundMuted },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 46,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 220,
  },
  searchCompact: { height: 40, minWidth: 0 },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: theme.colors.foreground,
    paddingVertical: 0,
  },
  loading: { paddingVertical: theme.spacing[4] },
  empty: {
    fontSize: 14,
    color: theme.colors.foregroundMuted,
    paddingVertical: theme.spacing[6],
    textAlign: "center",
  },
  errorBox: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 12,
    padding: theme.spacing[4],
    gap: theme.spacing[2],
    backgroundColor: theme.colors.statusDangerBackground,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.statusDanger,
  },
  errorBody: { fontSize: 13, color: theme.colors.foreground },
  errorActions: { flexDirection: "row", gap: theme.spacing[2] },
  entityActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  askTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 32,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  askText: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  pickerBox: { gap: 4 },
  pickerLabel: { fontSize: 12, color: theme.colors.foregroundMuted },
  picker: {
    height: 32,
    minWidth: 120,
    maxWidth: 240,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    justifyContent: "center",
  },
  pickerText: { fontSize: 14, color: theme.colors.foreground, flexShrink: 1 },
  kvRow: {
    flexDirection: "row",
    gap: theme.spacing[3],
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  kvKey: {
    width: "38%",
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
  },
  kvValue: {
    flex: 1,
    fontSize: 12,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
}));
