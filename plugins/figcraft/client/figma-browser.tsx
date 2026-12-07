import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Pressable,
  Text,
  TextInput,
  View,
  type PressableStateCallbackType,
  type TextStyle,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { ChevronDown, ChevronRight, Clock, Figma, Folder, Users } from "lucide-react-native";
import type {
  FigcraftFigmaAccount,
  FigcraftFigmaBrowseEntry,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  AdaptiveModalSheet,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  useHostFeature,
  useHostRuntimeClient,
  useSkeletonPulse,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { useFigcraftViewStore, useFigmaAccounts } from "./data";
import { useFigmaSignIn, useHostLabel } from "./settings-section";
import {
  accountNeedsSignIn,
  browseErrorKey,
  figmaFileKeyFromLink,
  figmaTeamIdFromLink,
  formatElapsed,
  importElapsedMs,
  importErrorKey,
  importFraction,
  importProgressLine,
  pageErrorReasonKey,
  signInNeedsRisk,
  type ImportProgress,
} from "./view-model";

// "Import from Figma" (spec 48.2c, ADR-0089): one Figma file link, or a file picked from the
// signed-in account's teams → projects → files. Importing locks the dialog and shows a spinner,
// a progress bar and the stage with the time so far ("Fetching page N of M · <page> · 0:42",
// "Converting…", "Rendering previews N of M"); Cancel stops the daemon
// (`figcraft.figma.open.cancel`), which leaves nothing half-made. Errors are sentences, never
// Figma's own text, each with "Try again".

interface BrowserState {
  visible: boolean;
  open(): void;
  close(): void;
}

export const useFigmaBrowserStore = create<BrowserState>((set) => ({
  visible: false,
  open: () => set({ visible: true }),
  close: () => set({ visible: false }),
}));

interface Level {
  teamId: string | null;
  projectId: string | null;
  /** The account's Recents (spec 48.2d). */
  recents?: boolean;
  label: string;
}

/** The root's Recents row; `kind` "recents" is the dialog's own, never the daemon's. */
const RECENTS_ENTRY_ID = "recents";

interface Importing {
  openId: string;
  fileKey: string;
  progress: ImportProgress | null;
  startedAt: number;
}

const ThemedFigma = withUnistyles(Figma);
// Web: the 40 px box draws the focus state, so the input itself has no outline.
const NO_OUTLINE = { outlineStyle: "none" } as unknown as TextStyle;
const ThemedUsers = withUnistyles(Users);
const ThemedClock = withUnistyles(Clock);
const ThemedFolder = withUnistyles(Folder);
const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedChevronDown = withUnistyles(ChevronDown);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function initials(handle: string): string {
  return (
    handle
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

function relativeTime(ms: number | null): string {
  if (ms === null) return "";
  const days = Math.round((Date.now() - ms) / 86_400_000);
  if (days < 1) return "today";
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString();
}

/** Browse and Add team: a known code's sentence, else the daemon's own readable sentence. */
function browseErrorText(
  t: ReturnType<typeof useTranslation>["t"],
  payload: { error: string | null; errorCode: string | null },
): string {
  const key = browseErrorKey(payload.errorCode);
  if (key) return t(key);
  return payload.error || t("figcraft.importDialog.errors.browseGeneric");
}

function newOpenId(): string {
  return `open-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The account the dialog imports with; a second account makes it a menu to switch. */
function AccountLine({
  accounts,
  account,
  disabled,
  onPick,
}: {
  accounts: FigcraftFigmaAccount[];
  account: FigcraftFigmaAccount;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const body = (
    <View style={styles.accountLine}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(account.handle)}</Text>
      </View>
      <Text style={styles.accountName} numberOfLines={1}>
        {account.handle}
      </Text>
      {account.email ? (
        <Text style={styles.muted} numberOfLines={1}>
          {account.email}
        </Text>
      ) : null}
      {accounts.length > 1 ? <ThemedChevronDown size={14} uniProps={mutedTint} /> : null}
    </View>
  );
  if (accounts.length < 2) return <View testID="figcraft-import-account">{body}</View>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} testID="figcraft-import-account">
        {body}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width={280}>
        {accounts.map((entry) => (
          <AccountItem
            key={entry.id}
            account={entry}
            selected={entry.id === account.id}
            onPick={onPick}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AccountItem({
  account,
  selected,
  onPick,
}: {
  account: FigcraftFigmaAccount;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  const pick = useCallback(() => onPick(account.id), [account.id, onPick]);
  return (
    <DropdownMenuItem selected={selected} description={account.email ?? undefined} onSelect={pick}>
      {account.handle}
    </DropdownMenuItem>
  );
}

function SkeletonRows() {
  const pulse = useSkeletonPulse();
  return (
    <View testID="figcraft-import-skeleton">
      {[0, 1, 2].map((key) => (
        <View key={key} style={styles.row}>
          <Skeleton pulse={pulse} width={48} height={32} radius={6} />
          <View style={styles.rowText}>
            <Skeleton pulse={pulse} width={key === 1 ? "45%" : "60%"} height={12} />
            <Skeleton pulse={pulse} width="25%" height={10} />
          </View>
        </View>
      ))}
    </View>
  );
}

function EntryRow({
  entry,
  disabled,
  onEnter,
}: {
  entry: FigcraftFigmaBrowseEntry;
  disabled: boolean;
  onEnter: (entry: FigcraftFigmaBrowseEntry) => void;
}) {
  const { t } = useTranslation();
  const press = useCallback(() => onEnter(entry), [entry, onEnter]);
  const rowStyle = useCallback(
    ({ hovered, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.row,
      (hovered || pressed) && !disabled ? styles.rowHovered : null,
      disabled ? styles.locked : null,
    ],
    [disabled],
  );
  const thumbnail = useMemo(
    () => (entry.thumbnailUrl ? { uri: entry.thumbnailUrl } : null),
    [entry.thumbnailUrl],
  );
  let secondLine = t("figcraft.importDialog.kind.team");
  if (entry.kind === "project") secondLine = t("figcraft.importDialog.kind.project");
  if (entry.kind === "recents") secondLine = t("figcraft.importDialog.kind.recents");
  if (entry.kind === "file")
    secondLine = entry.lastModified_ms
      ? t("figcraft.importDialog.edited", { when: relativeTime(entry.lastModified_ms) })
      : t("figcraft.importDialog.kind.file");
  return (
    <Pressable
      style={rowStyle}
      onPress={press}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={entry.name}
      testID={`figcraft-figma-${entry.kind}-${entry.id}`}
    >
      <View style={styles.thumb}>
        {thumbnail ? (
          <Image source={thumbnail} style={styles.thumbImage} resizeMode="cover" />
        ) : null}
        {!thumbnail && entry.kind === "team" ? (
          <ThemedUsers size={16} uniProps={mutedTint} />
        ) : null}
        {!thumbnail && entry.kind === "recents" ? (
          <ThemedClock size={16} uniProps={mutedTint} />
        ) : null}
        {!thumbnail && entry.kind === "project" ? (
          <ThemedFolder size={16} uniProps={mutedTint} />
        ) : null}
        {!thumbnail && entry.kind === "file" ? (
          <ThemedFigma size={16} uniProps={mutedTint} />
        ) : null}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={1}>
          {entry.name}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {secondLine}
        </Text>
      </View>
      {entry.kind === "file" ? null : <ThemedChevronRight size={16} uniProps={mutedTint} />}
    </Pressable>
  );
}

function Crumb({ label, onPress, last }: { label: string; onPress: () => void; last: boolean }) {
  return (
    <>
      <Pressable onPress={onPress} disabled={last} accessibilityRole="button">
        <Text style={last ? styles.crumbCurrent : styles.crumb}>{label}</Text>
      </Pressable>
      {last ? null : <ThemedChevronRight size={12} uniProps={mutedTint} />}
    </>
  );
}

/** Teams → projects → files of the account, with "+ Add team" and loading skeletons. */
function BrowseSection({
  serverId,
  account,
  locked,
  onImport,
}: {
  serverId: string;
  account: FigcraftFigmaAccount;
  locked: boolean;
  onImport: (fileKey: string) => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [path, setPath] = useState<Level[]>([]);
  const [entries, setEntries] = useState<FigcraftFigmaBrowseEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [team, setTeam] = useState("");
  const [teamError, setTeamError] = useState<string | null>(null);
  const [savingTeam, setSavingTeam] = useState(false);
  const [teamFocused, setTeamFocused] = useState(false);
  const onTeamFocus = useCallback(() => setTeamFocused(true), []);
  const onTeamBlur = useCallback(() => setTeamFocused(false), []);
  const teamInputStyle = useMemo(
    () => [styles.teamInput, NO_OUTLINE, teamFocused ? styles.teamInputFocused : null],
    [teamFocused],
  );
  const level = path.at(-1) ?? null;
  // COMPAT(figmaRecents): added in v0.12.13, remove after 2027-06-01.
  const recentsSupported = useHostFeature(serverId, "figmaRecents");
  const recentsEntry = useMemo<FigcraftFigmaBrowseEntry>(
    () => ({
      id: RECENTS_ENTRY_ID,
      name: t("figcraft.importDialog.recents"),
      kind: "recents",
      lastModified_ms: null,
      thumbnailUrl: null,
    }),
    [t],
  );

  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    client
      .figcraft(
        "figcraft.figma.browse.request",
        {
          accountId: account.id,
          teamId: level?.teamId ?? null,
          projectId: level?.projectId ?? null,
          ...(level?.recents ? { recents: true } : {}),
        },
        { timeout: 60_000 },
      )
      .then((payload) => {
        if (cancelled) return payload;
        setEntries(payload.entries);
        setError(payload.error ? browseErrorText(t, payload) : null);
        return payload;
      })
      .catch(() => {
        if (!cancelled) setError(t("figcraft.importDialog.errors.network"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account.id, attempt, client, level, t]);

  const enter = useCallback(
    (entry: FigcraftFigmaBrowseEntry) => {
      if (entry.kind === "file") {
        onImport(entry.id);
        return;
      }
      if (entry.kind === "recents") {
        setPath([{ teamId: null, projectId: null, recents: true, label: entry.name }]);
        return;
      }
      setPath((current) => [
        ...current,
        entry.kind === "team"
          ? { teamId: entry.id, projectId: null, label: entry.name }
          : { teamId: level?.teamId ?? null, projectId: entry.id, label: entry.name },
      ]);
    },
    [level, onImport],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const toRoot = useCallback(() => setPath([]), []);
  const toTeam = useCallback(() => setPath((current) => current.slice(0, 1)), []);
  const startAdding = useCallback(() => {
    setAdding(true);
    setTeamError(null);
  }, []);
  const stopAdding = useCallback(() => {
    setAdding(false);
    setTeam("");
    setTeamError(null);
  }, []);
  const addTeam = useCallback(async () => {
    if (!client) return;
    if (!figmaTeamIdFromLink(team)) {
      setTeamError(t("figcraft.importDialog.errors.notATeamLink"));
      return;
    }
    setSavingTeam(true);
    try {
      const payload = await client.figcraft("figcraft.figma.teams.add.request", {
        accountId: account.id,
        team: team.trim(),
      });
      if (payload.error) {
        setTeamError(browseErrorText(t, payload));
        return;
      }
      stopAdding();
      setPath([]);
      setAttempt((value) => value + 1);
    } catch {
      setTeamError(t("figcraft.importDialog.errors.network"));
    } finally {
      setSavingTeam(false);
    }
  }, [account.id, client, stopAdding, t, team]);
  const pressAdd = useCallback(() => void addTeam(), [addTeam]);

  return (
    <View style={styles.section} testID="figcraft-import-browse">
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{t("figcraft.importDialog.browseTitle")}</Text>
        {adding ? null : (
          <Pressable
            onPress={startAdding}
            disabled={locked}
            accessibilityRole="button"
            style={styles.textButton}
            testID="figcraft-import-add-team"
          >
            <Text style={styles.textButtonLabel}>{t("figcraft.importDialog.addTeam")}</Text>
          </Pressable>
        )}
      </View>
      {adding ? (
        <View style={styles.teamForm}>
          <View style={styles.inlineRow}>
            <TextInput
              value={team}
              onChangeText={setTeam}
              onSubmitEditing={pressAdd}
              editable={!locked && !savingTeam}
              placeholder={t("figcraft.importDialog.teamPlaceholder")}
              onFocus={onTeamFocus}
              onBlur={onTeamBlur}
              style={teamInputStyle}
              autoFocus
              testID="figcraft-figma-team"
            />
            <Button
              size="sm"
              variant="secondary"
              onPress={pressAdd}
              loading={savingTeam}
              disabled={!team.trim()}
            >
              {t("figcraft.importDialog.add")}
            </Button>
            <Button size="sm" variant="ghost" onPress={stopAdding}>
              {t("figcraft.importDialog.cancel")}
            </Button>
          </View>
          {teamError ? <Text style={styles.error}>{teamError}</Text> : null}
        </View>
      ) : null}
      {path.length > 0 ? (
        <View style={styles.crumbs}>
          <Crumb label={t("figcraft.importDialog.teams")} onPress={toRoot} last={false} />
          {path.map((step, index) => (
            <Crumb
              key={`${step.teamId}:${step.projectId}`}
              label={step.label}
              onPress={index === 0 ? toTeam : toRoot}
              last={index === path.length - 1}
            />
          ))}
        </View>
      ) : null}
      {loading ? <SkeletonRows /> : null}
      {!loading && error ? (
        <View style={styles.errorRow}>
          <Text style={[styles.error, styles.flex]}>{error}</Text>
          <Button size="sm" variant="ghost" onPress={retry}>
            {t("figcraft.importDialog.tryAgain")}
          </Button>
        </View>
      ) : null}
      {!loading && !error && entries.length === 0 ? (
        <Text style={styles.muted}>{t(emptyKey(level))}</Text>
      ) : null}
      {!loading && !level && recentsSupported ? (
        <EntryRow entry={recentsEntry} disabled={locked} onEnter={enter} />
      ) : null}
      {loading
        ? null
        : entries.map((entry) => (
            <EntryRow
              key={`${entry.kind}:${entry.id}`}
              entry={entry}
              disabled={locked}
              onEnter={enter}
            />
          ))}
    </View>
  );
}

/** What an empty level says. */
function emptyKey(level: Level | null): string {
  if (level?.recents) return "figcraft.importDialog.noRecents";
  return level ? "figcraft.importDialog.nothingHere" : "figcraft.importDialog.noTeams";
}

/** `Date.now()`, refreshed every second while `running`, for the elapsed time. */
function useSecondTick(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

function ImportFooter({
  importing,
  canImport,
  onCancel,
  onImport,
}: {
  importing: Importing | null;
  canImport: boolean;
  onCancel: () => void;
  onImport: () => void;
}) {
  const { t } = useTranslation();
  const progress = importing?.progress ?? null;
  const now = useSecondTick(importing !== null);
  const stage = importProgressLine(progress);
  const line = importing
    ? t("figcraft.importDialog.withElapsed", {
        line: t(stage.key, stage.values),
        elapsed: formatElapsed(importElapsedMs(progress, importing.startedAt, now)),
      })
    : "";
  const fill = useMemo(
    () => ({ width: `${Math.round(importFraction(progress) * 100)}%` as const }),
    [progress],
  );
  return (
    <View style={styles.footer}>
      {importing ? (
        <View style={styles.progress} testID="figcraft-import-progress">
          <View style={styles.track}>
            <View style={[styles.fill, fill]} />
          </View>
          <Text style={styles.muted} numberOfLines={1} testID="figcraft-figma-opening">
            {line}
          </Text>
        </View>
      ) : null}
      <View style={styles.footerButtons}>
        <Button variant="ghost" onPress={onCancel} testID="figcraft-import-cancel">
          {t("figcraft.importDialog.cancel")}
        </Button>
        <Button
          variant="default"
          onPress={onImport}
          disabled={!canImport || importing !== null}
          loading={importing !== null}
          testID="figcraft-import-submit"
        >
          {importing ? t("figcraft.importDialog.importing") : t("figcraft.importDialog.import")}
        </Button>
      </View>
    </View>
  );
}

/**
 * No account signed in (ADR-0089): "Sign in to Figma" on the desktop app, where to do it
 * elsewhere, or "Update the host" on a host that only knows token/OAuth accounts.
 */
function NoAccount({
  serverId,
  accounts,
  loading,
}: {
  serverId: string;
  accounts: FigcraftFigmaAccount[];
  loading: boolean;
}) {
  const { t } = useTranslation();
  // COMPAT(figmaSignIn): added in v0.12.13, remove after 2027-06-01.
  const signInSupported = useHostFeature(serverId, "figmaSignIn");
  const hostLabel = useHostLabel(serverId);
  const { available, busy, error, signIn } = useFigmaSignIn(serverId);
  const needsRisk = signInNeedsRisk(accounts);
  const press = useCallback(() => void signIn({ accountId: null, needsRisk }), [needsRisk, signIn]);
  if (loading) return <SkeletonRows />;
  if (!signInSupported)
    return (
      <Text style={styles.muted} testID="figcraft-import-update-host">
        {t("figcraft.signIn.updateHost", { host: hostLabel })}
      </Text>
    );
  return (
    <View style={styles.section} testID="figcraft-import-no-account">
      <Text style={styles.muted}>{t("figcraft.importDialog.noAccount")}</Text>
      {available ? (
        <View style={styles.inlineRow}>
          <Button
            size="sm"
            variant="secondary"
            onPress={press}
            loading={busy}
            disabled={busy}
            testID="figcraft-import-sign-in"
          >
            {t("figcraft.signIn.button")}
          </Button>
        </View>
      ) : (
        <Text style={styles.muted}>{t("figcraft.signIn.onDesktop", { host: hostLabel })}</Text>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export function FigmaBrowserModal({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const visible = useFigmaBrowserStore((state) => state.visible);
  const close = useFigmaBrowserStore((state) => state.close);
  const { accounts, loading: accountsLoading } = useFigmaAccounts(serverId);
  const update = useFigcraftViewStore((state) => state.update);
  const bump = useFigcraftViewStore((state) => state.bump);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [focused, setFocused] = useState(false);
  const [importing, setImporting] = useState<Importing | null>(null);
  const [importError, setImportError] = useState<{ message: string; fileKey: string } | null>(null);
  const importingRef = useRef<Importing | null>(null);
  importingRef.current = importing;
  // The picked account, else the first one Figma has not signed out.
  const account =
    accounts.find((entry) => entry.id === accountId) ??
    accounts.find((entry) => !accountNeedsSignIn(entry.authState)) ??
    accounts[0] ??
    null;
  const fileKey = figmaFileKeyFromLink(link);
  const invalid = link.trim().length > 0 && fileKey === null;

  // A fresh dialog each time it opens.
  useEffect(() => {
    if (!visible) return;
    setLink("");
    setImportError(null);
  }, [visible]);

  const runningId = importing?.openId ?? null;
  useEffect(() => {
    if (!client || !runningId) return undefined;
    const openId = runningId;
    return client.on("figcraft.figma.open.progress", (message) => {
      if (message.payload.openId !== openId) return;
      const { phase, page, done, total, elapsed_ms } = message.payload;
      const progress: ImportProgress = {
        phase: phase ?? "loading",
        page,
        done,
        total,
        ...(elapsed_ms === undefined ? {} : { elapsed_ms, receivedAt: Date.now() }),
      };
      setImporting((current) => (current?.openId === openId ? { ...current, progress } : current));
    });
  }, [client, runningId]);

  const runImport = useCallback(
    async (key: string) => {
      if (!client || !account || importingRef.current) return;
      const openId = newOpenId();
      setImportError(null);
      setImporting({ openId, fileKey: key, progress: null, startedAt: Date.now() });
      try {
        const payload = await client.figcraft(
          "figcraft.figma.open.request",
          { accountId: account.id, fileKey: key, openId },
          { timeout: 30 * 60_000 },
        );
        if (payload.error || !payload.file) {
          const messageKey = importErrorKey(payload.errorCode);
          if (messageKey) setImportError({ message: t(messageKey), fileKey: key });
          return;
        }
        const failed = (payload.pageErrors ?? []).map((entry) =>
          t("figcraft.figma.pageFailed", {
            page: entry.name,
            reason: t(pageErrorReasonKey(entry.errorCode)),
          }),
        );
        bump(serverId);
        update(serverId, {
          selectedPath: payload.file.path,
          mode: "grid",
          openPage: null,
          openPart: null,
          pageErrors: failed.length > 0 ? { path: payload.file.path, lines: failed } : null,
        });
        close();
      } catch {
        setImportError({ message: t("figcraft.importDialog.errors.network"), fileKey: key });
      } finally {
        setImporting(null);
      }
    },
    [account, bump, client, close, serverId, t, update],
  );

  const cancelImport = useCallback(async () => {
    const current = importingRef.current;
    if (!client || !current) return;
    await client
      .figcraft("figcraft.figma.open.cancel.request", { openId: current.openId })
      .catch(() => undefined);
  }, [client]);

  // Cancel (and the close button) stop a running import first; otherwise they close the dialog.
  const pressCancel = useCallback(() => {
    if (importingRef.current) void cancelImport();
    else close();
  }, [cancelImport, close]);
  const pressImport = useCallback(() => {
    if (fileKey) void runImport(fileKey);
  }, [fileKey, runImport]);
  const tryAgain = useCallback(() => {
    if (importError) void runImport(importError.fileKey);
  }, [importError, runImport]);
  const pickAccount = useCallback((id: string) => setAccountId(id), []);
  const onFocus = useCallback(() => setFocused(true), []);
  const onBlur = useCallback(() => setFocused(false), []);

  const header = useMemo(
    () => ({
      title: t("figcraft.importDialog.title"),
      subtitle: account ? (
        <AccountLine
          accounts={accounts}
          account={account}
          disabled={importing !== null}
          onPick={pickAccount}
        />
      ) : undefined,
    }),
    [account, accounts, importing, pickAccount, t],
  );
  const footer = useMemo(
    () => (
      <ImportFooter
        importing={importing}
        canImport={fileKey !== null && account !== null}
        onCancel={pressCancel}
        onImport={pressImport}
      />
    ),
    [account, fileKey, importing, pressCancel, pressImport],
  );
  const locked = importing !== null;
  return (
    <AdaptiveModalSheet
      visible={visible}
      onClose={pressCancel}
      testID="figcraft-figma-browser"
      header={header}
      footer={footer}
      desktopMaxWidth={560}
    >
      <View style={styles.body}>
        <View style={styles.field}>
          <Text style={styles.label}>{t("figcraft.importDialog.linkLabel")}</Text>
          <View
            style={[
              styles.linkBox,
              focused ? styles.linkBoxFocused : null,
              invalid ? styles.linkBoxInvalid : null,
              locked ? styles.locked : null,
            ]}
          >
            <ThemedFigma size={16} uniProps={mutedTint} />
            <TextInput
              value={link}
              onChangeText={setLink}
              onSubmitEditing={pressImport}
              onFocus={onFocus}
              onBlur={onBlur}
              editable={!locked}
              placeholder={t("figcraft.importDialog.linkPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              style={LINK_INPUT_STYLE}
              testID="figcraft-figma-file-url"
            />
          </View>
          {invalid ? (
            <Text style={styles.error} testID="figcraft-import-link-error">
              {t("figcraft.importDialog.errors.notAFileLink")}
            </Text>
          ) : (
            <Text style={styles.hint}>{t("figcraft.importDialog.linkHint")}</Text>
          )}
          {importError ? (
            <View style={styles.errorRow} testID="figcraft-import-error">
              <Text style={[styles.error, styles.flex]}>{importError.message}</Text>
              <Button size="sm" variant="ghost" onPress={tryAgain} testID="figcraft-import-retry">
                {t("figcraft.importDialog.tryAgain")}
              </Button>
            </View>
          ) : null}
        </View>
        <View style={styles.divider} />
        {account ? (
          <BrowseSection
            serverId={serverId}
            account={account}
            locked={locked}
            onImport={runImport}
          />
        ) : (
          <NoAccount serverId={serverId} accounts={accounts} loading={accountsLoading} />
        )}
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  body: { gap: 20, paddingBottom: theme.spacing[2] },
  flex: { flex: 1, minWidth: 0 },
  field: { gap: theme.spacing[2] },
  label: { fontSize: 13, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  linkBox: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  linkBoxFocused: { borderColor: theme.colors.foregroundMuted },
  linkBoxInvalid: { borderColor: theme.colors.statusDanger },
  linkInput: {
    flex: 1,
    minWidth: 0,
    height: 38,
    fontSize: 14,
    color: theme.colors.foreground,
  },
  hint: { fontSize: 13, color: theme.colors.foregroundMuted },
  error: { fontSize: 13, color: theme.colors.statusDanger },
  errorRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  divider: { height: 1, backgroundColor: theme.colors.border },
  section: { gap: theme.spacing[1] },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 28,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  textButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 4,
    borderRadius: 6,
  },
  textButtonLabel: { fontSize: 13, color: theme.colors.foregroundMuted },
  teamForm: { gap: theme.spacing[1], paddingBottom: theme.spacing[2] },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  teamInput: {
    flex: 1,
    minWidth: 0,
    height: 32,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    fontSize: 13,
  },
  teamInputFocused: { borderColor: theme.colors.foregroundMuted },
  crumbs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexWrap: "wrap",
    paddingBottom: 4,
  },
  crumb: { fontSize: 13, color: theme.colors.foregroundMuted },
  crumbCurrent: { fontSize: 13, color: theme.colors.foreground },
  row: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[2],
    borderRadius: 8,
  },
  rowHovered: { backgroundColor: theme.colors.surfaceSidebarHover },
  locked: { opacity: 0.55 },
  thumb: {
    width: 48,
    height: 32,
    borderRadius: 6,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface2,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  thumbImage: { width: 48, height: 32 },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  rowName: { fontSize: 14, color: theme.colors.foreground },
  muted: { fontSize: 13, color: theme.colors.foregroundMuted },
  accountLine: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], paddingTop: 4 },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: theme.colors.surface2,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 10,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  accountName: { fontSize: 13, color: theme.colors.foreground, flexShrink: 1 },
  footer: { flex: 1, minWidth: 0, gap: theme.spacing[3] },
  progress: { gap: theme.spacing[2] },
  track: { height: 4, borderRadius: 2, backgroundColor: theme.colors.surface2, overflow: "hidden" },
  fill: { height: 4, borderRadius: 2, backgroundColor: theme.colors.accent },
  footerButtons: { flexDirection: "row", justifyContent: "flex-end", gap: theme.spacing[2] },
}));

const LINK_INPUT_STYLE = [styles.linkInput, NO_OUTLINE];
