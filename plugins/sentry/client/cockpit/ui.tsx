import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MessageSquarePlus,
  Search,
} from "lucide-react-native";
import {
  Button,
  CODE_SURFACE_DATASET,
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
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { buildAskDraft, colorSlot, formatAge, keyed, type AskSubject } from "./model";
import type { SentryLevel } from "./types";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foregroundIcon = (theme: Theme) => ({ color: theme.colors.foreground });
const ThemedSearch = withUnistyles(Search);
const ThemedArrowLeft = withUnistyles(ArrowLeft);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedSortUp = withUnistyles(ArrowUp);
const ThemedSortDown = withUnistyles(ArrowDown);
const ThemedAskIcon = withUnistyles(MessageSquarePlus);

// ── Sentry's semantic palette ──────────────────────────────────────────
// Level and status hues follow Sentry's own (`ErrorLevel`, check-in and alert colours); surfaces,
// borders, text and spacing come from the app theme.

export const LEVEL_COLORS: Record<SentryLevel, string> = {
  fatal: "#F55459",
  error: "#FF7738",
  warning: "#F5B000",
  info: "#7553FF",
  sample: "#7553FF",
  debug: "#898294",
  unknown: "#898294",
};

export const STATUS_COLORS = {
  ok: "#2BA185",
  error: "#F55459",
  missed: "#F5B000",
  timeout: "#FF7738",
  in_progress: "#7553FF",
  unknown: "#898294",
  critical: "#F55459",
  warning: "#F5B000",
  resolved: "#2BA185",
  disabled: "#898294",
} as const;

/** Project/op categorical hues, Sentry's chart palette order. */
export const CATEGORICAL = [
  "#7553FF",
  "#3C74DD",
  "#2BA185",
  "#F5B000",
  "#FF7738",
  "#F55459",
  "#E1567C",
  "#9E86FF",
  "#53B5E5",
  "#8DBD4A",
];

// Stable accessibility states, so rows don't allocate a new object each render.
export const A11Y_SELECTED = { selected: true } as const;
export const A11Y_UNSELECTED = { selected: false } as const;
export const A11Y_EXPANDED = { expanded: true } as const;
export const A11Y_COLLAPSED = { expanded: false } as const;
export const A11Y_CHECKED = { checked: true } as const;
export const A11Y_UNCHECKED = { checked: false } as const;

export function categoricalColor(name: string): string {
  return CATEGORICAL[colorSlot(name, CATEGORICAL.length)];
}

// ── time ───────────────────────────────────────────────────────────────

/** "5min ago" / "just now" with the viewer's clock. */
export function useAgo(): (ms: number | null | undefined) => string {
  const { t } = useTranslation();
  return useCallback(
    (ms: number | null | undefined) => {
      if (ms === null || ms === undefined) return "—";
      const age = formatAge(ms, Date.now());
      return age ? t("sentryCockpit.time.ago", { age }) : t("sentryCockpit.time.justNow");
    },
    [t],
  );
}

// ── layout ──────────────────────────────────────────────────────────────

/** A titled card: surface1, 1 px border, 12 px radius. */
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

/** Back link above a detail page ("← Issues"). */
export function BackLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.backLink}
      testID="sentry-detail-back"
    >
      <ThemedArrowLeft size={14} uniProps={mutedIcon} />
      <Text style={styles.backText}>{label}</Text>
    </Pressable>
  );
}

/** A labelled number in a detail header: "Events 1.2k". */
export function HeaderStat({
  label,
  value,
  testID,
}: {
  label: string;
  value: string;
  testID?: string;
}) {
  return (
    <View style={styles.headerStat} testID={testID}>
      <Text style={styles.headerStatLabel}>{label}</Text>
      <Text style={styles.headerStatValue}>{value}</Text>
    </View>
  );
}

/** Sentry tables sit in one framed panel. */
export function TableFrame({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.tableFrame} testID={testID}>
      {children}
    </View>
  );
}

export function TableFooter({ text }: { text: string }) {
  return <Text style={styles.tableFooter}>{text}</Text>;
}

/** The panel header row: uppercase 12 px column titles on surface2, like Sentry's PanelHeader. */
export function ColumnHeader({ children }: { children: ReactNode }) {
  return <View style={styles.columnHeader}>{children}</View>;
}

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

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
  align?: "left" | "right" | "center";
  sortKey?: string;
  sort?: SortState | null;
  onSort?: (key: string) => void;
}) {
  const press = useCallback(() => {
    if (sortKey && onSort) onSort(sortKey);
  }, [onSort, sortKey]);
  const boxStyle = [flex ? { flex } : null, width ? { width } : null];
  let alignStyle = null;
  if (align === "right") alignStyle = styles.headerRight;
  else if (align === "center") alignStyle = styles.headerCenter;
  const active = sortKey && sort?.key === sortKey ? sort.dir : null;
  const text = (
    <Text style={[styles.headerCell, active ? styles.headerCellActive : null]} numberOfLines={1}>
      {label}
    </Text>
  );
  if (!sortKey || !onSort)
    return <View style={[styles.headerBox, alignStyle, ...boxStyle]}>{text}</View>;
  return (
    <Pressable
      onPress={press}
      style={[styles.headerBox, styles.headerSortable, alignStyle, ...boxStyle]}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={`sentry-sort-${sortKey}`}
    >
      {text}
      {active === "asc" ? <ThemedSortUp size={12} uniProps={foregroundIcon} /> : null}
      {active === "desc" ? <ThemedSortDown size={12} uniProps={foregroundIcon} /> : null}
    </Pressable>
  );
}

export function TableRow({
  onPress,
  children,
  selected,
  twoLine,
  testID,
  accessibilityLabel,
  style,
}: {
  onPress?: () => void;
  children: ReactNode;
  selected?: boolean;
  twoLine?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const content = [
    styles.row,
    twoLine ? styles.rowTwoLine : null,
    selected ? styles.rowSelected : null,
    style,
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
  strong,
}: {
  children: ReactNode;
  flex?: number;
  width?: number;
  align?: "left" | "right" | "center";
  muted?: boolean;
  mono?: boolean;
  danger?: boolean;
  strong?: boolean;
}) {
  return (
    <Text
      style={[
        styles.cell,
        flex ? { flex } : null,
        width ? { width } : null,
        align === "right" ? styles.right : null,
        align === "center" ? styles.center : null,
        muted ? styles.muted : null,
        mono ? styles.mono : null,
        danger ? styles.dangerText : null,
        strong ? styles.strong : null,
      ]}
      numberOfLines={1}
      dataSet={mono ? CODE_SURFACE_DATASET : undefined}
    >
      {children}
    </Text>
  );
}

// ── Sentry badges ───────────────────────────────────────────────────────

/** Sentry's `ErrorLevel`: a 3 px rounded colour line in front of an issue title. */
export function LevelMarker({ level, height = 14 }: { level: SentryLevel; height?: number }) {
  const { t } = useTranslation();
  return (
    <View
      style={[styles.levelMarker, { height, backgroundColor: LEVEL_COLORS[level] }]}
      accessibilityLabel={t("sentryCockpit.level.label", {
        level: t(`sentryCockpit.level.${level}`),
      })}
      testID={`sentry-level-${level}`}
    />
  );
}

/** The level as a coloured word ("Error") — issue details header. */
export function LevelBadge({ level }: { level: SentryLevel }) {
  const { t } = useTranslation();
  return (
    <View style={styles.levelBadge}>
      <View style={[styles.levelMarker, { height: 12, backgroundColor: LEVEL_COLORS[level] }]} />
      <Text style={[styles.levelBadgeText, { color: LEVEL_COLORS[level] }]}>
        {t(`sentryCockpit.level.${level}`)}
      </Text>
    </View>
  );
}

/** A square platform-coloured badge with the project's initial, then the slug. */
export function ProjectBadge({
  slug,
  hideName,
  size = 16,
}: {
  slug: string;
  hideName?: boolean;
  size?: number;
}) {
  const color = categoricalColor(slug);
  return (
    <View style={styles.projectBadge}>
      <View style={[styles.projectAvatar, { width: size, height: size, backgroundColor: color }]}>
        <Text style={[styles.projectInitial, { fontSize: Math.round(size * 0.6) }]}>
          {slug.slice(0, 1).toUpperCase()}
        </Text>
      </View>
      {hideName ? null : (
        <Text style={styles.projectSlug} numberOfLines={1}>
          {slug}
        </Text>
      )}
    </View>
  );
}

function initials(name: string): string {
  const parts = name
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

/** A round initials avatar (assignee, commit author). */
export function Avatar({ name, size = 22, team }: { name: string; size?: number; team?: boolean }) {
  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: team ? 6 : size / 2,
          backgroundColor: categoricalColor(name),
        },
      ]}
      accessibilityLabel={name}
    >
      <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.42) }]}>
        {initials(name)}
      </Text>
    </View>
  );
}

/** A small rounded tag ("Unhandled", "New", "Regressed"). */
export function Tag({ label, color, testID }: { label: string; color?: string; testID?: string }) {
  return (
    <View style={[styles.tag, color ? { borderColor: color } : null]} testID={testID}>
      <Text style={[styles.tagText, color ? { color } : null]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** A status dot + word ("● Critical"). */
export function StatusDot({
  color,
  label,
  testID,
}: {
  color: string;
  label: string;
  testID?: string;
}) {
  return (
    <View style={styles.statusDot} testID={testID}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.statusDotText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

// ── tabs and folds ──────────────────────────────────────────────────────

export interface TabItem<K extends string> {
  key: K;
  label: string;
  count?: string | null;
}

function TabButton<K extends string>({
  item,
  selected,
  onPick,
  testPrefix,
}: {
  item: TabItem<K>;
  selected: boolean;
  onPick: (key: K) => void;
  testPrefix: string;
}) {
  const press = useCallback(() => onPick(item.key), [item.key, onPick]);
  return (
    <Pressable
      onPress={press}
      style={[styles.tab, selected ? styles.tabSelected : null]}
      accessibilityRole="tab"
      accessibilityState={selected ? A11Y_SELECTED : A11Y_UNSELECTED}
      testID={`${testPrefix}-${item.key}`}
    >
      <Text style={[styles.tabText, selected ? styles.tabTextSelected : null]} numberOfLines={1}>
        {item.label}
      </Text>
      {item.count ? (
        <View style={[styles.tabCount, selected ? styles.tabCountSelected : null]}>
          <Text style={[styles.tabCountText, selected ? styles.tabCountTextSelected : null]}>
            {item.count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Sentry's underlined tab bar ("Unresolved · For Review · …", "Details · Events · Tags"). */
export function UnderlineTabs<K extends string>({
  items,
  value,
  onChange,
  testPrefix,
}: {
  items: readonly TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  testPrefix: string;
}) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {items.map((item) => (
        <TabButton
          key={item.key}
          item={item}
          selected={item.key === value}
          onPick={onChange}
          testPrefix={testPrefix}
        />
      ))}
    </View>
  );
}

/** Sentry's `FoldSection`: a section title with a chevron that folds its body. */
export function FoldSection({
  title,
  actions,
  children,
  initiallyOpen = true,
  testID,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  initiallyOpen?: boolean;
  testID?: string;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return (
    <View style={styles.fold} testID={testID}>
      <View style={styles.foldHead}>
        <Pressable
          onPress={toggle}
          style={styles.foldToggle}
          accessibilityRole="button"
          accessibilityState={open ? A11Y_EXPANDED : A11Y_COLLAPSED}
          accessibilityLabel={title}
        >
          {open ? (
            <ThemedChevronDown size={14} uniProps={mutedIcon} />
          ) : (
            <ThemedChevronRight size={14} uniProps={mutedIcon} />
          )}
          <Text style={styles.foldTitle}>{title}</Text>
        </Pressable>
        {open && actions ? <View style={styles.foldActions}>{actions}</View> : null}
      </View>
      {open ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  );
}

/** Two-state pill toggle ("App frames | Full stack"). */
export function PillToggle<K extends string>({
  options,
  value,
  onChange,
  testPrefix,
}: {
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  testPrefix: string;
}) {
  return (
    <View style={styles.pillGroup}>
      {options.map((option) => (
        <PillOption
          key={option.key}
          option={option}
          selected={option.key === value}
          onPick={onChange}
          testID={`${testPrefix}-${option.key}`}
        />
      ))}
    </View>
  );
}

function PillOption<K extends string>({
  option,
  selected,
  onPick,
  testID,
}: {
  option: { key: K; label: string };
  selected: boolean;
  onPick: (key: K) => void;
  testID: string;
}) {
  const press = useCallback(() => onPick(option.key), [onPick, option.key]);
  return (
    <Pressable
      onPress={press}
      style={[styles.pill, selected ? styles.pillSelected : null]}
      accessibilityRole="button"
      accessibilityState={selected ? A11Y_SELECTED : A11Y_UNSELECTED}
      testID={testID}
    >
      <Text style={[styles.pillText, selected ? styles.pillTextSelected : null]}>
        {option.label}
      </Text>
    </Pressable>
  );
}

// ── inputs ──────────────────────────────────────────────────────────────

export function SearchField({
  value,
  onChangeText,
  onSubmit,
  placeholder,
  compact,
  testID,
  mono,
  onFocus,
  onBlur,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  placeholder: string;
  compact?: boolean;
  testID?: string;
  mono?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <View style={[styles.search, compact ? styles.searchCompact : null]}>
      <ThemedSearch size={16} uniProps={mutedIcon} />
      <ThemedInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        onFocus={onFocus}
        onBlur={onBlur}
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
    <View style={styles.loading} testID={testID ?? "sentry-loading"}>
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

/** A failed `sentry.*` request: the daemon's error, worded by its code. */
export interface RequestFailure {
  message: string;
  code: string | null;
}

const KNOWN_ERRORS = new Set([
  "sign_in_again",
  "unauthorized",
  "forbidden",
  "unreachable",
  "not_found",
  "no_connection",
  "read_only",
  "plugin_disabled",
  "rate_limited",
]);

export function ErrorState({
  serverId,
  error,
  onRetry,
}: {
  serverId: string;
  error: RequestFailure;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const openSettings = useCallback(
    () => router.navigate(buildSettingsHostSectionRoute(serverId, "plugins") as Href),
    [serverId],
  );
  const code = error.code ?? "";
  const needsSignIn = code === "sign_in_again" || code === "unauthorized";
  return (
    <View style={styles.errorBox} testID={`sentry-error-${code || "generic"}`}>
      <Text style={styles.errorTitle}>
        {t(`sentryCockpit.errors.${KNOWN_ERRORS.has(code) ? code : "generic"}`)}
      </Text>
      <Text style={styles.errorBody} selectable>
        {error.message}
      </Text>
      <View style={styles.errorActions}>
        {needsSignIn ? (
          <Button size="sm" variant="default" onPress={openSettings} testID="sentry-error-sign-in">
            {code === "sign_in_again"
              ? t("sentryCockpit.signInAgain")
              : t("sentryCockpit.openSettings")}
          </Button>
        ) : null}
        {onRetry && !needsSignIn ? (
          <Button size="sm" variant="secondary" onPress={onRetry} testID="sentry-error-retry">
            {t("sentryCockpit.retry")}
          </Button>
        ) : null}
      </View>
    </View>
  );
}

// ── entity actions ──────────────────────────────────────────────────────

export interface EntityActionsProps {
  serverId: string;
  webUrl: string | null;
  subject: AskSubject;
  connectionName: string;
  organization: string;
  compact?: boolean;
}

/**
 * "Open in Sentry" and "Ask agent about this" for one entity. Ask drafts the entity's context into
 * a new agent or the focused agent's composer; it never sends.
 */
export function EntityActions({
  serverId,
  webUrl,
  subject,
  connectionName,
  organization,
  compact,
}: EntityActionsProps) {
  const { t } = useTranslation();
  const focused = useSessionStore((state) => {
    const session = state.sessions[serverId];
    const agentId = session?.focusedAgentId ?? null;
    if (!agentId) return null;
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    if (!agent || agent.archivedAt) return null;
    return { id: agentId, title: agent.title?.trim() || t("sentryCockpit.ask.untitledAgent") };
  });
  const focusedId = focused?.id ?? null;
  const focusedTitle = focused?.title ?? null;
  const text = useMemo(
    () => buildAskDraft(subject, connectionName, organization),
    [connectionName, organization, subject],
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
          testID="sentry-open-in-sentry"
          accessibilityLabel={t("sentryCockpit.openInSentry")}
        >
          {compact ? null : t("sentryCockpit.openInSentry")}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          style={styles.askTrigger}
          testID="sentry-ask-agent"
          accessibilityLabel={t("sentryCockpit.ask.button")}
        >
          <ThemedAskIcon size={16} uniProps={foregroundIcon} />
          {compact ? null : <Text style={styles.askText}>{t("sentryCockpit.ask.button")}</Text>}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" width={300}>
          <DropdownMenuItem
            onSelect={askNew}
            description={t("sentryCockpit.ask.newAgentHint")}
            testID="sentry-ask-new-agent"
          >
            {t("sentryCockpit.ask.newAgent")}
          </DropdownMenuItem>
          {focusedId && focusedTitle ? (
            <DropdownMenuItem
              onSelect={askFocused}
              description={t("sentryCockpit.ask.focusedAgentHint")}
              testID="sentry-ask-focused-agent"
            >
              {t("sentryCockpit.ask.focusedAgent", { title: focusedTitle })}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

/** `EntityActions` as a memoized element for `actions` props. `subject` must be memoized. */
export function useEntityActionsNode(props: EntityActionsProps): ReactElement {
  const { serverId, webUrl, subject, connectionName, organization, compact } = props;
  return useMemo(
    () => (
      <EntityActions
        serverId={serverId}
        webUrl={webUrl}
        subject={subject}
        connectionName={connectionName}
        organization={organization}
        compact={compact}
      />
    ),
    [compact, connectionName, organization, serverId, subject, webUrl],
  );
}

// ── pickers ─────────────────────────────────────────────────────────────

function PickerItem({
  value,
  selected,
  onPick,
  label,
}: {
  value: string;
  selected: boolean;
  onPick: (value: string) => void;
  label: string;
}) {
  const pick = useCallback(() => onPick(value), [onPick, value]);
  return (
    <DropdownMenuItem onSelect={pick} selected={selected}>
      {label}
    </DropdownMenuItem>
  );
}

/** A compact dropdown of string options shown as "Label: value". */
export function InlinePicker({
  label,
  value,
  options,
  onPick,
  testID,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onPick: (value: string) => void;
  testID?: string;
}) {
  const current = options.find((option) => option.value === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownTrigger style={styles.inlinePicker} testID={testID}>
        <Text style={styles.inlinePickerLabel}>{label}</Text>
        <Text style={styles.inlinePickerValue} numberOfLines={1}>
          {current}
        </Text>
      </DropdownTrigger>
      <DropdownMenuContent align="end" width={220}>
        {options.map((option) => (
          <PickerItem
            key={option.value}
            value={option.value}
            selected={option.value === value}
            onPick={onPick}
            label={option.label}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── key/value ───────────────────────────────────────────────────────────

/** Sentry's key/value table (contexts, request headers, span attributes). */
export function KeyValueTable({
  entries,
  emptyText,
  testID,
}: {
  entries: readonly (readonly [string, string])[];
  emptyText?: string;
  testID?: string;
}) {
  if (entries.length === 0) return emptyText ? <EmptyText text={emptyText} /> : null;
  return (
    <View style={styles.kvTable} testID={testID}>
      {keyed(entries, ([key]) => key).map(({ item: [key, value], key: rowKey, index }) => (
        <View
          key={rowKey}
          style={[styles.kvRow, index % 2 === 1 ? styles.kvRowAlt : null]}
          dataSet={CODE_SURFACE_DATASET}
        >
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

const styles = StyleSheet.create((theme: Theme) => ({
  card: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 12,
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
  backLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  backText: { fontSize: 13, color: theme.colors.foregroundMuted },
  headerStat: { alignItems: "flex-end", gap: 2, minWidth: 56 },
  headerStatLabel: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  headerStatValue: {
    fontSize: 18,
    color: theme.colors.foreground,
    fontVariant: ["tabular-nums"],
  },
  tableFrame: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  tableFooter: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    paddingVertical: theme.spacing[2],
  },
  columnHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 38,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  headerBox: { justifyContent: "center", flexDirection: "row", alignItems: "center" },
  headerSortable: { gap: 4 },
  headerRight: { justifyContent: "flex-end" },
  headerCenter: { justifyContent: "center" },
  headerCell: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase",
  },
  headerCellActive: { color: theme.colors.foreground },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowTwoLine: { minHeight: 64, paddingVertical: theme.spacing[2] },
  rowSelected: { backgroundColor: theme.colors.selectedRow },
  cell: { fontSize: 14, color: theme.colors.foreground, fontVariant: ["tabular-nums"] },
  right: { textAlign: "right" },
  center: { textAlign: "center" },
  muted: { color: theme.colors.foregroundMuted },
  strong: { fontWeight: theme.fontWeight.semibold },
  mono: { fontFamily: theme.fontFamily.mono, fontSize: 13 },
  dangerText: { color: theme.colors.statusDanger },
  levelMarker: { width: 3, borderRadius: 3, flexShrink: 0 },
  levelBadge: { flexDirection: "row", alignItems: "center", gap: 6 },
  levelBadgeText: { fontSize: 13, fontWeight: theme.fontWeight.semibold },
  projectBadge: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 1 },
  projectAvatar: { borderRadius: 4, alignItems: "center", justifyContent: "center" },
  projectInitial: { color: "#FFFFFF", fontWeight: theme.fontWeight.semibold },
  projectSlug: { fontSize: 13, color: theme.colors.foregroundMuted, flexShrink: 1 },
  avatar: { alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#FFFFFF", fontWeight: theme.fontWeight.semibold },
  tag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignSelf: "center",
  },
  tagText: { fontSize: 12, color: theme.colors.foregroundMuted },
  statusDot: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusDotText: { fontSize: 14, color: theme.colors.foreground },
  tabs: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    flexWrap: "wrap",
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingTop: 6,
    paddingBottom: 8,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
    marginBottom: -1,
  },
  tabSelected: { borderBottomColor: theme.colors.foreground },
  tabText: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  tabTextSelected: { color: theme.colors.foreground },
  tabCount: {
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: theme.colors.surface2,
    minWidth: 18,
    alignItems: "center",
  },
  tabCountSelected: { backgroundColor: theme.colors.surface3 },
  tabCountText: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  tabCountTextSelected: { color: theme.colors.foreground },
  fold: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingVertical: theme.spacing[3],
  },
  foldHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], minHeight: 28 },
  foldToggle: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  foldTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  foldActions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  foldBody: { paddingTop: theme.spacing[3], gap: theme.spacing[3] },
  pillGroup: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
  },
  pill: { paddingHorizontal: 10, height: 28, justifyContent: "center" },
  pillSelected: { backgroundColor: theme.colors.surface2 },
  pillText: { fontSize: 13, color: theme.colors.foregroundMuted },
  pillTextSelected: { color: theme.colors.foreground, fontWeight: theme.fontWeight.medium },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    height: 36,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 220,
  },
  searchCompact: { minWidth: 0 },
  searchInput: { flex: 1, fontSize: 14, color: theme.colors.foreground, paddingVertical: 0 },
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
    borderRadius: 10,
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
  inlinePicker: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  inlinePickerLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  inlinePickerValue: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  kvTable: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
  },
  kvRow: { flexDirection: "row", gap: theme.spacing[3], paddingVertical: 6, paddingHorizontal: 10 },
  kvRowAlt: { backgroundColor: theme.colors.surface2 },
  kvKey: {
    width: "32%",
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
