import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Figma, FileImage, FolderOpen, Plus, Search } from "lucide-react-native";
import type { FigcraftFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Button,
  GumloopRow,
  useFilePicker,
  useHostFeature,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import {
  bytesToBase64,
  errorText,
  fileBadge,
  groupFiles,
  useFigcraftFiles,
  useFigcraftStatus,
  useFigcraftView,
  useFigcraftViewStore,
  useFigmaAccounts,
} from "./data";
import { useFigmaBrowserStore } from "./figma-browser";

const ThemedSearch = withUnistyles(Search);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function relativeTime(ms: number): string {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return new Date(ms).toLocaleDateString();
}

function FileRow({
  file,
  selected,
  onOpen,
}: {
  file: FigcraftFile;
  selected: boolean;
  onOpen: (file: FigcraftFile) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(file), [file, onOpen]);
  const badge = fileBadge(file);
  const secondLine = useMemo(
    () => (
      <Text style={styles.second} numberOfLines={1}>
        {badge.kind === "figma"
          ? t("figcraft.panel.figma", { team: badge.team })
          : t("figcraft.panel.local")}
        {" · "}
        {relativeTime(file.mtime_ms)}
      </Text>
    ),
    [badge.kind, badge.team, file.mtime_ms, t],
  );
  return (
    <GumloopRow
      icon={badge.kind === "figma" ? Figma : FileImage}
      label={file.name}
      selected={selected}
      onPress={open}
      testID={`figcraft-file-${file.name}`}
      secondLine={secondLine}
    />
  );
}

/**
 * The FigCraft screen's own left column (spec 48.2, 38 §4.3): search, "+ New design", "Import…",
 * "Import from Figma" (with a connected account), and the designs grouped by workspace,
 * Designs and Figma team. On phones it is the drawer's drill-in and the screen's list.
 */
export function FigcraftPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const supported = useHostFeature(serverId, "figcraft");
  const { status } = useFigcraftStatus(serverId);
  const ready = supported && status?.state === "ready";
  const view = useFigcraftView(serverId);
  const update = useFigcraftViewStore((state) => state.update);
  const bump = useFigcraftViewStore((state) => state.bump);
  const { files } = useFigcraftFiles(serverId, ready);
  const { accounts } = useFigmaAccounts(serverId);
  const openBrowser = useFigmaBrowserStore((state) => state.open);
  const { pickFiles } = useFilePicker();
  const [busy, setBusy] = useState(false);

  const select = useCallback(
    (file: FigcraftFile) => update(serverId, { selectedPath: file.path, mode: "grid" }),
    [serverId, update],
  );
  const setQuery = useCallback((query: string) => update(serverId, { query }), [serverId, update]);

  const createDesign = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    try {
      const payload = await client.figcraft("figcraft.files.create.request", {
        name: t("figcraft.panel.newName"),
      });
      if (payload.error || !payload.file) throw new Error(payload.error ?? "");
      bump(serverId);
      // A new design opens straight in the editor (spec A48.2).
      update(serverId, { selectedPath: payload.file.path, mode: "editor" });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }, [bump, client, serverId, t, toast, update]);

  const importDesign = useCallback(async () => {
    if (!client) return;
    const picked = await pickFiles().catch(() => null);
    const file = picked?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const bytes = await file.readBytes();
      const payload = await client.figcraft(
        "figcraft.files.import.request",
        { name: file.fileName, bytesBase64: bytesToBase64(bytes) },
        { timeout: 300_000 },
      );
      if (payload.error || !payload.file) throw new Error(payload.error ?? "");
      bump(serverId);
      update(serverId, { selectedPath: payload.file.path, mode: "grid" });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }, [bump, client, pickFiles, serverId, toast, update]);

  const groups = groupFiles(files);
  return (
    <ScrollView contentContainerStyle={styles.content} testID="figcraft-panel">
      <View style={styles.search}>
        <ThemedSearch size={14} uniProps={mutedTint} />
        <TextInput
          value={view.query}
          onChangeText={setQuery}
          placeholder={t("figcraft.panel.search")}
          style={styles.searchInput}
          testID="figcraft-search"
        />
      </View>
      <View style={styles.actions}>
        <Button
          size="sm"
          variant="default"
          leftIcon={Plus}
          onPress={createDesign}
          disabled={!ready || busy}
          testID="figcraft-new"
        >
          {t("figcraft.panel.newDesign").replace(/^\+\s*/, "")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          leftIcon={FolderOpen}
          onPress={importDesign}
          disabled={!ready || busy}
          testID="figcraft-import"
        >
          {t("figcraft.panel.import")}
        </Button>
        {accounts.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={Figma}
            onPress={openBrowser}
            disabled={!ready}
            testID="figcraft-import-figma"
          >
            {t("figcraft.panel.importFromFigma")}
          </Button>
        ) : null}
      </View>
      {groups.length === 0 ? <Text style={styles.empty}>{t("figcraft.panel.empty")}</Text> : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.group}>
          <Text style={styles.heading}>{group.label}</Text>
          <View style={styles.rows}>
            {group.files.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                selected={view.selectedPath === file.path}
                onOpen={select}
              />
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  content: { paddingHorizontal: 10, paddingBottom: 16, gap: theme.spacing[3] },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
    height: 32,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  searchInput: { flex: 1, fontSize: 13, color: theme.colors.foreground, paddingVertical: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2], paddingHorizontal: 2 },
  group: { gap: theme.spacing[1] },
  rows: { gap: 3 },
  heading: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[2],
    paddingTop: theme.spacing[2],
  },
  second: { fontSize: 12, color: theme.colors.foregroundMuted },
  empty: { fontSize: 13, color: theme.colors.foregroundMuted, paddingHorizontal: theme.spacing[2] },
}));
