import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronRight,
  Download,
  File as FileIcon,
  Folder,
  FolderPlus,
  RefreshCw,
  Upload,
  X,
} from "lucide-react-native";
import {
  Alert,
  Button,
  formatTimeAgo,
  useFileDownload,
  useFilePicker,
  useIsCompactFormFactor,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { useFileDropTarget } from "./file-drop";
import {
  baseName,
  formatBytes,
  isTransferActive,
  joinDevicePath,
  parentDevicePath,
  pathCrumbs,
  transferFraction,
  visibleTransfers,
} from "./model";
import { storeTransfer, useHostDevices } from "./store";
import type {
  DeviceFileRoot,
  RemoteDeviceFileEntry,
  RemoteDeviceTransfer,
  RemoteDeviceView,
} from "./types";
import { themed } from "./ui";

// Files tab (spec 45.2): browse the folders the owner shared, upload (picker or drop), download,
// and the transfer list with progress, the "waiting for the device" resume state and Cancel.

const ThemedTextInput = withUnistyles(TextInput);
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const fgTint = (theme: Theme) => ({ color: theme.colors.foreground });
const placeholderTint = (theme: Theme) => ({ placeholderTextColor: theme.colors.foregroundMuted });
const FolderGlyph = themed(Folder);
const FileGlyph = themed(FileIcon);
const ChevronGlyph = themed(ChevronRight);
const DownloadGlyph = themed(Download);
const PushGlyph = themed(ArrowUpFromLine);
const PullGlyph = themed(ArrowDownToLine);
const CancelGlyph = themed(X);

/** Bigger files go through an agent's `device_file_push`, which streams from disk. */
const UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

function daemonDir(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : "/";
}

interface Listing {
  path: string;
  entries: RemoteDeviceFileEntry[];
  truncated: boolean;
}

function sortEntries(entries: RemoteDeviceFileEntry[]): RemoteDeviceFileEntry[] {
  return [...entries].sort((a, b) => {
    const dirA = a.type === "dir" ? 0 : 1;
    const dirB = b.type === "dir" ? 0 : 1;
    return dirA - dirB || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

const EntryRow = memo(function EntryRow({
  entry,
  compact,
  onOpen,
  onDownload,
}: {
  entry: RemoteDeviceFileEntry;
  compact: boolean;
  onOpen: (entry: RemoteDeviceFileEntry) => void;
  onDownload: (entry: RemoteDeviceFileEntry) => void;
}) {
  const { t } = useTranslation();
  const isDir = entry.type === "dir";
  const open = useCallback(() => onOpen(entry), [entry, onOpen]);
  const download = useCallback(() => onDownload(entry), [entry, onDownload]);
  return (
    <Pressable
      style={styles.row}
      // Files are not pressable as a row; their Download button is (a disabled row would disable it).
      onPress={isDir ? open : undefined}
      testID={`remote-file-${entry.name}`}
    >
      <View style={styles.nameCell}>
        {isDir ? (
          <FolderGlyph size={16} uniProps={mutedTint} />
        ) : (
          <FileGlyph size={16} uniProps={mutedTint} />
        )}
        <Text style={styles.name} numberOfLines={1}>
          {entry.name}
        </Text>
      </View>
      <Text style={styles.sizeCell} numberOfLines={1}>
        {isDir ? "" : formatBytes(entry.size)}
      </Text>
      {compact ? null : (
        <Text style={styles.dateCell} numberOfLines={1}>
          {entry.mtimeMs > 0 ? formatTimeAgo(new Date(entry.mtimeMs)) : ""}
        </Text>
      )}
      <View style={styles.actionCell}>
        {isDir ? null : (
          <Pressable
            onPress={download}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel={t("remoteDevices.files.download")}
            testID={`remote-file-download-${entry.name}`}
          >
            <DownloadGlyph size={16} uniProps={fgTint} />
          </Pressable>
        )}
      </View>
    </Pressable>
  );
});

function TransferRow({
  transfer,
  onCancel,
}: {
  transfer: RemoteDeviceTransfer;
  onCancel: (transfer: RemoteDeviceTransfer) => void;
}) {
  const { t } = useTranslation();
  const cancel = useCallback(() => onCancel(transfer), [onCancel, transfer]);
  const active = isTransferActive(transfer);
  const fraction = transferFraction(transfer);
  const Glyph = transfer.direction === "push" ? PushGlyph : PullGlyph;
  let stateText: string;
  switch (transfer.state) {
    case "running":
      // The size is known once the device answers the first request.
      if (transfer.size <= 0) {
        stateText = t("remoteDevices.files.state.starting");
        break;
      }
      stateText = t("remoteDevices.files.state.running", {
        done: formatBytes(transfer.bytesDone),
        total: formatBytes(transfer.size),
      });
      break;
    case "waiting":
      stateText = t("remoteDevices.files.state.waiting");
      break;
    case "done":
      stateText = t("remoteDevices.files.state.done");
      break;
    case "failed":
      stateText = t("remoteDevices.files.state.failed", { error: transfer.error ?? "" });
      break;
    default:
      stateText = t("remoteDevices.files.state.cancelled");
  }
  return (
    <View style={styles.transfer} testID={`remote-transfer-${transfer.transferId}`}>
      <View style={styles.transferTop}>
        <Glyph size={14} uniProps={mutedTint} />
        <Text style={styles.transferName} numberOfLines={1}>
          {baseName(transfer.remotePath)}
        </Text>
        <Text
          style={transfer.state === "failed" ? styles.transferFailed : styles.transferState}
          numberOfLines={1}
          testID={`remote-transfer-state-${transfer.transferId}`}
        >
          {stateText}
        </Text>
        {active ? (
          <Pressable
            onPress={cancel}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel={t("remoteDevices.files.cancel")}
            testID={`remote-transfer-cancel-${transfer.transferId}`}
          >
            <CancelGlyph size={14} uniProps={fgTint} />
          </Pressable>
        ) : null}
      </View>
      {active || transfer.state === "done" ? (
        <View style={styles.track}>
          <View
            style={[
              styles.bar,
              transfer.state === "waiting" ? styles.barWaiting : null,
              { width: `${Math.round(fraction * 100)}%` },
            ]}
          />
        </View>
      ) : null}
      {transfer.resumes > 0 ? (
        <Text style={styles.resumes}>
          {t("remoteDevices.files.resumes", { count: transfer.resumes })}
        </Text>
      ) : null}
    </View>
  );
}

/** Hands a finished pull to the app's download flow once (desktop save, phone share sheet). */
function SaveToThisDevice({
  serverId,
  transfer,
  onDone,
}: {
  serverId: string;
  transfer: RemoteDeviceTransfer;
  onDone: (transferId: string) => void;
}) {
  const start = useFileDownload({ serverId, workspaceRoot: daemonDir(transfer.localPath) });
  useEffect(() => {
    start({ fileName: baseName(transfer.localPath), path: transfer.localPath });
    onDone(transfer.transferId);
  }, [onDone, start, transfer]);
  return null;
}

function RootChip({
  root,
  active,
  onPick,
}: {
  root: DeviceFileRoot;
  active: boolean;
  onPick: (root: DeviceFileRoot) => void;
}) {
  const press = useCallback(() => onPick(root), [onPick, root]);
  return (
    <Pressable
      style={active ? styles.rootActive : styles.root}
      onPress={press}
      testID={`remote-files-root-${root.id}`}
    >
      <Text style={active ? styles.rootTextActive : styles.rootText} numberOfLines={1}>
        {root.label || root.path}
      </Text>
    </Pressable>
  );
}

function Crumb({
  crumb,
  last,
  onPick,
}: {
  crumb: { label: string; path: string };
  last: boolean;
  onPick: (path: string) => void;
}) {
  const press = useCallback(() => onPick(crumb.path), [crumb.path, onPick]);
  return (
    <View style={styles.crumb}>
      <Pressable onPress={press} disabled={last}>
        <Text style={last ? styles.crumbLast : styles.crumbText} numberOfLines={1}>
          {crumb.label}
        </Text>
      </Pressable>
      {last ? null : <ChevronGlyph size={12} uniProps={mutedTint} />}
    </View>
  );
}

interface PickedFile {
  fileName: string;
  mimeType: string;
  readBytes(): Promise<Uint8Array>;
}

/** The folder listing at `path`, reloaded when the path or the device's connection changes. */
function useListing(
  api: RemoteDevicesApi | null,
  key: string,
  path: string | null,
  online: boolean,
) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(
    async (target: string) => {
      if (!api) return;
      setLoading(true);
      setError(null);
      try {
        const result = await api.call("remote_devices.files.list.request", { key, path: target });
        setListing({
          path: target,
          entries: sortEntries(result.entries),
          truncated: result.truncated,
        });
      } catch (cause) {
        setError(errorMessage(cause));
      } finally {
        setLoading(false);
      }
    },
    [api, key],
  );
  useEffect(() => {
    if (path && online) void load(path);
  }, [load, online, path]);
  const reload = useCallback(() => {
    if (path) void load(path);
  }, [load, path]);
  return { listing: listing && listing.path === path ? listing : null, error, loading, reload };
}

/**
 * Pulls started from this tab that should land on this device (desktop save dialog, phone share
 * sheet) once the daemon has the file.
 */
function useSaveQueue(transfers: RemoteDeviceTransfer[]) {
  const [pending, setPending] = useState<string[]>([]);
  const add = useCallback((transferId: string) => setPending((list) => [...list, transferId]), []);
  const finish = useCallback(
    (transferId: string) => setPending((list) => list.filter((id) => id !== transferId)),
    [],
  );
  const ready = useMemo(
    () => transfers.filter((t) => t.state === "done" && pending.includes(t.transferId)),
    [pending, transfers],
  );
  useEffect(() => {
    for (const transfer of transfers)
      if (
        pending.includes(transfer.transferId) &&
        (transfer.state === "failed" || transfer.state === "cancelled")
      )
        finish(transfer.transferId);
  }, [finish, pending, transfers]);
  return { add, finish, ready };
}

function useUpload(
  api: RemoteDevicesApi | null,
  serverId: string,
  key: string,
  path: string | null,
) {
  const { t } = useTranslation();
  const toast = useToast();
  return useCallback(
    async (files: readonly PickedFile[]) => {
      if (!api || !path) return;
      for (const file of files) {
        try {
          const bytes = await file.readBytes();
          if (bytes.byteLength > UPLOAD_MAX_BYTES) {
            toast.error(t("remoteDevices.files.tooLarge", { name: file.fileName }));
            continue;
          }
          const staged = await api.client.uploadFile({
            fileName: file.fileName,
            mimeType: file.mimeType,
            bytes,
          });
          if (staged.error || !staged.file) throw new Error(staged.error ?? file.fileName);
          const { transfer } = await api.call("remote_devices.files.upload.request", {
            key,
            localPath: staged.file.path,
            remotePath: joinDevicePath(path, file.fileName),
          });
          if (transfer) storeTransfer(serverId, transfer);
        } catch (cause) {
          toast.error(t("remoteDevices.files.uploadFailed", { error: errorMessage(cause) }));
        }
      }
    },
    [api, key, path, serverId, t, toast],
  );
}

function TransfersPanel({
  transfers,
  compact,
  onCancel,
}: {
  transfers: RemoteDeviceTransfer[];
  compact: boolean;
  onCancel: (transfer: RemoteDeviceTransfer) => void;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={[styles.transfers, compact ? styles.transfersCompact : null]}
      testID="remote-transfers"
    >
      <Text style={styles.sectionTitle}>{t("remoteDevices.files.transfers")}</Text>
      {transfers.length === 0 ? (
        <Text style={styles.muted}>{t("remoteDevices.files.noTransfers")}</Text>
      ) : (
        <ScrollView contentContainerStyle={styles.transferList}>
          {transfers.map((transfer) => (
            <TransferRow key={transfer.transferId} transfer={transfer} onCancel={onCancel} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function NewFolderRow({ onCreate }: { onCreate: (name: string | null) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const create = useCallback(() => onCreate(name.trim() || null), [name, onCreate]);
  return (
    <View style={styles.newFolder}>
      <ThemedTextInput
        autoFocus
        value={name}
        onChangeText={setName}
        onSubmitEditing={create}
        placeholder={t("remoteDevices.files.newFolderPrompt")}
        uniProps={placeholderTint}
        style={styles.input}
        testID="remote-files-new-folder-name"
      />
      <Button size="sm" variant="default" onPress={create} testID="remote-files-new-folder-create">
        {t("remoteDevices.files.create")}
      </Button>
    </View>
  );
}

function FilesToolbar({
  path,
  root,
  compact,
  onPath,
  onRefresh,
  onNewFolder,
  onUpload,
}: {
  path: string;
  root: DeviceFileRoot;
  compact: boolean;
  onPath: (path: string) => void;
  onRefresh: () => void;
  onNewFolder: () => void;
  onUpload: () => void;
}) {
  const { t } = useTranslation();
  const crumbs = pathCrumbs(path, root);
  const parent = parentDevicePath(path, root.path);
  const goUp = useCallback(() => {
    if (parent) onPath(parent);
  }, [onPath, parent]);
  return (
    <View style={styles.toolbar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.crumbs}
      >
        {crumbs.map((crumb, index) => (
          <Crumb
            key={crumb.path}
            crumb={crumb}
            last={index === crumbs.length - 1}
            onPick={onPath}
          />
        ))}
      </ScrollView>
      <View style={styles.toolbarActions}>
        {parent ? (
          <Button size="sm" variant="ghost" onPress={goUp} testID="remote-files-up">
            {t("remoteDevices.files.up")}
          </Button>
        ) : null}
        {compact ? null : (
          <Button
            size="sm"
            variant="ghost"
            leftIcon={RefreshCw}
            onPress={onRefresh}
            testID="remote-files-refresh"
          >
            {t("remoteDevices.files.refresh")}
          </Button>
        )}
        {compact ? null : (
          <Button
            size="sm"
            variant="outline"
            leftIcon={FolderPlus}
            onPress={onNewFolder}
            testID="remote-files-new-folder"
          >
            {t("remoteDevices.files.newFolder")}
          </Button>
        )}
        <Button
          size="sm"
          variant="default"
          leftIcon={Upload}
          onPress={onUpload}
          testID="remote-files-upload"
        >
          {t("remoteDevices.files.upload")}
        </Button>
      </View>
    </View>
  );
}

function FileList({
  listing,
  loading,
  compact,
  onOpen,
  onDownload,
}: {
  listing: Listing | null;
  loading: boolean;
  compact: boolean;
  onOpen: (entry: RemoteDeviceFileEntry) => void;
  onDownload: (entry: RemoteDeviceFileEntry) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <View style={styles.headerRow}>
        <Text style={[styles.column, styles.nameCell]}>
          {t("remoteDevices.files.columns.name")}
        </Text>
        <Text style={[styles.column, styles.sizeCell]}>
          {t("remoteDevices.files.columns.size")}
        </Text>
        {compact ? null : (
          <Text style={[styles.column, styles.dateCell]}>
            {t("remoteDevices.files.columns.modified")}
          </Text>
        )}
        <View style={styles.actionCell} />
      </View>
      <ScrollView style={styles.list} testID="remote-files-list">
        {listing?.entries.map((entry) => (
          <EntryRow
            key={entry.name}
            entry={entry}
            compact={compact}
            onOpen={onOpen}
            onDownload={onDownload}
          />
        ))}
        {listing && listing.entries.length === 0 && !loading ? (
          <Text style={styles.emptyText}>{t("remoteDevices.files.empty")}</Text>
        ) : null}
        {listing?.truncated ? (
          <Text style={styles.emptyText}>{t("remoteDevices.files.truncated")}</Text>
        ) : null}
      </ScrollView>
    </>
  );
}

export function FilesTab({
  api,
  serverId,
  device,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
}) {
  const { t } = useTranslation();
  if (!device.policy.allowFiles)
    return <Text style={styles.muted}>{t("remoteDevices.files.disabled")}</Text>;
  if (device.fileRoots.length === 0)
    return <Text style={styles.muted}>{t("remoteDevices.files.noRoots")}</Text>;
  return <FileBrowser api={api} serverId={serverId} device={device} />;
}

function FileBrowser({
  api,
  serverId,
  device,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  device: RemoteDeviceView;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const compact = useIsCompactFormFactor();
  const { pickFiles } = useFilePicker();
  const roots = device.fileRoots;
  const [rootId, setRootId] = useState(roots[0]?.id ?? "");
  const root = roots.find((entry) => entry.id === rootId) ?? roots[0];
  const [path, setPath] = useState(root.path);
  const [newFolder, setNewFolder] = useState(false);
  const dropRef = useRef<View>(null);
  const { listing, error, loading, reload } = useListing(api, device.key, path, device.online);
  const transfersMap = useHostDevices(serverId, (state) => state.transfers);
  const transfers = useMemo(
    () => visibleTransfers(Object.values(transfersMap), device.key),
    [device.key, transfersMap],
  );
  const saves = useSaveQueue(transfers);
  const upload = useUpload(api, serverId, device.key, path);

  // A finished upload into the folder on screen shows up without a manual refresh.
  const doneUploads = transfers.filter(
    (transfer) => transfer.direction === "push" && transfer.state === "done",
  ).length;
  useEffect(() => {
    if (doneUploads > 0) reload();
  }, [doneUploads, reload]);

  const openEntry = useCallback(
    (entry: RemoteDeviceFileEntry) => setPath(joinDevicePath(path, entry.name)),
    [path],
  );
  const pickRoot = useCallback((next: DeviceFileRoot) => {
    setRootId(next.id);
    setPath(next.path);
  }, []);
  const download = useCallback(
    (entry: RemoteDeviceFileEntry) => {
      if (!api) return;
      void api
        .call("remote_devices.files.download.request", {
          key: device.key,
          remotePath: joinDevicePath(path, entry.name),
        })
        .then(({ transfer }) => {
          if (!transfer) return undefined;
          storeTransfer(serverId, transfer);
          saves.add(transfer.transferId);
          return undefined;
        })
        .catch((cause: unknown) => toast.error(errorMessage(cause)));
    },
    [api, device.key, path, saves, serverId, toast],
  );
  const pickAndUpload = useCallback(() => {
    void pickFiles().then((files) => (files ? upload(files) : undefined));
  }, [pickFiles, upload]);
  const dropping = useFileDropTarget(dropRef, true, (files) => void upload(files));
  const cancelTransfer = useCallback(
    (transfer: RemoteDeviceTransfer) => {
      void api
        ?.call("remote_devices.transfers.cancel.request", { transferId: transfer.transferId })
        .catch((cause: unknown) => toast.error(errorMessage(cause)));
    },
    [api, toast],
  );
  const startFolder = useCallback(() => setNewFolder(true), []);
  const createFolder = useCallback(
    (name: string | null) => {
      setNewFolder(false);
      if (!api || !name) return;
      void api
        .call("remote_devices.files.mkdir.request", {
          key: device.key,
          path: joinDevicePath(path, name),
        })
        .then(reload)
        .catch((cause: unknown) => toast.error(errorMessage(cause)));
    },
    [api, device.key, path, reload, toast],
  );
  const crumbs = pathCrumbs(path, root);
  const folderLabel = crumbs[crumbs.length - 1]?.label ?? path;

  return (
    <View
      style={[styles.layout, compact ? styles.layoutCompact : null]}
      testID="remote-device-files-tab"
    >
      <View
        ref={dropRef}
        style={[styles.browser, dropping ? styles.browserDrop : null]}
        testID="remote-files-drop"
      >
        {roots.length > 1 ? (
          <View style={styles.roots}>
            {roots.map((entry) => (
              <RootChip
                key={entry.id}
                root={entry}
                active={entry.id === root.id}
                onPick={pickRoot}
              />
            ))}
          </View>
        ) : null}
        <FilesToolbar
          path={path}
          root={root}
          compact={compact}
          onPath={setPath}
          onRefresh={reload}
          onNewFolder={startFolder}
          onUpload={pickAndUpload}
        />
        {newFolder ? <NewFolderRow onCreate={createFolder} /> : null}
        {error ? <Alert variant="error" title={error} /> : null}
        {dropping ? (
          <Text style={styles.dropHint}>
            {t("remoteDevices.files.dropHere", { folder: folderLabel })}
          </Text>
        ) : null}
        <FileList
          listing={listing}
          loading={loading}
          compact={compact}
          onOpen={openEntry}
          onDownload={download}
        />
      </View>
      <TransfersPanel transfers={transfers} compact={compact} onCancel={cancelTransfer} />
      {saves.ready.map((transfer) => (
        <SaveToThisDevice
          key={transfer.transferId}
          serverId={serverId}
          transfer={transfer}
          onDone={saves.finish}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  layout: { flex: 1, minHeight: 0, flexDirection: "row", gap: theme.spacing[4] },
  layoutCompact: { flexDirection: "column" },
  browser: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    gap: theme.spacing[2],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "transparent",
  },
  browserDrop: { borderColor: theme.colors.accent, borderStyle: "dashed" },
  roots: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  root: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 4,
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  rootActive: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 4,
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
    borderColor: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
  },
  rootText: { fontSize: 13, color: theme.colors.foreground },
  rootTextActive: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  toolbar: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  toolbarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    marginLeft: "auto",
  },
  crumbs: { flexDirection: "row", alignItems: "center", gap: 4 },
  crumb: { flexDirection: "row", alignItems: "center", gap: 4 },
  crumbText: { fontSize: 14, color: theme.colors.foregroundMuted },
  crumbLast: { fontSize: 14, fontWeight: theme.fontWeight.medium, color: theme.colors.foreground },
  newFolder: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  input: {
    flex: 1,
    height: 32,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    fontSize: 14,
    color: theme.colors.foreground,
  },
  dropHint: { fontSize: 14, color: theme.colors.accent },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[2],
    height: 32,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  column: { fontSize: 14, color: theme.colors.foregroundMuted },
  list: { flex: 1, minHeight: 120 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  nameCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  name: { flex: 1, minWidth: 0, fontSize: 14, color: theme.colors.foreground },
  sizeCell: {
    width: 80,
    textAlign: "right",
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  dateCell: { width: 110, fontSize: 13, color: theme.colors.foregroundMuted },
  actionCell: { width: 32, alignItems: "flex-end" },
  iconButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  emptyText: { padding: theme.spacing[4], fontSize: 14, color: theme.colors.foregroundMuted },
  transfers: {
    width: 320,
    minHeight: 0,
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  transfersCompact: { width: "100%", maxHeight: 260 },
  sectionTitle: {
    fontSize: 14,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  transferList: { gap: theme.spacing[3] },
  transfer: { gap: 6 },
  transferTop: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  transferName: { flex: 1, minWidth: 0, fontSize: 14, color: theme.colors.foreground },
  transferState: {
    fontSize: 12,
    color: theme.colors.foregroundMuted,
    maxWidth: 170,
    fontVariant: ["tabular-nums"],
  },
  transferFailed: { fontSize: 12, color: theme.colors.statusDanger, maxWidth: 170 },
  track: { height: 4, borderRadius: 2, backgroundColor: theme.colors.surface3, overflow: "hidden" },
  bar: { height: 4, borderRadius: 2, backgroundColor: theme.colors.accent },
  barWaiting: { backgroundColor: theme.colors.statusWarning },
  resumes: { fontSize: 12, color: theme.colors.foregroundMuted },
  muted: { fontSize: 14, color: theme.colors.foregroundMuted },
}));
