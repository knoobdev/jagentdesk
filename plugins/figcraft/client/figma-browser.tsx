import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import type { FigcraftFigmaBrowseEntry } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  AdaptiveModalSheet,
  Button,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText, useFigcraftViewStore, useFigmaAccounts } from "./data";

// "Import from Figma" (spec 48.2, 48.2b): an account's teams → projects → files over REST, or a
// pasted file URL. Opening a file makes its working copy on the host and selects it.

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
  label: string;
}

export function FigmaBrowserModal({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const toast = useToast();
  const visible = useFigmaBrowserStore((state) => state.visible);
  const close = useFigmaBrowserStore((state) => state.close);
  const { accounts } = useFigmaAccounts(serverId);
  const update = useFigcraftViewStore((state) => state.update);
  const bump = useFigcraftViewStore((state) => state.bump);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [path, setPath] = useState<Level[]>([]);
  const [entries, setEntries] = useState<FigcraftFigmaBrowseEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [team, setTeam] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ page: string; done: number; total: number } | null>(
    null,
  );
  const account = accounts.find((entry) => entry.id === accountId) ?? accounts[0] ?? null;
  const level = path.at(-1) ?? null;

  useEffect(() => {
    if (!visible || !client || !account) return undefined;
    let cancelled = false;
    setError(null);
    client
      .figcraft("figcraft.figma.browse.request", {
        accountId: account.id,
        teamId: level?.teamId ?? null,
        projectId: level?.projectId ?? null,
      })
      .then((payload) => {
        if (!cancelled) {
          setEntries(payload.entries);
          setError(payload.error);
        }
        return payload;
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorText(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [account, client, level, visible]);

  // "Loading {{page}} ({{done}}/{{total}})…" while the daemon fetches the file page by page.
  useEffect(() => {
    if (!client || !opening) return undefined;
    return client.on("figcraft.figma.open.progress", (message) => {
      if (message.payload.fileKey === opening && message.payload.done < message.payload.total)
        setProgress(message.payload);
    });
  }, [client, opening]);

  const openFile = useCallback(
    async (fileKey: string) => {
      if (!client || !account) return;
      setBusy(true);
      setError(null);
      setProgress(null);
      setOpening(fileKey);
      try {
        const payload = await client.figcraft(
          "figcraft.figma.open.request",
          { accountId: account.id, fileKey },
          { timeout: 30 * 60_000 },
        );
        if (payload.error || !payload.file) throw new Error(payload.error ?? "");
        if (payload.notice) toast.show(payload.notice);
        const failed = (payload.pageErrors ?? []).map((entry) =>
          t("figcraft.figma.pageFailed", { page: entry.name, reason: entry.error }),
        );
        bump(serverId);
        update(serverId, {
          selectedPath: payload.file.path,
          mode: "grid",
          pageErrors: failed.length > 0 ? { path: payload.file.path, lines: failed } : null,
        });
        close();
      } catch (caught) {
        setError(errorText(caught));
      } finally {
        setBusy(false);
        setOpening(null);
        setProgress(null);
      }
    },
    [account, bump, client, close, serverId, t, toast, update],
  );

  const addTeam = useCallback(async () => {
    if (!client || !account || !team.trim()) return;
    const payload = await client.figcraft("figcraft.figma.teams.add.request", {
      accountId: account.id,
      team: team.trim(),
    });
    if (payload.error) setError(payload.error);
    else {
      setTeam("");
      setPath([]);
    }
  }, [account, client, team]);

  const enter = useCallback(
    (entry: FigcraftFigmaBrowseEntry) => {
      if (entry.kind === "file") {
        void openFile(entry.id);
        return;
      }
      setPath((current) => [
        ...current,
        entry.kind === "team"
          ? { teamId: entry.id, projectId: null, label: entry.name }
          : { teamId: level?.teamId ?? null, projectId: entry.id, label: entry.name },
      ]);
    },
    [level, openFile],
  );

  const goBack = useCallback(() => setPath((current) => current.slice(0, -1)), []);
  const header = useMemo(
    () => ({
      title: t("figcraft.figma.browseTitle"),
      subtitle: account ? `${account.handle}${level ? ` · ${level.label}` : ""}` : undefined,
      back: level ? { onPress: goBack, label: t("figcraft.figma.back") } : undefined,
    }),
    [account, goBack, level, t],
  );
  const pickAccount = useCallback((id: string) => {
    setAccountId(id);
    setPath([]);
  }, []);
  const pressOpenUrl = useCallback(() => void openFile(fileUrl.trim()), [fileUrl, openFile]);
  const pressAddTeam = useCallback(() => void addTeam(), [addTeam]);
  return (
    <AdaptiveModalSheet
      visible={visible}
      onClose={close}
      testID="figcraft-figma-browser"
      header={header}
    >
      <View style={styles.body}>
        {accounts.length > 1 ? (
          <View style={styles.row}>
            {accounts.map((entry) => (
              <AccountChip
                key={entry.id}
                id={entry.id}
                label={entry.handle}
                selected={entry.id === account?.id}
                onPick={pickAccount}
              />
            ))}
          </View>
        ) : null}
        <View style={styles.row}>
          <TextInput
            value={fileUrl}
            onChangeText={setFileUrl}
            placeholder={t("figcraft.figma.filePlaceholder")}
            style={styles.input}
            testID="figcraft-figma-file-url"
          />
          <Button
            size="sm"
            variant="default"
            disabled={busy || !fileUrl.trim()}
            onPress={pressOpenUrl}
          >
            {t("figcraft.figma.openFile")}
          </Button>
        </View>
        {!level ? (
          <View style={styles.row}>
            <TextInput
              value={team}
              onChangeText={setTeam}
              placeholder={t("figcraft.figma.teamPlaceholder")}
              style={styles.input}
              testID="figcraft-figma-team"
            />
            <Button size="sm" variant="outline" disabled={!team.trim()} onPress={pressAddTeam}>
              {t("figcraft.figma.addTeam")}
            </Button>
          </View>
        ) : null}
        {opening ? (
          <Text style={styles.muted} testID="figcraft-figma-opening">
            {progress
              ? t("figcraft.figma.loadingPage", {
                  page: progress.page,
                  done: progress.done + 1,
                  total: progress.total,
                })
              : t("figcraft.figma.opening")}
          </Text>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!level && entries.length === 0 ? (
          <Text style={styles.muted}>{t("figcraft.figma.noTeams")}</Text>
        ) : null}
        {entries.map((entry) => (
          <EntryRow
            key={`${entry.kind}:${entry.id}`}
            entry={entry}
            disabled={busy}
            onEnter={enter}
          />
        ))}
      </View>
    </AdaptiveModalSheet>
  );
}

function AccountChip({
  id,
  label,
  selected,
  onPick,
}: {
  id: string;
  label: string;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  const pick = useCallback(() => onPick(id), [id, onPick]);
  return (
    <Button size="sm" variant={selected ? "default" : "outline"} onPress={pick}>
      {label}
    </Button>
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
  const press = useCallback(() => onEnter(entry), [entry, onEnter]);
  return (
    <Pressable
      style={styles.entry}
      onPress={press}
      disabled={disabled}
      testID={`figcraft-figma-${entry.kind}-${entry.id}`}
    >
      <Text style={styles.entryName}>{entry.name}</Text>
      <Text style={styles.muted}>{entry.kind}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  body: { gap: theme.spacing[3], paddingBottom: theme.spacing[4] },
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  input: {
    flex: 1,
    minWidth: 180,
    height: 32,
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    color: theme.colors.foreground,
    fontSize: 13,
  },
  entry: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface1,
  },
  entryName: { fontSize: 14, color: theme.colors.foreground },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  error: { fontSize: 13, color: theme.colors.destructive },
}));
