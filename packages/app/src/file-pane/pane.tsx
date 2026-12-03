import { Download } from "lucide-react-native";
import { useFileDownload } from "@/hooks/use-file-download";
import { RetainedFileView, useTextFileView } from "@/file-panels/source/panel";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DaemonClient, FileReadResult } from "@jagentdesk/client/internal/daemon-client";
import { ScrollView as RNScrollView, Text, View } from "react-native";
import { StyleSheet, UnistylesRuntime, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { FileMarkdownPreview } from "./markdown-preview";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useSessionStore, type ExplorerFile } from "@/stores/session-store";
import type { HighlightToken } from "@jagentdesk/highlight";
import { highlighter } from "@/utils/highlighter";
import { syntaxTokenStyleFor } from "@/styles/syntax-token-styles";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import { lineNumberGutterWidth } from "@/components/code-insets";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { filePreviewRenderKind } from "@/components/file-pane-render-mode";
import { confirmDialog } from "@/utils/confirm-dialog";
import { usePublishPanelInstanceAttributes } from "@/panels/panel-instance-attributes";
import { FileEditorModel, getFileConflictCallout, type FileConflictCallout } from "./editor/model";
import { createFileObservationSource } from "./editor/observation-source";
import { FileEditorView } from "./editor/lazy-view";
import { FileConflictAlert, type FileConflictAlertState } from "./conflict-alert";
import type { LiveFileModel } from "./live-file/model";
import type { AttachmentMetadata } from "@/attachments/types";
import { useAttachmentPreviewUrl } from "@/attachments/use-attachment-preview-url";
import { persistAttachmentFromBytes } from "@/attachments/service";
import { createPreviewAttachmentId, getFileNameFromPath } from "@/attachments/utils";
import { explorerFileFromReadResult } from "@/file-explorer/read-result";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import type { WorkspaceFileLocation } from "@/workspace/file-open";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { isFileQueryEnabled } from "@/components/file-pane-enabled";
import { useLiveFile } from "./live-file/hook";
import { FilePanelBar } from "./bar";
import { FileHtmlPreview } from "./html-preview";
import type { Theme } from "@/styles/theme";
import { ZoomableImage } from "@/components/zoomable-viewport/image";

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

interface CodeLineProps {
  tokens: HighlightToken[];
  lineNumber: number;
  gutterWidth: number;
  highlighted: boolean;
}

interface FilePreviewBodyProps {
  onDownload: () => void;
  preview: ExplorerFile | null;
  mode?: "preview" | "source";
  isLoading: boolean;
  isMobile: boolean;
  location: WorkspaceFileLocation;
  navigationRevision: number;
  imagePreviewUri: string | null;
  workspaceRoot: string;
  client: DaemonClient | null;
  serverId: string;
}

function trimNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

interface FileLineSelection {
  lineStart: number;
  lineEnd: number;
}

function formatFileSize({ size }: { size: number }): string {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

async function createFilePanePreview(file: FileReadResult | null): Promise<{
  file: ExplorerFile | null;
  imageAttachment: AttachmentMetadata | null;
}> {
  if (!file) {
    return { file: null, imageAttachment: null };
  }

  const explorerFile = explorerFileFromReadResult(file);
  if (file.kind !== "image") {
    return { file: explorerFile, imageAttachment: null };
  }

  const imageAttachment = await persistAttachmentFromBytes({
    id: createPreviewAttachmentId({
      mimeType: file.mime,
      path: file.path,
      size: file.size,
      modifiedAt: file.modifiedAt,
      contentLength: file.bytes.byteLength,
    }),
    bytes: file.bytes,
    mimeType: file.mime,
    fileName: getFileNameFromPath(file.path),
  });

  return {
    file: explorerFile,
    imageAttachment,
  };
}

function clampLineSelection(input: {
  lineStart?: number;
  lineEnd?: number;
  lineCount: number;
}): FileLineSelection | null {
  if (!input.lineStart || input.lineStart <= 0 || input.lineCount <= 0) {
    return null;
  }
  const lineStart = Math.min(Math.floor(input.lineStart), input.lineCount);
  const rawLineEnd =
    input.lineEnd && input.lineEnd >= input.lineStart ? input.lineEnd : input.lineStart;
  const lineEnd = Math.min(Math.floor(rawLineEnd), input.lineCount);
  return { lineStart, lineEnd: Math.max(lineStart, lineEnd) };
}

const CodeLine = React.memo(function CodeLine({
  tokens,
  lineNumber,
  gutterWidth,
  highlighted,
}: CodeLineProps) {
  const gutterStyle = useMemo(
    () => [codeLineStyles.gutter, inlineUnistylesStyle({ width: gutterWidth })],
    [gutterWidth],
  );
  const lineStyle = useMemo(
    () => [codeLineStyles.line, highlighted && codeLineStyles.highlightedLine],
    [highlighted],
  );
  const keyedTokens = useMemo(
    () => tokens.map((token, index) => ({ key: `${index}-${token.text}`, token })),
    [tokens],
  );
  return (
    <View style={lineStyle}>
      <View style={gutterStyle}>
        <Text numberOfLines={1} style={codeLineStyles.gutterText}>
          {String(lineNumber)}
        </Text>
      </View>
      <Text selectable style={codeLineStyles.lineText}>
        {keyedTokens.map(({ key, token }) => (
          <CodeLineToken key={key} token={token} />
        ))}
      </Text>
    </View>
  );
});

interface CodeLineTokenProps {
  token: HighlightToken;
}

function CodeLineToken({ token }: CodeLineTokenProps) {
  return <Text style={syntaxTokenStyleFor(token.style)}>{token.text}</Text>;
}

const codeLineStyles = StyleSheet.create((theme) => ({
  line: {
    flexDirection: "row",
  },
  highlightedLine: {
    backgroundColor: theme.colors.accentBorder,
  },
  gutter: {
    alignItems: "flex-end",
    paddingRight: theme.spacing[3],
    flexShrink: 0,
  },
  gutterText: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    lineHeight: theme.fontSize.code * 1.45,
    opacity: 0.4,
    userSelect: "none",
  },
  lineText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    lineHeight: theme.fontSize.code * 1.45,
    flex: 1,
  },
}));

function FilePreviewBody({
  preview,
  mode,
  isLoading,
  isMobile,
  location,
  navigationRevision,
  imagePreviewUri,
  onDownload,
  workspaceRoot,
  client,
  serverId,
}: FilePreviewBodyProps) {
  const theme = UnistylesRuntime.getTheme();
  const { t } = useTranslation();
  const filePath = location.path;
  // A line target means the caller wants to land on that line, so fall back to
  // the highlighted source view even for renderable files.
  const renderKind =
    preview?.kind === "text" && !location.lineStart && mode !== "source"
      ? filePreviewRenderKind(filePath)
      : null;

  const previewScrollRef = useRef<RNScrollView>(null);

  const highlightedLines = useMemo(() => {
    if (!preview || preview.kind !== "text" || renderKind) {
      return null;
    }

    return highlighter().highlightCode(preview.content ?? "", filePath);
  }, [renderKind, preview, filePath]);

  const gutterWidth = useMemo(() => {
    if (!highlightedLines) return 0;
    return lineNumberGutterWidth(highlightedLines.length, theme.fontSize.code);
  }, [highlightedLines, theme.fontSize.code]);
  const lineHeight = theme.fontSize.code * 1.45;
  const lineSelection = useMemo(() => {
    if (!highlightedLines) {
      return null;
    }
    return clampLineSelection({
      lineStart: location.lineStart,
      lineEnd: location.lineEnd,
      lineCount: highlightedLines.length,
    });
  }, [highlightedLines, location.lineEnd, location.lineStart]);

  useEffect(() => {
    if (!lineSelection) {
      return;
    }
    const timeout = setTimeout(() => {
      previewScrollRef.current?.scrollTo({
        y: Math.max(0, (lineSelection.lineStart - 1) * lineHeight),
        animated: false,
      });
    }, 0);
    return () => clearTimeout(timeout);
  }, [lineHeight, lineSelection, navigationRevision]);

  if (isLoading && !preview) {
    return (
      <View style={styles.centerState}>
        <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
        <Text style={styles.loadingText}>{t("panels.file.loading")}</Text>
      </View>
    );
  }

  if (!preview) {
    return (
      <View style={styles.centerState}>
        <Text style={styles.emptyText}>{t("panels.file.noPreview")}</Text>
      </View>
    );
  }

  if (preview.kind === "text") {
    if (renderKind === "html") {
      // The HTML document owns its own scrolling, so no ScrollView wrapper here.
      return (
        <View style={styles.previewScrollContainer}>
          <FileHtmlPreview html={preview.content ?? ""} testID="file-html-preview" />
        </View>
      );
    }

    if (renderKind === "markdown") {
      return (
        <View style={styles.previewScrollContainer}>
          <RNScrollView
            ref={previewScrollRef}
            style={styles.previewContent}
            contentContainerStyle={styles.previewMarkdownScrollContent}
            showsVerticalScrollIndicator
          >
            <FileMarkdownPreview
              source={preview.content ?? ""}
              filePath={filePath}
              workspaceRoot={workspaceRoot}
              client={client}
              serverId={serverId}
            />
          </RNScrollView>
        </View>
      );
    }

    const lines = highlightedLines ?? [[{ text: preview.content ?? "", style: null }]];
    const keyedLines = lines.map((tokens, index) => ({
      key: `line-${index}`,
      tokens,
      lineNumber: index + 1,
    }));
    const codeLines = (
      <View dataSet={CODE_SURFACE_DATASET}>
        {keyedLines.map(({ key, tokens, lineNumber }) => (
          <CodeLine
            key={key}
            tokens={tokens}
            lineNumber={lineNumber}
            gutterWidth={gutterWidth}
            highlighted={
              Boolean(lineSelection) &&
              lineNumber >= (lineSelection?.lineStart ?? 0) &&
              lineNumber <= (lineSelection?.lineEnd ?? 0)
            }
          />
        ))}
      </View>
    );

    return (
      <View style={styles.previewScrollContainer}>
        <RNScrollView
          ref={previewScrollRef}
          style={styles.previewContent}
          showsVerticalScrollIndicator
        >
          {isMobile ? (
            <View style={styles.previewCodeScrollContent}>{codeLines}</View>
          ) : (
            <RNScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator
              contentContainerStyle={styles.previewCodeScrollContent}
            >
              {codeLines}
            </RNScrollView>
          )}
        </RNScrollView>
      </View>
    );
  }

  if (preview.kind === "image") {
    if (!imagePreviewUri) {
      return (
        <View style={styles.centerState}>
          <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
          <Text style={styles.loadingText}>{t("panels.file.loading")}</Text>
        </View>
      );
    }

    return <ZoomableImage uri={imagePreviewUri} testID="image-file-preview" />;
  }

  return (
    <View style={styles.centerState}>
      <Text style={styles.emptyText}>{t("panels.file.binaryPreviewUnavailable")}</Text>
      <Text style={styles.binaryMetaText}>{formatFileSize({ size: preview.size })}</Text>
      <Button variant="outline" leftIcon={Download} onPress={onDownload}>
        {t("workspace.fileActions.download")}
      </Button>
    </View>
  );
}

export function FilePane({
  serverId,
  workspaceId,
  workspaceRoot,
  location,
  navigationRevision,
}: {
  serverId: string;
  workspaceId?: string | null;
  workspaceRoot: string;
  location: WorkspaceFileLocation;
  navigationRevision: number;
}) {
  const { t } = useTranslation();
  const isMobile = useIsCompactFormFactor();
  const [resolvedPreview, setResolvedPreview] = useState<{
    key: string | null;
    file: ExplorerFile | null;
    imageAttachment: AttachmentMetadata | null;
  }>({ key: null, file: null, imageAttachment: null });

  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const normalizedWorkspaceRoot = useMemo(() => workspaceRoot.trim(), [workspaceRoot]);
  const normalizedFilePath = useMemo(() => trimNonEmpty(location.path), [location.path]);
  const readTarget = useMemo(
    () =>
      normalizedFilePath
        ? resolveFilePreviewReadTarget({
            path: normalizedFilePath,
            workspaceRoot: normalizedWorkspaceRoot,
          })
        : null,
    [normalizedFilePath, normalizedWorkspaceRoot],
  );

  // Re-read the file when this pane becomes visible again (#445). `isActive`
  // covers tab switches; active app visibility covers backgrounding and returning
  // from another window after an external edit. The gate lives in isFileQueryEnabled.
  const isActive = useRetainedPanelActive();
  const isAppVisible = useAppActivelyVisible();
  const enabled = isFileQueryEnabled({
    hasReadTarget: Boolean(client && readTarget),
    isTabActive: isActive,
    isAppVisible,
  });
  const downloadFile = useFileDownload({
    serverId,
    workspaceId,
    workspaceRoot: readTarget?.cwd ?? normalizedWorkspaceRoot,
  });
  const onDownload = useCallback(() => {
    if (readTarget)
      downloadFile({
        fileName: location.path.split(/[\\/]/).pop() ?? location.path,
        path: readTarget.path,
      });
  }, [downloadFile, location.path, readTarget]);
  // Live version observation stays on: the file is read-only here, but it can
  // change externally (an agent editing on the host), so the preview keeps
  // following the observed version.
  const liveFile = useLiveFile({
    client,
    cwd: readTarget?.cwd ?? null,
    path: readTarget?.path ?? null,
    enabled,
    liveUpdates: true,
  });

  useEffect(() => {
    if (!liveFile.file) return;
    let active = true;
    const key = readTarget ? `${readTarget.cwd}:${readTarget.path}` : null;
    void (async () => {
      const nextPreview = await createFilePanePreview(liveFile.file);
      if (active) setResolvedPreview({ key, ...nextPreview });
    })();
    return () => {
      active = false;
    };
  }, [liveFile.file, readTarget]);

  const previewKey = readTarget ? `${readTarget.cwd}:${readTarget.path}` : null;

  const preview = resolvedPreview.key === previewKey ? resolvedPreview.file : null;
  const imagePreview = useAttachmentPreviewUrl(
    resolvedPreview.key === previewKey ? resolvedPreview.imageAttachment : null,
  );

  const imagePreviewUri = imagePreview.status === "ready" ? imagePreview.url : null;
  const lineCount =
    preview?.kind === "text" ? (preview.content ?? "").split("\n").length : undefined;
  const errorMessage = getFileErrorMessage(liveFile.error, t("panels.file.failedToLoad"));

  // COMPAT(workspaceFileEditing): the daemon advertises this once it supports fs.file.write.
  const supportsEditing = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.workspaceFileEditing === true,
  );
  // The one editor buffer feeds both Source and Preview; cap edits at the daemon write limit.
  const editable = Boolean(
    isWeb && supportsEditing && preview?.kind === "text" && preview.size <= 1024 * 1024,
  );

  return (
    <FilePanePresentation
      onDownload={onDownload}
      serverId={serverId}
      workspaceRoot={normalizedWorkspaceRoot}
      client={client}
      readTarget={readTarget}
      preview={preview}
      liveFileModel={liveFile.model}
      editable={editable}
      onRetryRead={liveFile.refresh}
      retryingRead={liveFile.isRetrying}
      retryLabel={t("common.actions.retry")}
      lineCount={lineCount}
      disconnectedMessage={t("workspace.terminal.hostDisconnected")}
      errorMessage={errorMessage}
      isLoading={liveFile.isFetching}
      isMobile={isMobile}
      location={location}
      navigationRevision={navigationRevision}
      imagePreviewUri={imagePreviewUri}
    />
  );
}

function getFileErrorMessage(error: unknown, fallback: string): string | null {
  if (!error) return null;
  if (typeof error === "string") return error;
  return error instanceof Error ? error.message : fallback;
}

function FilePanePresentation({
  serverId,
  workspaceRoot,
  client,
  readTarget,
  preview,
  liveFileModel,
  editable,
  onRetryRead,
  retryingRead,
  retryLabel,
  lineCount,
  disconnectedMessage,
  errorMessage,
  isLoading,
  isMobile,
  location,
  navigationRevision,
  imagePreviewUri,
  onDownload,
}: {
  serverId: string;
  workspaceRoot: string;
  client: DaemonClient | null;
  readTarget: { cwd: string; path: string } | null;
  preview: ExplorerFile | null;
  liveFileModel: LiveFileModel;
  editable: boolean;
  onRetryRead: () => void;
  retryingRead: boolean;
  retryLabel: string;
  lineCount?: number;
  disconnectedMessage: string;
  errorMessage: string | null;
  isLoading: boolean;
  isMobile: boolean;
  location: WorkspaceFileLocation;
  navigationRevision: number;
  imagePreviewUri: string | null;
  onDownload: () => void;
}) {
  const [view, setView] = useTextFileView(location, navigationRevision);
  const hasPreview = preview?.kind === "text" && filePreviewRenderKind(location.path) !== null;
  const showPreview = hasPreview && view === "preview";
  const previewLocation = useMemo(() => ({ path: location.path }), [location.path]);
  if (!client && readTarget) {
    return (
      <View style={styles.container} testID="workspace-file-pane">
        <View style={styles.centerState}>
          <Text style={styles.errorText}>{disconnectedMessage}</Text>
        </View>
      </View>
    );
  }

  if (editable && client && readTarget && preview?.kind === "text") {
    return (
      <EditableFilePane
        onDownload={onDownload}
        key={`${serverId}:${readTarget.cwd}:${readTarget.path}`}
        client={client}
        cwd={readTarget.cwd}
        path={readTarget.path}
        preview={preview}
        liveFileModel={liveFileModel}
        filename={getFileNameFromPath(location.path) ?? location.path}
        location={location}
        navigationRevision={navigationRevision}
        onRetryRead={onRetryRead}
        retryingRead={retryingRead}
        workspaceRoot={workspaceRoot}
        serverId={serverId}
      />
    );
  }

  if (errorMessage) {
    return (
      <View style={styles.container} testID="workspace-file-pane">
        <View style={styles.centerState}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Button variant="outline" size="sm" onPress={onRetryRead} loading={retryingRead}>
            {retryLabel}
          </Button>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container} testID="workspace-file-pane">
      {preview ? (
        <FilePanelBar
          size={preview.size}
          lineCount={lineCount}
          view={hasPreview ? view : undefined}
          onViewChange={hasPreview ? setView : undefined}
        />
      ) : null}
      {hasPreview ? (
        <RetainedFileView active={showPreview}>
          <FilePreviewBody
            preview={preview}
            isLoading={isLoading}
            isMobile={isMobile}
            location={previewLocation}
            navigationRevision={navigationRevision}
            onDownload={onDownload}
            imagePreviewUri={imagePreviewUri}
            workspaceRoot={workspaceRoot}
            client={client}
            serverId={serverId}
          />
        </RetainedFileView>
      ) : null}
      <RetainedFileView active={!showPreview}>
        <FilePreviewBody
          mode="source"
          preview={preview}
          isLoading={isLoading}
          isMobile={isMobile}
          location={location}
          navigationRevision={navigationRevision}
          onDownload={onDownload}
          imagePreviewUri={imagePreviewUri}
          workspaceRoot={workspaceRoot}
          client={client}
          serverId={serverId}
        />
      </RetainedFileView>
    </View>
  );
}

function fileConflictAlertState(input: {
  callout: FileConflictCallout | null;
  onOverwrite: () => void;
  onReload: () => void;
  onRetry: () => void;
  retrying: boolean;
}): FileConflictAlertState | null {
  const callout = input.callout;
  if (!callout) return null;
  if (callout.kind === "changed") {
    return {
      kind: "changed",
      canOverwrite: callout.canOverwrite,
      onReload: input.onReload,
      onOverwrite: input.onOverwrite,
    };
  }
  if (callout.kind === "deleted") return { kind: "deleted" };
  return { kind: "checkFailed", retrying: input.retrying, onRetry: input.onRetry };
}

const noopCursor = (_position: { line: number; column: number }): void => {};
const noopVimMode = (_mode: string | null): void => {};

function EditableFilePane({
  onDownload,
  client,
  cwd,
  path,
  preview,
  liveFileModel,
  filename,
  location,
  navigationRevision,
  onRetryRead,
  retryingRead,
  workspaceRoot,
  serverId,
}: {
  onDownload: () => void;
  client: DaemonClient;
  cwd: string;
  path: string;
  preview: ExplorerFile;
  liveFileModel: LiveFileModel;
  filename: string;
  location: WorkspaceFileLocation;
  navigationRevision: number;
  onRetryRead: () => void;
  retryingRead: boolean;
  workspaceRoot: string;
  serverId: string;
}) {
  const { t } = useTranslation();
  const theme = UnistylesRuntime.getTheme();
  const session = useMemo(
    () => ({
      write(input: { content: string; expectedModifiedAt: string; expectedRevision?: string }) {
        return client.writeFile({ cwd, path, ...input });
      },
    }),
    [client, cwd, path],
  );
  const [model] = useState(
    () =>
      new FileEditorModel({
        file: {
          content: preview.content ?? "",
          hasBom: preview.hasBom,
          version: {
            status: "ready",
            cwd,
            path,
            size: preview.size,
            modifiedAt: preview.modifiedAt,
            revision: preview.revision,
          },
        },
        session,
      }),
  );
  useEffect(() => {
    const source = createFileObservationSource(liveFileModel);
    model.connectFileObservations(source);
    return () => model.disconnectFileObservations();
  }, [liveFileModel, model]);
  useEffect(() => () => model.dispose(), [model]);

  const [view, setView] = useTextFileView(location, navigationRevision);
  const hasPreview = filePreviewRenderKind(location.path) !== null;
  const showPreview = hasPreview && view === "preview";
  const previewLocation = useMemo(() => ({ path: location.path }), [location.path]);
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const [shownPreviewText, setShownPreviewText] = useState(snapshot.content);
  if (showPreview && shownPreviewText !== snapshot.content) setShownPreviewText(snapshot.content);
  const previewText = showPreview ? snapshot.content : shownPreviewText;
  const previewFile = useMemo(() => ({ ...preview, content: previewText }), [preview, previewText]);
  const suspendPendingSave = useCallback(() => model.suspendAutosave(), [model]);
  usePublishPanelInstanceAttributes({ modified: snapshot.modified, suspendPendingSave });

  const visualTheme = useMemo(
    () => ({
      background: theme.colors.surface0,
      foreground: theme.colors.foreground,
      foregroundMuted: theme.colors.foregroundMuted,
      border: theme.colors.border,
      cursor: theme.colors.terminal.cursor,
      selection: theme.colors.terminal.selectionBackground,
      monoFont: theme.fontFamily.mono,
      codeFontSize: theme.fontSize.code,
      syntax: theme.colors.syntax,
    }),
    [
      theme.colors.border,
      theme.colors.foreground,
      theme.colors.foregroundMuted,
      theme.colors.surface0,
      theme.colors.syntax,
      theme.colors.terminal.cursor,
      theme.colors.terminal.selectionBackground,
      theme.fontFamily.mono,
      theme.fontSize.code,
    ],
  );

  const handleReload = useCallback(() => {
    if (!snapshot.modified) {
      void model.reload();
      return;
    }
    void (async () => {
      const confirmed = await confirmDialog({
        title: t("panels.file.editor.reloadTitle"),
        message: t("panels.file.editor.reloadMessage"),
        confirmLabel: t("panels.file.editor.reload"),
        destructive: true,
      });
      if (confirmed) void model.reload();
    })();
  }, [model, snapshot.modified, t]);
  const handleOverwrite = useCallback(() => void model.overwrite(), [model]);
  const conflict = fileConflictAlertState({
    callout: getFileConflictCallout(snapshot),
    onOverwrite: handleOverwrite,
    onReload: handleReload,
    onRetry: onRetryRead,
    retrying: retryingRead,
  });

  let statusLabel: string | null = null;
  if (snapshot.status === "saving") statusLabel = t("panels.file.editor.saving");
  else if (snapshot.status === "dirty") statusLabel = t("panels.file.editor.unsavedChanges");
  else if (snapshot.status === "error") statusLabel = snapshot.error;

  return (
    <View style={styles.container} testID="workspace-file-pane">
      <FilePanelBar
        size={
          snapshot.observedVersion.status === "ready" ? snapshot.observedVersion.size : preview.size
        }
        lineCount={snapshot.content.split("\n").length}
        view={hasPreview ? view : undefined}
        onViewChange={hasPreview ? setView : undefined}
      />
      {statusLabel ? (
        <View style={styles.editorStatusRow}>
          <Text
            style={[
              styles.editorStatusText,
              snapshot.status === "error" ? styles.editorStatusError : null,
            ]}
          >
            {statusLabel}
          </Text>
        </View>
      ) : null}
      {conflict ? <FileConflictAlert state={conflict} /> : null}
      {hasPreview ? (
        <RetainedFileView active={showPreview}>
          <FilePreviewBody
            onDownload={onDownload}
            preview={previewFile}
            isLoading={false}
            isMobile={false}
            location={previewLocation}
            navigationRevision={navigationRevision}
            imagePreviewUri={null}
            workspaceRoot={workspaceRoot}
            client={client}
            serverId={serverId}
          />
        </RetainedFileView>
      ) : null}
      <RetainedFileView active={!showPreview}>
        <FileEditorView
          model={model}
          filename={filename}
          location={location}
          navigationRevision={navigationRevision}
          vimEnabled={false}
          theme={visualTheme}
          onCursorChange={noopCursor}
          onVimModeChange={noopVimMode}
        />
      </RetainedFileView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: theme.colors.surface0,
  },
  editorStatusRow: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  editorStatusText: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
  },
  editorStatusError: {
    color: theme.colors.destructive,
  },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  loadingText: {
    marginTop: theme.spacing[2],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
  emptyText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
  binaryMetaText: {
    marginTop: theme.spacing[2],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  previewScrollContainer: {
    flex: 1,
    minHeight: 0,
  },
  previewContent: {
    flex: 1,
    minHeight: 0,
  },
  previewCodeScrollContent: {
    padding: theme.spacing[4],
  },
  previewMarkdownScrollContent: {
    padding: theme.spacing[4],
  },
}));
