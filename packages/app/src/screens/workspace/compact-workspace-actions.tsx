import { useCallback, useMemo, type ReactNode } from "react";
import { Portal } from "@gorhom/portal";
import { Archive, Copy, Ellipsis, Globe, Import, RotateCcw, Settings } from "lucide-react-native";
import { View } from "react-native";
import { router, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { TerminalProfileIcon } from "@/components/terminal-profile-icon";
import { useArchivedAgentsMenu } from "@/archived-agents";
import { useActiveWorkspaceArchive } from "@/hooks/use-active-workspace-archive";
import { usePluginWorkspaceMenu } from "@/plugins/buttons/view";
import { GUMLOOP_COMPACT_ACTIONS_HOST } from "@/components/gumloop-shell/sidebar-state";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useWorkspaceScriptsMenuPages, type UseWorkspaceScriptsMenuPagesInput } from "./scripts";
import {
  getTerminalProfileIcon,
  resolveTerminalProfiles,
} from "@jagentdesk/protocol/terminal-profiles";
import type { TerminalProfile } from "@jagentdesk/protocol/messages";
import type { Theme } from "@/styles/theme";

const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedArchive = withUnistyles(Archive);
const ThemedCopy = withUnistyles(Copy);
const ThemedGlobe = withUnistyles(Globe);
const ThemedImport = withUnistyles(Import);
const ThemedSettings = withUnistyles(Settings);
const ThemedRotateCcw = withUnistyles(RotateCcw);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const IMPORT_ICON = <ThemedImport size={18} uniProps={muted} />;
const COPY_ICON = <ThemedCopy size={18} uniProps={muted} />;
const SETTINGS_ICON = <ThemedSettings size={18} uniProps={muted} />;
const NEW_BROWSER_ICON = <ThemedGlobe size={18} uniProps={muted} />;
const ARCHIVE_ICON = <ThemedArchive size={18} uniProps={muted} />;
const REOPEN_CLOSED_ICON = <ThemedRotateCcw size={18} uniProps={muted} />;
/** Only the focused workspace portals, so retained workspaces never stack menus in the header. */
export function CompactHeaderActionsPortal({
  enabled,
  focused,
  children,
}: {
  enabled: boolean;
  focused: boolean;
  children: ReactNode;
}) {
  if (!enabled || !focused) return null;
  return <Portal hostName={GUMLOOP_COMPACT_ACTIONS_HOST}>{children}</Portal>;
}

function HeaderMenuProfileItem({
  profile,
  disabled,
  onCreateTerminalWithProfile,
}: {
  profile: TerminalProfile;
  disabled: boolean;
  onCreateTerminalWithProfile: (profile: TerminalProfile) => void;
}) {
  const handleSelect = useCallback(() => {
    onCreateTerminalWithProfile(profile);
  }, [onCreateTerminalWithProfile, profile]);
  const leading = useMemo(
    () => (
      <View style={styles.headerMenuProfileIconWrapper}>
        <TerminalProfileIcon iconKey={getTerminalProfileIcon(profile)} size={16} />
      </View>
    ),
    [profile],
  );
  return (
    <DropdownMenuItem leading={leading} disabled={disabled} onSelect={handleSelect}>
      {profile.name}
    </DropdownMenuItem>
  );
}

export function CompactWorkspaceActions({
  onImport,
  importDisabled,
  onCopyPath,
  copyPathDisabled,
  currentBranchName,
  onCopyBranchName,
  canReopenClosedTab,
  onReopenClosedTab,
  showCreateBrowserTab,
  onCreateBrowser,
  showWorkspaceSetup,
  onOpenSetupTab,
  createTerminalDisabled,
  onCreateTerminal,
  onCreateTerminalWithProfile,
  ...scriptsInput
}: UseWorkspaceScriptsMenuPagesInput & {
  onImport: () => void;
  importDisabled: boolean;
  onCopyPath: () => void;
  copyPathDisabled: boolean;
  currentBranchName: string | null;
  onCopyBranchName: () => void;
  canReopenClosedTab: boolean;
  onReopenClosedTab: () => void;
  showCreateBrowserTab: boolean;
  onCreateBrowser: () => void;
  showWorkspaceSetup: boolean;
  onOpenSetupTab: () => void;
  createTerminalDisabled: boolean;
  onCreateTerminal: () => void;
  onCreateTerminalWithProfile: (profile: TerminalProfile) => void;
}) {
  const { t } = useTranslation();
  const scripts = useWorkspaceScriptsMenuPages(scriptsInput);
  const plugins = usePluginWorkspaceMenu(scriptsInput.serverId, scriptsInput.workspaceId);
  const { config } = useDaemonConfig(scriptsInput.serverId);
  const profiles = useMemo(
    () => resolveTerminalProfiles(config?.terminalProfiles),
    [config?.terminalProfiles],
  );
  const handleEditProfiles = useCallback(() => {
    router.push(buildSettingsHostSectionRoute(scriptsInput.serverId, "terminals") as Href);
  }, [scriptsInput.serverId]);
  const { canArchive, archive } = useActiveWorkspaceArchive();
  const handleArchiveWorkspace = useCallback(() => {
    archive();
  }, [archive]);
  const archivedAgents = useArchivedAgentsMenu(
    useMemo(
      () => ({ serverId: scriptsInput.serverId, workspaceId: scriptsInput.workspaceId }),
      [scriptsInput.serverId, scriptsInput.workspaceId],
    ),
  );
  const pages = useMemo(
    () => [...scripts.pages, ...plugins.pages, ...archivedAgents.pages],
    [scripts.pages, plugins.pages, archivedAgents.pages],
  );
  const label = scripts.needsAttention
    ? t("workspace.header.actions.workspaceActionsUnhealthy")
    : t("workspace.header.actions.workspaceActions");
  return (
    <DropdownMenu compactMode="sheet">
      <DropdownMenuTrigger
        style={styles.trigger}
        accessibilityRole="button"
        accessibilityLabel={label}
        testID="workspace-header-menu-trigger"
      >
        <ThemedEllipsis size={20} uniProps={muted} />
        {scripts.needsAttention ? (
          <View style={styles.dot} testID="workspace-scripts-unhealthy" />
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        pages={pages}
        sheetTitle={t("workspace.header.actions.workspaceActions")}
        testID="workspace-header-menu"
      >
        {scripts.trigger}
        {plugins.rows}
        {plugins.rows.length > 0 ? <DropdownMenuSeparator /> : null}
        {showCreateBrowserTab ? (
          <DropdownMenuItem
            testID="workspace-header-new-browser"
            leading={NEW_BROWSER_ICON}
            onSelect={onCreateBrowser}
          >
            {t("workspace.header.actions.newBrowser")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onCopyPath} disabled={copyPathDisabled} leading={COPY_ICON}>
          {t("workspace.header.actions.copyPath")}
        </DropdownMenuItem>
        {currentBranchName ? (
          <DropdownMenuItem onSelect={onCopyBranchName} leading={COPY_ICON}>
            {t("workspace.header.actions.copyBranchName")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onImport} disabled={importDisabled} leading={IMPORT_ICON}>
          {t("workspace.header.actions.importSession")}
        </DropdownMenuItem>
        <DropdownMenuItem
          testID="workspace-header-reopen-closed-tab"
          leading={REOPEN_CLOSED_ICON}
          disabled={!canReopenClosedTab}
          onSelect={onReopenClosedTab}
        >
          {t("workspace.tabs.actions.reopenClosedTab")}
        </DropdownMenuItem>
        {archivedAgents.trigger}
        {showWorkspaceSetup ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onOpenSetupTab} leading={SETTINGS_ICON}>
              {t("workspace.header.actions.showSetup")}
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          testID="workspace-header-archive-workspace"
          leading={ARCHIVE_ICON}
          disabled={!canArchive}
          onSelect={handleArchiveWorkspace}
        >
          {t("sidebar.workspace.actions.archiveWorkspace")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("workspace.tabs.actions.terminalProfilesMenu")}</DropdownMenuLabel>
        <DropdownMenuItem
          testID="workspace-header-new-terminal"
          disabled={createTerminalDisabled}
          onSelect={onCreateTerminal}
        >
          {t("workspace.header.actions.newTerminal")}
        </DropdownMenuItem>
        {profiles.map((profile) => (
          <HeaderMenuProfileItem
            key={profile.id}
            profile={profile}
            disabled={createTerminalDisabled}
            onCreateTerminalWithProfile={onCreateTerminalWithProfile}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          testID="workspace-header-edit-terminal-profiles"
          onSelect={handleEditProfiles}
        >
          {t("workspace.tabs.actions.editTerminalProfiles")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
const styles = StyleSheet.create((theme: Theme) => ({
  trigger: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  dot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.destructive,
  },
  headerMenuProfileIconWrapper: {
    width: 16,
    height: 16,
  },
}));
