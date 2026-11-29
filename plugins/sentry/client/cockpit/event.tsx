import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, ChevronsRight, Copy } from "lucide-react-native";
import {
  CODE_SURFACE_DATASET,
  Clipboard,
  inlineUnistylesStyle,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { formatClockMs, keyed } from "./model";
import { StackTraceSection } from "./stack-trace";
import type { Breadcrumb, EventContext, SentryEvent } from "./types";
import {
  FoldSection,
  KeyValueTable,
  LEVEL_COLORS,
  SearchField,
  categoricalColor,
  useAgo,
} from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foregroundIcon = (theme: Theme) => ({ color: theme.colors.foreground });
const ThemedPrev = withUnistyles(ChevronLeft);
const ThemedNext = withUnistyles(ChevronRight);
const ThemedLatest = withUnistyles(ChevronsRight);
const ThemedCopy = withUnistyles(Copy);

/** Sentry's event navigation bar: which event, older/newer/latest, id and time. */
export function EventNavigation({
  event,
  onNavigate,
  isLatest,
}: {
  event: SentryEvent | undefined;
  onNavigate: (eventId: string | null) => void;
  isLatest: boolean;
}) {
  const { t } = useTranslation();
  const ago = useAgo();
  const older = useCallback(() => {
    if (event?.previousEventId) onNavigate(event.previousEventId);
  }, [event?.previousEventId, onNavigate]);
  const newer = useCallback(() => {
    if (event?.nextEventId) onNavigate(event.nextEventId);
  }, [event?.nextEventId, onNavigate]);
  const latest = useCallback(() => onNavigate(null), [onNavigate]);
  const copy = useCallback(() => {
    if (event) void Clipboard.setStringAsync(event.id);
  }, [event]);
  return (
    <View style={styles.nav} testID="sentry-event-nav">
      <View style={styles.navLeft}>
        <Text style={styles.navTitle}>
          {event ? t("sentryCockpit.event.idLabel", { id: event.id.slice(0, 8) }) : ""}
        </Text>
        {event ? (
          <Pressable
            onPress={copy}
            style={styles.eventId}
            accessibilityRole="button"
            accessibilityLabel={t("sentryCockpit.event.copyId")}
            testID="sentry-event-id"
          >
            <ThemedCopy size={12} uniProps={mutedIcon} />
          </Pressable>
        ) : null}
        {event ? <Text style={styles.navTime}>{ago(event.dateCreated_ms)}</Text> : null}
      </View>
      <View style={styles.navButtons}>
        <NavButton
          label={t("sentryCockpit.event.older")}
          disabled={!event?.previousEventId}
          onPress={older}
          testID="sentry-event-older"
        >
          <ThemedPrev size={16} uniProps={foregroundIcon} />
        </NavButton>
        <NavButton
          label={t("sentryCockpit.event.newer")}
          disabled={!event?.nextEventId}
          onPress={newer}
          testID="sentry-event-newer"
        >
          <ThemedNext size={16} uniProps={foregroundIcon} />
        </NavButton>
        <NavButton
          label={t("sentryCockpit.event.toLatest")}
          disabled={isLatest}
          onPress={latest}
          testID="sentry-event-latest"
        >
          <ThemedLatest size={16} uniProps={foregroundIcon} />
        </NavButton>
      </View>
    </View>
  );
}

function NavButton({
  label,
  disabled,
  onPress,
  children,
  testID,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.navButton, disabled ? styles.disabled : null]}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}

function contextValue(event: SentryEvent, key: string, field: string): string | null {
  const context = event.contexts.find((entry) => entry.key === key);
  return context?.entries.find(([name]) => name === field)?.[1] ?? null;
}

function tagValue(event: SentryEvent, key: string): string | null {
  return event.tags.find((tag) => tag.key === key)?.value ?? null;
}

/** Sentry's event header strip: user, runtime, OS, release, environment. */
function eventSummary(event: SentryEvent): string[] {
  const runtime = [
    contextValue(event, "runtime", "name"),
    contextValue(event, "runtime", "version"),
  ]
    .filter(Boolean)
    .join(" ");
  const os = [
    contextValue(event, "os", "name") ?? contextValue(event, "client_os", "name"),
    contextValue(event, "os", "version"),
  ]
    .filter(Boolean)
    .join(" ");
  const browser = [
    contextValue(event, "browser", "name"),
    contextValue(event, "browser", "version"),
  ]
    .filter(Boolean)
    .join(" ");
  return [
    event.user?.email ?? event.user?.username ?? event.user?.id ?? null,
    browser || runtime || null,
    os || null,
    event.release,
    event.environment,
  ]
    .filter((part): part is string => Boolean(part))
    .filter((part, index, all) => all.indexOf(part) === index);
}

/** Sentry's "Highlights": the tags and context fields it pins for every event. */
function eventHighlights(event: SentryEvent): [string, string][] {
  const rows: [string, string][] = [];
  for (const key of ["handled", "level", "transaction", "url"])
    rows.push([key, tagValue(event, key) ?? "--"]);
  const traceId = event.traceId ?? contextValue(event, "trace", "trace_id");
  if (traceId) rows.push(["trace", traceId]);
  return rows;
}

/** The event's folded sections, in Sentry's order. */
export function EventBody({ event, compact }: { event: SentryEvent; compact: boolean }) {
  const { t } = useTranslation();
  const tagEntries = event.tags;
  const userEntries = useMemo<[string, string][]>(() => {
    if (!event.user) return [];
    const rows: [string, string][] = [];
    if (event.user.id) rows.push([t("sentryCockpit.event.userFields.id"), event.user.id]);
    if (event.user.username)
      rows.push([t("sentryCockpit.event.userFields.username"), event.user.username]);
    if (event.user.email) rows.push([t("sentryCockpit.event.userFields.email"), event.user.email]);
    if (event.user.ip) rows.push([t("sentryCockpit.event.userFields.ip"), event.user.ip]);
    return rows;
  }, [event.user, t]);
  const summary = useMemo(() => eventSummary(event), [event]);
  const highlights = useMemo(() => eventHighlights(event), [event]);
  return (
    <View testID="sentry-event-body">
      {summary.length > 0 ? (
        <View style={styles.summary} testID="sentry-event-summary">
          {summary.map((part, index) => (
            <View key={part} style={styles.summaryPart}>
              {index > 0 ? <View style={styles.summaryDivider} /> : null}
              <Text style={styles.summaryText} numberOfLines={1}>
                {part}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {highlights.length > 0 ? (
        <FoldSection title={t("sentryCockpit.issue.highlights")} testID="sentry-section-highlights">
          <KeyValueTable entries={highlights} />
        </FoldSection>
      ) : null}
      {event.exceptions.length > 0 ? (
        <FoldSection
          title={t("sentryCockpit.event.sections.stackTrace")}
          testID="sentry-section-stack"
        >
          <StackTraceSection exceptions={event.exceptions} />
        </FoldSection>
      ) : null}
      {event.exceptions.length === 0 && event.message ? (
        <FoldSection title={t("sentryCockpit.event.sections.message")}>
          <Text style={styles.message} selectable dataSet={CODE_SURFACE_DATASET}>
            {event.message}
          </Text>
        </FoldSection>
      ) : null}
      {event.breadcrumbs.length > 0 ? (
        <FoldSection
          title={t("sentryCockpit.event.sections.breadcrumbs")}
          testID="sentry-section-breadcrumbs"
        >
          <Breadcrumbs crumbs={event.breadcrumbs} />
        </FoldSection>
      ) : null}
      {tagEntries.length > 0 ? (
        <FoldSection title={t("sentryCockpit.event.sections.tags")} testID="sentry-section-tags">
          <View style={styles.tagGrid}>
            {tagEntries.map((tag) => (
              <View key={`${tag.key}=${tag.value}`} style={styles.tagPill}>
                <Text style={styles.tagKey}>{tag.key}</Text>
                <Text style={styles.tagValue} numberOfLines={1}>
                  {tag.value}
                </Text>
              </View>
            ))}
          </View>
        </FoldSection>
      ) : null}
      {event.contexts.length > 0 ? (
        <FoldSection
          title={t("sentryCockpit.event.sections.contexts")}
          testID="sentry-section-contexts"
        >
          <View style={styles.contextGrid}>
            {event.contexts.map((context) => (
              <ContextCard key={context.key} context={context} compact={compact} />
            ))}
          </View>
        </FoldSection>
      ) : null}
      {userEntries.length > 0 ? (
        <FoldSection title={t("sentryCockpit.event.sections.user")} testID="sentry-section-user">
          <KeyValueTable entries={userEntries} />
        </FoldSection>
      ) : null}
      {event.request ? (
        <FoldSection
          title={t("sentryCockpit.event.sections.request")}
          testID="sentry-section-request"
        >
          <Text style={styles.requestLine} selectable dataSet={CODE_SURFACE_DATASET}>
            <Text style={styles.requestMethod}>{event.request.method ?? "GET"}</Text>
            {` ${event.request.url ?? ""}`}
          </Text>
          {event.request.query.length > 0 ? (
            <>
              <Text style={styles.subTitle}>{t("sentryCockpit.event.query")}</Text>
              <KeyValueTable entries={event.request.query} />
            </>
          ) : null}
          {event.request.headers.length > 0 ? (
            <>
              <Text style={styles.subTitle}>{t("sentryCockpit.event.headers")}</Text>
              <KeyValueTable entries={event.request.headers} />
            </>
          ) : null}
        </FoldSection>
      ) : null}
      {event.sdk ? (
        <FoldSection title={t("sentryCockpit.event.sections.sdk")} initiallyOpen={false}>
          <KeyValueTable
            entries={[
              [t("sentryCockpit.event.sdkName"), event.sdk.name],
              [t("sentryCockpit.event.sdkVersion"), event.sdk.version],
            ]}
          />
        </FoldSection>
      ) : null}
    </View>
  );
}

function ContextCard({ context, compact }: { context: EventContext; compact: boolean }) {
  const { t } = useTranslation();
  return (
    <View
      style={[styles.contextCard, compact ? styles.contextCardCompact : null]}
      testID={`sentry-context-${context.key}`}
    >
      <Text style={styles.contextTitle}>
        {t(`sentryCockpit.contexts.${context.key}`, { defaultValue: context.title })}
      </Text>
      {context.entries.map(([key, value]) => (
        <View key={key} style={styles.contextRow}>
          <Text style={styles.contextKey} numberOfLines={1}>
            {key}
          </Text>
          <Text style={styles.contextValue} numberOfLines={3} selectable>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

const CRUMB_PREVIEW = 6;

function crumbColor(crumb: Breadcrumb): string {
  if (crumb.level === "error" || crumb.level === "fatal") return LEVEL_COLORS[crumb.level];
  if (crumb.level === "warning") return LEVEL_COLORS.warning;
  return categoricalColor(crumb.category ?? crumb.type);
}

/** Sentry's breadcrumb timeline: newest first, coloured by type, searchable, "View all". */
export function Breadcrumbs({ crumbs }: { crumbs: readonly Breadcrumb[] }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  const showAll = useCallback(() => setAll(true), []);
  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const newest = crumbs.toReversed();
    if (!needle) return newest;
    return newest.filter((crumb) =>
      [crumb.category, crumb.message, crumb.type, ...Object.values(crumb.data ?? {})]
        .filter(Boolean)
        .some((text) => String(text).toLowerCase().includes(needle)),
    );
  }, [crumbs, filter]);
  const shown = all ? filtered : filtered.slice(0, CRUMB_PREVIEW);
  return (
    <View style={styles.crumbs}>
      <SearchField
        value={filter}
        onChangeText={setFilter}
        placeholder={t("sentryCockpit.event.searchCrumbs")}
        testID="sentry-crumb-search"
      />
      <View style={styles.timeline}>
        {keyed(shown, (crumb) => `${crumb.timestamp_ms ?? 0}-${crumb.category ?? crumb.type}`).map(
          ({ item: crumb, key, index }) => (
            <CrumbRow key={key} crumb={crumb} last={index === shown.length - 1} />
          ),
        )}
      </View>
      {!all && filtered.length > CRUMB_PREVIEW ? (
        <Pressable
          onPress={showAll}
          style={styles.viewAll}
          accessibilityRole="button"
          testID="sentry-crumbs-all"
        >
          <Text style={styles.viewAllText}>
            {t("sentryCockpit.event.viewAllCrumbs", { count: filtered.length })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function CrumbRow({ crumb, last }: { crumb: Breadcrumb; last: boolean }) {
  const color = crumbColor(crumb);
  const dotStyle = inlineUnistylesStyle({ borderColor: color });
  const data = crumb.data ? Object.entries(crumb.data) : [];
  return (
    <View style={styles.crumb} testID="sentry-crumb">
      <View style={styles.crumbRail}>
        <View style={[styles.crumbDot, dotStyle]} />
        {last ? null : <View style={styles.crumbLine} />}
      </View>
      <View style={styles.crumbBody}>
        <View style={styles.crumbHead}>
          <Text style={styles.crumbCategory} numberOfLines={1}>
            {crumb.category ?? crumb.type}
          </Text>
          <Text style={styles.crumbTime}>{formatClockMs(crumb.timestamp_ms)}</Text>
        </View>
        {crumb.message ? (
          <Text
            style={styles.crumbMessage}
            selectable
            dataSet={CODE_SURFACE_DATASET}
            numberOfLines={4}
          >
            {crumb.message}
          </Text>
        ) : null}
        {data.length > 0 ? (
          <Text
            style={styles.crumbData}
            selectable
            dataSet={CODE_SURFACE_DATASET}
            numberOfLines={3}
          >
            {data.map(([key, value]) => `${key}: ${value}`).join("  ")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  nav: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    backgroundColor: theme.colors.surface2,
    flexWrap: "wrap",
  },
  navLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    flex: 1,
    minWidth: 200,
    flexWrap: "wrap",
  },
  navTitle: { fontSize: 14, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  eventId: { flexDirection: "row", alignItems: "center", gap: 4 },
  eventIdText: {
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  navTime: { fontSize: 13, color: theme.colors.foregroundMuted },
  navButtons: { flexDirection: "row", gap: 4 },
  navButton: {
    width: 30,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  disabled: { opacity: 0.4 },
  message: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    paddingVertical: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  summaryPart: { flexDirection: "row", alignItems: "center", gap: 10 },
  summaryDivider: { width: 1, height: 14, backgroundColor: theme.colors.border },
  summaryText: { fontSize: 14, color: theme.colors.foreground, maxWidth: 260 },
  tagGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagPill: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 6,
    overflow: "hidden",
    maxWidth: 360,
  },
  tagKey: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface2,
  },
  tagValue: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  contextGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[3] },
  contextCard: {
    width: "31%",
    minWidth: 220,
    flexGrow: 1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    padding: theme.spacing[3],
    gap: 4,
    backgroundColor: theme.colors.surface1,
  },
  contextCardCompact: { width: "100%" },
  contextTitle: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginBottom: 2,
  },
  contextRow: { flexDirection: "row", gap: theme.spacing[2] },
  contextKey: { width: 96, fontSize: 12, color: theme.colors.foregroundMuted },
  contextValue: {
    flex: 1,
    fontSize: 12,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  requestLine: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  requestMethod: { fontWeight: theme.fontWeight.semibold },
  subTitle: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  crumbs: { gap: theme.spacing[3] },
  timeline: { gap: 0 },
  crumb: { flexDirection: "row", gap: theme.spacing[3] },
  crumbRail: { width: 14, alignItems: "center" },
  crumbDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 3,
    marginTop: 3,
    backgroundColor: theme.colors.surface1,
  },
  crumbLine: { flex: 1, width: 1, backgroundColor: theme.colors.border, marginVertical: 2 },
  crumbBody: { flex: 1, minWidth: 0, gap: 2, paddingBottom: theme.spacing[3] },
  crumbHead: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  crumbCategory: {
    flex: 1,
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  crumbTime: {
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  crumbMessage: { fontSize: 12, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  crumbData: {
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  viewAll: { alignSelf: "flex-start", paddingVertical: 4 },
  viewAllText: {
    fontSize: 13,
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
}));
