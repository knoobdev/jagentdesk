import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Calendar, FolderKanban, Layers, RefreshCw, SlidersHorizontal } from "lucide-react-native";
import {
  AdaptiveModalSheet,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownTrigger,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import type { CockpitConnection } from "./context";
import {
  RANGE_PRESETS,
  formatDateTime,
  formatInputDateTime,
  utcOffsetLabel,
  type RangePreset,
  type TimeRange,
} from "./model";
import { useCockpitActions, useCockpitView } from "./store";
import type { SentryProjectRef } from "./types";
import { ProjectBadge, STATUS_COLORS, StatusDot } from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedProjects = withUnistyles(FolderKanban);
const ThemedEnv = withUnistyles(Layers);
const ThemedCalendar = withUnistyles(Calendar);
const ThemedFilters = withUnistyles(SlidersHorizontal);

// The page top bar: Sentry's page filters (projects, environment, date range) — the cockpit's one
// copy of them (spec 44.3, 38 §4.3). Phones open the same three in a sheet.

export function rangeLabel(range: TimeRange, t: (key: string) => string): string {
  if (range.kind === "preset") return t(`sentryCockpit.range.${range.preset}`);
  return `${formatDateTime(range.start_ms, false)} – ${formatDateTime(range.end_ms, false)}`;
}

function ProjectItem({
  project,
  selected,
  onToggle,
}: {
  project: SentryProjectRef;
  selected: boolean;
  onToggle: (id: string) => void;
}) {
  const toggle = useCallback(() => onToggle(project.id), [onToggle, project.id]);
  const leading = useMemo(
    () => <ProjectBadge slug={project.slug} hideName size={14} />,
    [project.slug],
  );
  return (
    <DropdownMenuItem
      onSelect={toggle}
      selected={selected}
      showSelectedCheck
      closeOnSelect={false}
      accessibilityRole="checkbox"
      leading={leading}
      testID={`sentry-project-${project.slug}`}
    >
      {project.slug}
    </DropdownMenuItem>
  );
}

export function ProjectPicker({
  serverId,
  projects,
  segment,
}: {
  serverId: string;
  projects: readonly SentryProjectRef[];
  segment?: boolean;
}) {
  const { t } = useTranslation();
  const view = useCockpitView(serverId);
  const { setProjects } = useCockpitActions(serverId);
  const chosen = useMemo(() => new Set(view.projects), [view.projects]);
  const toggle = useCallback(
    (id: string) => {
      const next = new Set(chosen);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setProjects([...next]);
    },
    [chosen, setProjects],
  );
  const clear = useCallback(() => setProjects([]), [setProjects]);
  const picked = projects.filter((project) => chosen.has(project.id));
  let label = t("sentryCockpit.filters.allProjects");
  if (picked.length === 1) label = picked[0].slug;
  else if (picked.length > 1)
    label = t("sentryCockpit.filters.projectCount", { count: picked.length });
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={segment ? styles.segment : styles.trigger}
        testID="sentry-project-picker"
        accessibilityLabel={t("sentryCockpit.filters.projects")}
      >
        {segment ? null : <ThemedProjects size={14} uniProps={mutedIcon} />}
        <Text style={segment ? styles.segmentText : styles.triggerText} numberOfLines={1}>
          {label}
        </Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start" width={260} scrollable maxHeight={380}>
        <DropdownMenuItem
          onSelect={clear}
          selected={picked.length === 0}
          showSelectedCheck
          testID="sentry-project-all"
        >
          {t("sentryCockpit.filters.allProjects")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {projects.map((project) => (
          <ProjectItem
            key={project.id}
            project={project}
            selected={chosen.has(project.id)}
            onToggle={toggle}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EnvItem({
  env,
  selected,
  onPick,
}: {
  env: string | null;
  selected: boolean;
  onPick: (env: string | null) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(env), [env, onPick]);
  return (
    <DropdownMenuItem
      onSelect={pick}
      selected={selected}
      showSelectedCheck
      testID={`sentry-env-${env ?? "all"}`}
    >
      {env ?? t("sentryCockpit.filters.allEnvironments")}
    </DropdownMenuItem>
  );
}

export function EnvironmentPicker({
  serverId,
  environments,
  segment,
}: {
  serverId: string;
  environments: readonly string[];
  segment?: boolean;
}) {
  const { t } = useTranslation();
  const view = useCockpitView(serverId);
  const { setEnvironment } = useCockpitActions(serverId);
  return (
    <DropdownMenu>
      <DropdownTrigger
        style={segment ? styles.segment : styles.trigger}
        testID="sentry-env-picker"
        accessibilityLabel={t("sentryCockpit.filters.environment")}
      >
        {segment ? null : <ThemedEnv size={14} uniProps={mutedIcon} />}
        <Text style={segment ? styles.segmentText : styles.triggerText} numberOfLines={1}>
          {view.environment ?? t("sentryCockpit.filters.allEnvironments")}
        </Text>
      </DropdownTrigger>
      <DropdownMenuContent align="start" width={220} scrollable maxHeight={360}>
        <EnvItem env={null} selected={view.environment === null} onPick={setEnvironment} />
        <DropdownMenuSeparator />
        {environments.map((env) => (
          <EnvItem
            key={env}
            env={env}
            selected={view.environment === env}
            onPick={setEnvironment}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PresetItem({
  preset,
  selected,
  onPick,
}: {
  preset: RangePreset;
  selected: boolean;
  onPick: (preset: RangePreset) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(preset), [onPick, preset]);
  const code = useMemo(() => <Text style={styles.code}>{preset.toUpperCase()}</Text>, [preset]);
  return (
    <DropdownMenuItem
      onSelect={pick}
      selected={selected}
      leading={code}
      testID={`sentry-range-${preset}`}
    >
      {t(`sentryCockpit.range.${preset}`)}
    </DropdownMenuItem>
  );
}

function parseLocal(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

const ThemedInput = withUnistyles(TextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

function CustomRangeSheet({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { setCustomRange } = useCockpitActions(serverId);
  const [now] = useState(() => Date.now());
  const [start, setStart] = useState(() => formatInputDateTime(now - 24 * 3_600_000));
  const [end, setEnd] = useState(() => formatInputDateTime(now));
  const startMs = parseLocal(start);
  const endMs = parseLocal(end);
  const valid = startMs !== null && endMs !== null && startMs < endMs;
  const apply = useCallback(() => {
    if (startMs === null || endMs === null) return;
    setCustomRange(startMs, endMs);
    onClose();
  }, [endMs, onClose, setCustomRange, startMs]);
  const header = useMemo(() => ({ title: t("sentryCockpit.range.customTitle") }), [t]);
  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      desktopMaxWidth={420}
      testID="sentry-custom-range"
    >
      <View style={styles.sheetBody}>
        <Text style={styles.label}>{t("sentryCockpit.range.start")}</Text>
        <ThemedInput
          value={start}
          onChangeText={setStart}
          style={styles.input}
          autoCapitalize="none"
          testID="sentry-custom-start"
        />
        <Text style={styles.label}>{t("sentryCockpit.range.end")}</Text>
        <ThemedInput
          value={end}
          onChangeText={setEnd}
          style={styles.input}
          autoCapitalize="none"
          testID="sentry-custom-end"
        />
        <Text style={styles.hint}>
          {t("sentryCockpit.range.customHint", { zone: utcOffsetLabel(now) })}
        </Text>
        <Button variant="default" onPress={apply} disabled={!valid} testID="sentry-custom-apply">
          {t("sentryCockpit.range.apply")}
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}

export function TimeRangePicker({ serverId, segment }: { serverId: string; segment?: boolean }) {
  const { t } = useTranslation();
  const { range } = useCockpitView(serverId);
  const { setPreset } = useCockpitActions(serverId);
  const [custom, setCustom] = useState(false);
  const openCustom = useCallback(() => setCustom(true), []);
  const closeCustom = useCallback(() => setCustom(false), []);
  return (
    <>
      <DropdownMenu>
        <DropdownTrigger
          style={segment ? styles.segment : styles.trigger}
          testID="sentry-range"
          accessibilityLabel={t("sentryCockpit.range.label")}
        >
          {segment ? null : <ThemedCalendar size={14} uniProps={mutedIcon} />}
          <Text style={segment ? styles.segmentText : styles.triggerText} numberOfLines={1}>
            {range.kind === "preset" ? range.preset.toUpperCase() : rangeLabel(range, t)}
          </Text>
        </DropdownTrigger>
        <DropdownMenuContent align="end" width={240}>
          {RANGE_PRESETS.map((preset) => (
            <PresetItem
              key={preset}
              preset={preset}
              selected={range.kind === "preset" && range.preset === preset}
              onPick={setPreset}
            />
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={openCustom}
            selected={range.kind === "custom"}
            testID="sentry-range-custom"
          >
            {t("sentryCockpit.range.customItem")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {custom ? <CustomRangeSheet serverId={serverId} onClose={closeCustom} /> : null}
    </>
  );
}

export function RefreshButton({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { refresh } = useCockpitActions(serverId);
  return (
    <Button
      size="sm"
      variant="secondary"
      leftIcon={RefreshCw}
      onPress={refresh}
      accessibilityLabel={t("sentryCockpit.refresh")}
      testID="sentry-refresh"
    />
  );
}

/** Desktop: the three filters inline. */
export function PageFilters({
  serverId,
  projects,
  environments,
}: {
  serverId: string;
  projects: readonly SentryProjectRef[];
  environments: readonly string[];
}) {
  return (
    <View style={styles.filters} testID="sentry-page-filters">
      <View style={styles.segmentGroup}>
        <ProjectPicker serverId={serverId} projects={projects} segment />
        <View style={styles.segmentDivider} />
        <EnvironmentPicker serverId={serverId} environments={environments} segment />
        <View style={styles.segmentDivider} />
        <TimeRangePicker serverId={serverId} segment />
      </View>
      <RefreshButton serverId={serverId} />
    </View>
  );
}

/** Phone: one "Filters" button opening the same filters in a sheet. */
export function PageFiltersSheetButton({
  serverId,
  projects,
  environments,
}: {
  serverId: string;
  projects: readonly SentryProjectRef[];
  environments: readonly string[];
}) {
  const { t } = useTranslation();
  const view = useCockpitView(serverId);
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  const header = useMemo(() => ({ title: t("sentryCockpit.filters.title") }), [t]);
  const active = view.projects.length + (view.environment ? 1 : 0);
  return (
    <>
      <Pressable
        onPress={show}
        style={styles.trigger}
        accessibilityRole="button"
        accessibilityLabel={t("sentryCockpit.filters.title")}
        testID="sentry-filters-button"
      >
        <ThemedFilters size={14} uniProps={mutedIcon} />
        <Text style={styles.triggerText}>
          {view.range.kind === "preset"
            ? view.range.preset.toUpperCase()
            : t("sentryCockpit.range.custom")}
          {active > 0 ? ` · ${active}` : ""}
        </Text>
      </Pressable>
      {open ? (
        <AdaptiveModalSheet header={header} visible onClose={hide} testID="sentry-filters-sheet">
          <View style={styles.sheetBody}>
            <Text style={styles.label}>{t("sentryCockpit.filters.projects")}</Text>
            <ProjectPicker serverId={serverId} projects={projects} />
            <Text style={styles.label}>{t("sentryCockpit.filters.environment")}</Text>
            <EnvironmentPicker serverId={serverId} environments={environments} />
            <Text style={styles.label}>{t("sentryCockpit.range.label")}</Text>
            <TimeRangePicker serverId={serverId} />
          </View>
        </AdaptiveModalSheet>
      ) : null}
    </>
  );
}

// ── connection (left column) ─────────────────────────────────────────────

export function statusColor(status: string): string {
  if (status === "connected") return STATUS_COLORS.ok;
  if (status === "checking") return STATUS_COLORS.unknown;
  if (status === "sign_in_again" || status === "unauthorized") return STATUS_COLORS.warning;
  return STATUS_COLORS.error;
}

function ConnectionItem({
  connection,
  selected,
  onPick,
}: {
  connection: CockpitConnection;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const pick = useCallback(() => onPick(connection.id), [connection.id, onPick]);
  return (
    <DropdownMenuItem
      onSelect={pick}
      selected={selected}
      description={[
        connection.organization,
        connection.canTriage
          ? t("sentryCockpit.access.canTriage")
          : t("sentryCockpit.access.readOnly"),
        t(`sentryCockpit.status.${connection.status}`, { defaultValue: connection.status }),
      ].join(" · ")}
      testID={`sentry-connection-${connection.id}`}
    >
      {connection.name}
    </DropdownMenuItem>
  );
}

/**
 * Which Sentry connection the cockpit reads; each connection is bound to one organization
 * (Settings → Plugins → Sentry), shown under it with access and status.
 */
export function ConnectionPicker({
  serverId,
  connections,
  connection,
}: {
  serverId: string;
  connections: readonly CockpitConnection[];
  connection: CockpitConnection;
}) {
  const { t } = useTranslation();
  const { setConnection } = useCockpitActions(serverId);
  return (
    <View style={styles.connection}>
      <DropdownMenu>
        <DropdownTrigger
          style={[styles.trigger, styles.full]}
          testID="sentry-connection-picker"
          accessibilityLabel={t("sentryCockpit.connection")}
        >
          <Text style={styles.connectionName} numberOfLines={1}>
            {connection.name}
          </Text>
        </DropdownTrigger>
        <DropdownMenuContent align="start" width={280}>
          {connections.map((entry) => (
            <ConnectionItem
              key={entry.id}
              connection={entry}
              selected={entry.id === connection.id}
              onPick={setConnection}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Text style={styles.orgText} numberOfLines={1} testID="sentry-org">
        {t("sentryCockpit.organizationLine", { name: connection.organizationName })}
      </Text>
      <View style={styles.connectionMeta}>
        <StatusDot
          color={statusColor(connection.status)}
          label={t(`sentryCockpit.status.${connection.status}`, {
            defaultValue: connection.status,
          })}
          testID="sentry-connection-status"
        />
        <Text style={styles.access} testID="sentry-connection-access">
          {connection.canTriage
            ? t("sentryCockpit.access.canTriage")
            : t("sentryCockpit.access.readOnly")}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  filters: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  segmentGroup: {
    flexDirection: "row",
    alignItems: "stretch",
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    overflow: "hidden",
    ...theme.shadow.sm,
  },
  segmentDivider: { width: 1, backgroundColor: theme.colors.border },
  segment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    maxWidth: 220,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  trigger: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    maxWidth: 220,
  },
  full: { alignSelf: "stretch", maxWidth: undefined },
  triggerText: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  code: {
    fontSize: 11,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: theme.colors.surface2,
    overflow: "hidden",
    minWidth: 34,
    textAlign: "center",
  },
  sheetBody: { gap: theme.spacing[2], padding: theme.spacing[4] },
  label: { fontSize: 12, color: theme.colors.foregroundMuted, marginTop: theme.spacing[1] },
  input: {
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: 13,
  },
  hint: { fontSize: 12, color: theme.colors.foregroundMuted, marginBottom: theme.spacing[2] },
  connection: { gap: theme.spacing[2] },
  connectionName: {
    flex: 1,
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  orgText: { fontSize: 13, color: theme.colors.foregroundMuted, paddingHorizontal: 2 },
  connectionMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  access: { fontSize: 12, color: theme.colors.foregroundMuted },
}));
