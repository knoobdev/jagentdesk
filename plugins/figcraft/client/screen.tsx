import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  type PressableStateCallbackType,
} from "react-native";
import { StyleSheet, UnistylesRuntime, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Download, Figma, MessageSquare, PenTool, Upload } from "lucide-react-native";
import type {
  FigcraftFigmaNotSaved,
  FigcraftFile,
  FigcraftPage,
  FigcraftStatus,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Alert,
  Button,
  PageHeader,
  confirmDialog,
  isWeb,
  openExternalUrl,
  useGumloopPageGutterStyle,
  useHostFeature,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useIsCompactFormFactor,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { FigcraftChatPanel, useFigcraftChat } from "./chat";
import {
  base64ToBytes,
  errorText,
  useFigcraftFiles,
  useFigcraftStatus,
  useFigcraftView,
  useFigcraftViewStore,
} from "./data";
import { FigcraftEditorFrame } from "./editor-frame";
import {
  CommentsTab,
  FollowBanner,
  PresenceAvatars,
  useFigmaLive,
  type FigmaLive,
} from "./figma-live";
import { FigmaBrowserModal } from "./figma-browser";
import { FigcraftPanel } from "./panel";
import { pngSize, TILE_LOADING, tileLayout } from "./view-model";

const ThemedArrowLeft = withUnistyles(ArrowLeft);
const foregroundTint = (theme: Theme) => ({ color: theme.colors.foreground });
const TILE_PADDING = 8;

function formatBytes(value: number | null): string {
  if (value === null) return "?";
  return value > 1_000_000
    ? `${(value / 1_000_000).toFixed(1)} MB`
    : `${Math.round(value / 1000)} kB`;
}

/** Spec 48.1: download progress, failure with Retry, unsupported host. */
function InstallCard({ status, retry }: { status: FigcraftStatus | null; retry: () => void }) {
  const { t } = useTranslation();
  if (!status || status.state === "ready") return null;
  if (status.state === "unsupported")
    return (
      <Alert
        variant="warning"
        title={t("figcraft.install.unsupported", { os: status.os, arch: status.arch })}
      />
    );
  if (status.state === "failed")
    return (
      <View testID="figcraft-install-failed">
        <Alert variant="error" title={t("figcraft.install.failed", { reason: status.error ?? "" })}>
          <Button size="sm" variant="outline" onPress={retry} testID="figcraft-install-retry">
            {t("figcraft.install.retry")}
          </Button>
        </Alert>
      </View>
    );
  const verifying = status.state === "verifying";
  return (
    <View testID="figcraft-install-progress">
      <Alert
        variant="info"
        title={t(verifying ? "figcraft.install.verifying" : "figcraft.install.downloading", {
          version: status.version,
        })}
        description={
          verifying
            ? undefined
            : t("figcraft.install.progress", {
                received: formatBytes(status.receivedBytes),
                total: formatBytes(status.totalBytes),
              })
        }
      />
    </View>
  );
}

/** A rendered page preview: the PNG and its pixel size, or why there is none. */
type Preview =
  | { kind: "image"; uri: string; width: number; height: number }
  | { kind: "empty" }
  | { kind: "failed" };

/** Page previews by `path\0mtime\0page`, kept while the app runs (spec 48.2: cached). */
const previewCache = new Map<string, Preview>();

function usePagePreview(serverId: string, file: FigcraftFile, page: FigcraftPage) {
  const client = useHostRuntimeClient(serverId);
  const part = page.part?.n ?? null;
  const key = `${file.path}\u0000${file.mtime_ms}\u0000${page.name}\u0000${part ?? ""}`;
  const [preview, setPreview] = useState<Preview | undefined>(previewCache.get(key));
  useEffect(() => {
    if (!client || previewCache.has(key)) {
      setPreview(previewCache.get(key));
      return undefined;
    }
    let cancelled = false;
    setPreview(undefined);
    client
      .figcraft(
        "figcraft.render.request",
        { path: file.path, page: page.name, part, scale: 0.5 },
        { timeout: 120_000 },
      )
      .then((payload) => {
        let value: Preview;
        if (payload.pngBase64) {
          const size = pngSize(payload.pngBase64);
          value = size
            ? { kind: "image", uri: `data:image/png;base64,${payload.pngBase64}`, ...size }
            : { kind: "failed" };
        } else value = { kind: payload.empty ? "empty" : "failed" };
        previewCache.set(key, value);
        if (!cancelled) setPreview(value);
        return value;
      })
      .catch(() => {
        // Not cached: the next visit tries again.
        if (!cancelled) setPreview({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [client, file.path, key, page.name, part]);
  return preview;
}

/** A page tile (spec 48.2): the real rendered page, proportional; a click opens the editor. */
function PagePreview({
  serverId,
  file,
  page,
  onOpen,
}: {
  serverId: string;
  file: FigcraftFile;
  page: FigcraftPage;
  onOpen: ((page: string, part: number | null) => void) | null;
}) {
  const { t } = useTranslation();
  const preview = usePagePreview(serverId, file, page);
  const part = page.part ?? null;
  const layout = useMemo(
    () =>
      preview?.kind === "image"
        ? tileLayout(preview.width, preview.height)
        : { frame: TILE_LOADING, image: TILE_LOADING },
    [preview],
  );
  const box = layout.frame;
  const source = useMemo(
    () => (preview?.kind === "image" ? { uri: preview.uri } : null),
    [preview],
  );
  const tileStyle = useCallback(
    ({ hovered, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.tile,
      { width: box.width + TILE_PADDING * 2 },
      onOpen && (hovered || pressed) ? styles.tileHovered : null,
    ],
    [box.width, onOpen],
  );
  const pressTile = useCallback(
    () => onOpen?.(page.name, part?.n ?? null),
    [onOpen, page.name, part?.n],
  );
  // Spec 48.2a: a page too heavy to open whole shows one tile per part.
  const partLabel = part
    ? t("figcraft.grid.part", { n: part.n, m: part.m, frames: part.frames.join(", ") })
    : null;
  let placeholder = t("figcraft.grid.rendering");
  if (preview?.kind === "empty") placeholder = t("figcraft.grid.emptyPage");
  else if (preview?.kind === "failed") placeholder = t("figcraft.grid.renderFailed");
  return (
    <Pressable
      onPress={pressTile}
      disabled={!onOpen}
      accessibilityRole="button"
      accessibilityLabel={partLabel ? `${page.name}, ${partLabel}` : page.name}
      style={tileStyle}
      testID={part ? `figcraft-page-${page.name}-part-${part.n}` : `figcraft-page-${page.name}`}
    >
      <View style={[styles.thumb, box]}>
        {source ? (
          <Image source={source} style={layout.image} resizeMode="contain" />
        ) : (
          <Text style={styles.muted}>{placeholder}</Text>
        )}
      </View>
      <Text style={styles.tileLabel} numberOfLines={1}>
        {page.name}
      </Text>
      {partLabel ? (
        <Text style={styles.tilePart} numberOfLines={1}>
          {partLabel}
        </Text>
      ) : null}
    </Pressable>
  );
}

function PreviewGrid({
  serverId,
  file,
  canEdit,
  onOpen,
}: {
  serverId: string;
  file: FigcraftFile;
  canEdit: boolean;
  onOpen: (page: string | null, part?: number | null) => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const openFile = useCallback(() => onOpen(null), [onOpen]);
  const pageErrors = useFigcraftView(serverId).pageErrors;
  const [pages, setPages] = useState<FigcraftPage[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    client
      // A large design takes the daemon seconds to read the first time.
      .figcraft("figcraft.files.inspect.request", { path: file.path }, { timeout: 120_000 })
      .then((payload) => {
        if (!cancelled) {
          setPages(payload.pages);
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
  }, [client, file.path, file.mtime_ms]);
  return (
    <ScrollView contentContainerStyle={styles.gridContent} testID="figcraft-grid">
      <View style={styles.gridHeader}>
        <View style={styles.flex}>
          <Text style={styles.fileTitle} numberOfLines={1}>
            {file.name}
          </Text>
          <Text style={styles.muted} numberOfLines={1}>
            {file.source === "figma"
              ? t("figcraft.panel.figma", { team: file.groupLabel })
              : file.groupLabel}
            {" · "}
            {t("figcraft.grid.pages", { count: pages.length })}
          </Text>
        </View>
        {canEdit ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={PenTool}
            onPress={openFile}
            testID="figcraft-open"
          >
            {t("figcraft.grid.open")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled testID="figcraft-open-desktop">
            {t("figcraft.grid.openOnDesktop")}
          </Button>
        )}
      </View>
      {canEdit ? null : <Text style={styles.muted}>{t("figcraft.grid.openOnComputer")}</Text>}
      {error ? <Alert variant="error" title={error} /> : null}
      {pageErrors?.path === file.path ? (
        <View testID="figcraft-page-errors">
          <Alert variant="warning" title={t("figcraft.figma.someFailed")}>
            {pageErrors.lines.map((line) => (
              <Text key={line} style={styles.notSaved}>
                {line}
              </Text>
            ))}
          </Alert>
        </View>
      ) : null}
      <View style={styles.grid}>
        {pages.map((page) => (
          <PagePreview
            key={`${page.id}.${page.part?.n ?? 0}`}
            serverId={serverId}
            file={file}
            page={page}
            onOpen={canEdit ? onOpen : null}
          />
        ))}
      </View>
    </ScrollView>
  );
}

type FigmaSaveState =
  | { kind: "idle" }
  | { kind: "saving"; done: number; total: number }
  | { kind: "saved"; url: string | null; notSaved: FigcraftFigmaNotSaved[]; notice: string | null }
  | {
      kind: "failed";
      message: string;
      done: number;
      total: number;
      notSaved: FigcraftFigmaNotSaved[];
      /** "Live sync is unavailable: …" when Live sync failed and the official path ran. */
      notice: string | null;
    };

function useFigmaSave(serverId: string, file: FigcraftFile) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [state, setState] = useState<FigmaSaveState>({ kind: "idle" });
  useEffect(() => {
    if (!client) return undefined;
    return client.on("figcraft.figma.save.progress", (message) => {
      if (message.payload.path === file.path)
        setState({ kind: "saving", done: message.payload.done, total: message.payload.total });
    });
  }, [client, file.path]);
  const save = useCallback(
    async (force: boolean): Promise<void> => {
      if (!client) return;
      setState({ kind: "saving", done: 0, total: 0 });
      const payload = await client
        .figcraft(
          "figcraft.figma.save.request",
          { path: file.path, force },
          { timeout: 30 * 60_000 },
        )
        .catch((error: unknown) => ({
          error: errorText(error),
          errorCode: "failed",
          outcome: "failed",
          batchesDone: 0,
          batchesTotal: 0,
          notSaved: [] as FigcraftFigmaNotSaved[],
          fileUrl: null,
          notice: null,
        }));
      if (payload.outcome === "version_changed") {
        setState({ kind: "idle" });
        const anyway = await confirmDialog({
          title: t("figcraft.figma.changedTitle"),
          message: "",
          confirmLabel: t("figcraft.figma.saveAnyway"),
          cancelLabel: t("figcraft.figma.reloadFromFigma"),
        });
        if (anyway) return save(true);
        return;
      }
      if (payload.outcome === "saved" || payload.outcome === "nothing_to_save") {
        setState({
          kind: "saved",
          url: payload.fileUrl,
          notSaved: payload.notSaved,
          notice: payload.notice ?? null,
        });
        return;
      }
      setState({
        kind: "failed",
        message: payload.error ?? payload.outcome,
        done: payload.batchesDone,
        total: payload.batchesTotal,
        notSaved: payload.notSaved,
        notice: payload.notice ?? null,
      });
    },
    [client, file.path, t],
  );
  return { state, save, reset: () => setState({ kind: "idle" }) };
}

function NotSavedList({ items }: { items: FigcraftFigmaNotSaved[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <Alert variant="warning" title={t("figcraft.figma.notSaved")}>
      {items.slice(0, 8).map((item) => (
        <Text key={`${item.nodeId ?? ""}:${item.nodeName}:${item.reason}`} style={styles.notSaved}>
          {item.nodeName}: {item.reason}
        </Text>
      ))}
    </Alert>
  );
}

function downloadBytes(name: string, base64: string): void {
  if (!isWeb) return;
  const url = URL.createObjectURL(new Blob([base64ToBytes(base64) as BlobPart]));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function SaveOutcome({ state, onRetry }: { state: FigmaSaveState; onRetry: () => void }) {
  const { t } = useTranslation();
  const url = state.kind === "saved" ? state.url : null;
  const openInFigma = useCallback(() => {
    if (url) void openExternalUrl(url);
  }, [url]);
  if (state.kind === "saved")
    return (
      <View style={styles.notice} testID="figcraft-saved-to-figma">
        <Alert variant="success" title={t("figcraft.figma.saved")}>
          {url ? (
            <Button size="sm" variant="outline" leftIcon={Figma} onPress={openInFigma}>
              {t("figcraft.figma.openInFigma")}
            </Button>
          ) : null}
        </Alert>
        <NotSavedList items={state.notSaved} />
        {state.notice ? <Alert variant="warning" title={state.notice} /> : null}
      </View>
    );
  if (state.kind === "failed")
    return (
      <View style={styles.notice} testID="figcraft-save-failed">
        <Alert variant="error" title={state.message}>
          {state.total > 0 ? (
            <Button size="sm" variant="outline" onPress={onRetry} testID="figcraft-save-retry">
              {t("figcraft.figma.retry")}
            </Button>
          ) : null}
        </Alert>
        <NotSavedList items={state.notSaved} />
        {state.notice ? (
          <View testID="figcraft-live-notice">
            <Alert variant="warning" title={state.notice} />
          </View>
        ) : null}
      </View>
    );
  return null;
}

function ChangedOnDisk({ onReload, onKeep }: { onReload: () => void; onKeep: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.notice} testID="figcraft-changed-on-disk">
      <Alert variant="info" title={t("figcraft.editor.changedOnDisk")}>
        <View style={styles.row}>
          <Button size="sm" variant="default" onPress={onReload} testID="figcraft-reload">
            {t("figcraft.editor.reload")}
          </Button>
          <Button size="sm" variant="outline" onPress={onKeep} testID="figcraft-keep-mine">
            {t("figcraft.editor.keepMine")}
          </Button>
        </View>
      </Alert>
    </View>
  );
}

function EditorBar({
  file,
  dirty,
  commentCount,
  unread,
  live,
  saveState,
  onBack,
  onExport,
  onToggleComments,
  onSaveToFigma,
}: {
  file: FigcraftFile;
  dirty: boolean;
  commentCount: number | null;
  /** New comments since the Comments tab was last open (spec 48.2e badge). */
  unread: number;
  /** Who is viewing (spec 48.2e); null for designs not from Figma or older hosts. */
  live: FigmaLive | null;
  saveState: FigmaSaveState;
  onBack: () => void;
  onExport: () => void;
  onToggleComments: () => void;
  onSaveToFigma: () => void;
}) {
  const { t } = useTranslation();
  const saving = saveState.kind === "saving";
  const saveLabel =
    saving && saveState.total > 0
      ? t("figcraft.figma.saving", { done: saveState.done, total: saveState.total })
      : t("figcraft.editor.saveToFigma");
  return (
    <View style={styles.editorBar}>
      <Pressable
        onPress={onBack}
        accessibilityLabel={t("figcraft.editor.back")}
        style={styles.iconButton}
        testID="figcraft-editor-back"
      >
        <ThemedArrowLeft size={18} uniProps={foregroundTint} />
      </Pressable>
      <Text style={styles.fileTitle} numberOfLines={1}>
        {file.name}
      </Text>
      {dirty ? (
        <View style={styles.unsaved} testID="figcraft-unsaved">
          <View style={styles.dot} />
          <Text style={styles.muted}>{t("figcraft.editor.unsaved")}</Text>
        </View>
      ) : null}
      <View style={styles.flex} />
      {live ? (
        <PresenceAvatars
          viewers={live.viewers}
          openPage={live.editor?.page ?? null}
          following={live.following?.id ?? null}
          onFollow={live.follow}
        />
      ) : null}
      <Button
        size="sm"
        variant="outline"
        leftIcon={Download}
        onPress={onExport}
        testID="figcraft-export-fig"
      >
        {t("figcraft.editor.exportFig")}
      </Button>
      {file.source === "figma" ? (
        <>
          <Button
            size="sm"
            variant="outline"
            leftIcon={MessageSquare}
            onPress={onToggleComments}
            testID="figcraft-comments-toggle"
          >
            {t("figcraft.editor.comments", { count: commentCount ?? 0 })}
          </Button>
          {unread > 0 ? (
            <View style={styles.badge} testID="figcraft-comments-badge">
              <Text style={styles.badgeText}>{unread > 99 ? "99+" : unread}</Text>
            </View>
          ) : null}
          <Button
            size="sm"
            variant="default"
            leftIcon={Upload}
            disabled={saving}
            onPress={onSaveToFigma}
            testID="figcraft-save-to-figma"
          >
            {saveLabel}
          </Button>
        </>
      ) : null}
    </View>
  );
}

function EditorView({
  serverId,
  file,
  status,
  onBack,
}: {
  serverId: string;
  file: FigcraftFile;
  status: FigcraftStatus;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { openPage, openPart } = useFigcraftView(serverId);
  const client = useHostRuntimeClient(serverId);
  const [dirty, setDirty] = useState(false);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const figmaSave = useFigmaSave(serverId, file);
  const isFigma = file.source === "figma";
  // COMPAT(figmaPresence): added in v0.12.13, remove after 2027-06-01.
  const presenceSupported = useHostFeature(serverId, "figmaPresence");
  const live = useFigmaLive({
    serverId,
    path: file.path,
    enabled: isFigma && presenceSupported,
    commentsOpen,
  });
  const commentCount = isFigma && presenceSupported ? live.openCount : null;
  const dark = UnistylesRuntime.getTheme().colorScheme === "dark";

  // An agent or another app wrote the file (spec 48.2).
  useEffect(() => {
    if (!client) return undefined;
    return client.on("figcraft.file.changed", (message) => {
      if (message.payload.path === file.path) setChangedOnDisk(true);
    });
  }, [client, file.path]);

  const exportFig = useCallback(async () => {
    if (!client) return;
    const payload = await client.figcraft(
      "figcraft.export.request",
      { path: file.path, format: "fig" },
      { timeout: 300_000 },
    );
    if (payload.error || !payload.bytesBase64) {
      toast.error(payload.error ?? "");
      return;
    }
    downloadBytes(payload.name, payload.bytesBase64);
    toast.show(t("figcraft.editor.exported", { name: payload.name }));
  }, [client, file.path, t, toast]);
  const pressExport = useCallback(() => void exportFig(), [exportFig]);
  const toggleComments = useCallback(() => setCommentsOpen((open) => !open), []);
  const closeComments = useCallback(() => setCommentsOpen(false), []);
  const saveToFigma = useCallback(() => void figmaSave.save(false), [figmaSave]);
  const reload = useCallback(() => {
    setChangedOnDisk(false);
    setReloadToken((token) => token + 1);
  }, []);
  const keepMine = useCallback(() => setChangedOnDisk(false), []);
  const saved = useCallback(() => {
    setSaveError(null);
    setDirty(false);
  }, []);
  const saveFailed = useCallback(
    (name: string, reason: string) =>
      setSaveError(t("figcraft.editor.saveFailed", { name, reason })),
    [t],
  );

  return (
    <View style={styles.editor} testID="figcraft-editor">
      <EditorBar
        file={file}
        dirty={dirty}
        commentCount={commentCount}
        unread={isFigma && presenceSupported && !commentsOpen ? live.unread : 0}
        live={isFigma && presenceSupported ? live : null}
        saveState={figmaSave.state}
        onBack={onBack}
        onExport={pressExport}
        onToggleComments={toggleComments}
        onSaveToFigma={saveToFigma}
      />
      {changedOnDisk ? <ChangedOnDisk onReload={reload} onKeep={keepMine} /> : null}
      {saveError ? (
        <View style={styles.notice}>
          <Alert variant="error" title={saveError} />
        </View>
      ) : null}
      <SaveOutcome state={figmaSave.state} onRetry={saveToFigma} />
      {live.following ? <FollowBanner viewer={live.following} onStop={live.stopFollowing} /> : null}
      <View style={styles.editorBody}>
        <View style={styles.flex}>
          <FigcraftEditorFrame
            serverId={serverId}
            file={file}
            webFiles={status.webFiles}
            version={status.version}
            dark={dark}
            page={openPage}
            part={openPart}
            reloadToken={reloadToken}
            onDirty={setDirty}
            onSaved={saved}
            onSaveFailed={saveFailed}
            onEditor={live.setEditor}
          />
        </View>
        {commentsOpen && isFigma && presenceSupported ? (
          <CommentsTab
            comments={live.comments}
            error={live.commentsError}
            showResolved={live.showResolved}
            onShowResolved={live.setShowResolved}
            activeThread={live.activeThread}
            onOpenThread={live.openThread}
            onReply={live.reply}
            onResolve={live.resolve}
            onCreate={live.create}
            newCommentWhere={live.newCommentWhere}
            onClose={closeComments}
          />
        ) : null}
      </View>
    </View>
  );
}

function ScreenBody({
  serverId,
  supported,
  status,
  retry,
  selected,
  mode,
  canEdit,
  compact,
}: {
  serverId: string;
  supported: boolean;
  status: FigcraftStatus | null;
  retry: () => void;
  selected: FigcraftFile | null;
  mode: "grid" | "editor";
  canEdit: boolean;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const update = useFigcraftViewStore((state) => state.update);
  const toGrid = useCallback(() => update(serverId, { mode: "grid" }), [serverId, update]);
  const toEditor = useCallback(
    (page: string | null, part?: number | null) =>
      update(serverId, { mode: "editor", openPage: page, openPart: part ?? null }),
    [serverId, update],
  );
  if (!supported) return <Text style={styles.muted}>{t("figcraft.updateHost")}</Text>;
  if (!status || status.state !== "ready") return <InstallCard status={status} retry={retry} />;
  if (selected && mode === "editor" && canEdit)
    return <EditorView serverId={serverId} file={selected} status={status} onBack={toGrid} />;
  if (selected)
    return <PreviewGrid serverId={serverId} file={selected} canEdit={canEdit} onOpen={toEditor} />;
  if (compact) return <FigcraftPanel serverId={serverId} />;
  return <Text style={[styles.muted, styles.centerText]}>{t("figcraft.grid.selectFile")}</Text>;
}

function HeaderActions({
  serverId,
  compact,
  hasSelection,
  chat,
}: {
  serverId: string;
  compact: boolean;
  hasSelection: boolean;
  chat: { open: boolean; setOpen(open: boolean): void };
}) {
  const { t } = useTranslation();
  const update = useFigcraftViewStore((state) => state.update);
  const { open, setOpen } = chat;
  const backToList = useCallback(
    () => update(serverId, { selectedPath: null, mode: "grid" }),
    [serverId, update],
  );
  const toggleChat = useCallback(() => setOpen(!open), [open, setOpen]);
  if (compact && hasSelection)
    return (
      <View style={styles.row}>
        <Button
          size="sm"
          variant="ghost"
          leftIcon={ArrowLeft}
          onPress={backToList}
          testID="figcraft-back-to-list"
        >
          {t("figcraft.figma.back")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          leftIcon={MessageSquare}
          onPress={toggleChat}
          testID="figcraft-chat-toggle"
        >
          {t("figcraft.chat.show")}
        </Button>
      </View>
    );
  if (!compact && !open)
    return (
      <Button
        size="sm"
        variant="outline"
        leftIcon={MessageSquare}
        onPress={toggleChat}
        testID="figcraft-chat-toggle"
      >
        {t("figcraft.chat.show")}
      </Button>
    );
  return null;
}

/** The FigCraft screen (spec 48.2). */
export function FigcraftScreen({
  serverId,
  focused = true,
}: {
  serverId: string;
  focused?: boolean;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const gutter = useGumloopPageGutterStyle();
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "figcraft");
  const { status, retry } = useFigcraftStatus(serverId);
  const ready = supported && status?.state === "ready";
  const view = useFigcraftView(serverId);
  const { files } = useFigcraftFiles(serverId, ready);
  const chat = useFigcraftChat(serverId);
  const selected = useMemo(
    () => files.find((file) => file.path === view.selectedPath) ?? null,
    [files, view.selectedPath],
  );
  // The canvas needs a browser engine and room: desktop and web only (spec 48.2).
  const canEdit = isWeb && !compact;
  const design = useMemo(
    () =>
      selected
        ? { path: selected.path, name: selected.name, figmaFileKey: selected.figmaFileKey ?? null }
        : null,
    [selected],
  );
  const actions = useMemo(
    () => (
      <HeaderActions
        serverId={serverId}
        compact={compact}
        hasSelection={Boolean(selected)}
        chat={chat}
      />
    ),
    [chat, compact, selected, serverId],
  );
  const editing = view.mode === "editor" && canEdit;
  return (
    <View style={styles.root} testID="figcraft-screen">
      <PageHeader
        icon={PenTool}
        title={t("figcraft.title")}
        description={t("figcraft.description")}
        actions={actions}
      />
      {connected ? null : (
        <View style={[styles.notice, gutter ?? styles.compactGutter]}>
          <Alert variant="warning" title={t("figcraft.offline")} />
        </View>
      )}
      <View style={styles.main}>
        <View style={[styles.content, editing ? null : (gutter ?? styles.compactGutter)]}>
          <ScreenBody
            serverId={serverId}
            supported={supported}
            status={status}
            retry={retry}
            selected={selected}
            mode={view.mode}
            canEdit={canEdit}
            compact={compact}
          />
        </View>
        {ready ? (
          <FigcraftChatPanel serverId={serverId} design={design} chat={chat} focused={focused} />
        ) : null}
      </View>
      {ready ? <FigmaBrowserModal serverId={serverId} /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, backgroundColor: theme.colors.surface0 },
  main: { flex: 1, minHeight: 0, flexDirection: "row" },
  content: { flex: 1, minWidth: 0, minHeight: 0, paddingTop: theme.spacing[2] },
  compactGutter: { paddingHorizontal: theme.spacing[4] },
  notice: {
    paddingTop: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[2],
  },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  muted: { fontSize: 13, color: theme.colors.foregroundMuted },
  centerText: { textAlign: "center", paddingTop: theme.spacing[12] },
  gridContent: { gap: theme.spacing[3], paddingBottom: theme.spacing[8] },
  gridHeader: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  fileTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    marginHorizontal: -TILE_PADDING,
  },
  tile: { padding: TILE_PADDING, gap: theme.spacing[2], borderRadius: theme.borderRadius.lg },
  tileHovered: { backgroundColor: theme.colors.surfaceSidebarHover },
  thumb: {
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  tileLabel: { fontSize: 14, color: theme.colors.foreground },
  tilePart: { fontSize: 12, color: theme.colors.foregroundMuted },
  editor: { flex: 1, minHeight: 0 },
  editorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingBottom: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  editorBody: { flex: 1, minHeight: 0, flexDirection: "row" },
  iconButton: { padding: theme.spacing[1], borderRadius: theme.borderRadius.md },
  unsaved: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.statusWarning },
  notSaved: { fontSize: 12, color: theme.colors.foreground },
  comments: {
    width: 300,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
  },
  commentsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  commentList: { gap: theme.spacing[2] },
  comment: { gap: 2 },
  commentAuthor: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  commentText: { fontSize: 13, color: theme.colors.foreground },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    marginLeft: -14,
    marginTop: -16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.destructive,
  },
  badgeText: { fontSize: 10, fontWeight: theme.fontWeight.semibold, color: "#ffffff" },
}));
