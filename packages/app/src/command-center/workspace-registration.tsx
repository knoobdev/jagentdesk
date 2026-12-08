import { usesDesktopBindings } from "@/keyboard";

import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, FileSearch, Globe, Rows2, SquarePen, SquareTerminal } from "lucide-react-native";
import { getIsElectron } from "@/constants/platform";
import { supportsDesktopPaneSplits, useIsCompactFormFactor } from "@/constants/layout";
import { GIT_ACTION_ICONS } from "@/git/action-icons";
import { useGitActionRunner, useGitActions } from "@/git/use-actions";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import {
  resolveShortcutKeysForAction,
  type ShortcutOverrides,
} from "@/keyboard/keyboard-shortcuts";
import { keyboardActionDispatcher } from "@/keyboard/keyboard-action-dispatcher";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { clearCommandCenterFocusRestoreElement } from "@/utils/command-center-focus-restore";
import { getShortcutOs } from "@/utils/shortcut-platform";
import { getCommandCenterIcon } from "./icon";
import type { CommandCenterIcon } from "./contributions";
import { useCommandCenterActions } from "./provider";
import {
  buildWorkspaceCommandCenterContributions,
  buildWorkspaceFileSearchContribution,
  type WorkspaceCommandCenterShortcuts,
} from "./workspace-contributions";

const WORKSPACE_COMMAND_CENTER_ICONS = {
  newAgent: getCommandCenterIcon(SquarePen),
  searchFiles: getCommandCenterIcon(FileSearch),
  newTerminal: getCommandCenterIcon(SquareTerminal),
  newBrowser: getCommandCenterIcon(Globe),
  splitRight: getCommandCenterIcon(Columns2),
  splitDown: getCommandCenterIcon(Rows2),
};

function staticIcon(element: ReactElement | undefined): CommandCenterIcon | undefined {
  if (!element) return undefined;
  function StaticIcon() {
    return element;
  }
  return StaticIcon;
}

function resolveWorkspaceShortcuts(overrides: ShortcutOverrides): WorkspaceCommandCenterShortcuts {
  const platform = { isMac: getShortcutOs() === "mac", usesDesktopBindings };
  return {
    newAgent: resolveShortcutKeysForAction("workspace-tab-new", overrides, platform) ?? undefined,
    searchFiles: resolveShortcutKeysForAction("search-files", overrides, platform) ?? undefined,
    newTerminal:
      resolveShortcutKeysForAction("workspace-terminal-new", overrides, platform) ?? undefined,
    splitRight:
      resolveShortcutKeysForAction("workspace-pane-split-right", overrides, platform) ?? undefined,
    splitDown:
      resolveShortcutKeysForAction("workspace-pane-split-down", overrides, platform) ?? undefined,
    archiveWorkspace:
      resolveShortcutKeysForAction("archive-workspace", overrides, platform) ?? undefined,
  };
}

/**
 * The `Search files` action opens the files sub-list (Paseo #12115). It is registered while a
 * workspace route is active, even before its directory loads. Its shortcut is the Search files
 * binding (Paseo #3059).
 */
function useWorkspaceFileSearchAction(
  serverId: string | null,
  workspaceId: string | null,
  shortcutKeys: WorkspaceCommandCenterShortcuts["searchFiles"],
) {
  const { t } = useTranslation();
  const actions = useMemo(
    () => [
      buildWorkspaceFileSearchContribution({
        sectionTitle: t("workspace.header.actions.workspaceActions"),
        title: t("shell.commandCenter.searchFiles"),
        placeholder: t("shell.commandCenter.filePlaceholder"),
        icon: WORKSPACE_COMMAND_CENTER_ICONS.searchFiles,
        shortcutKeys,
      }),
    ],
    [shortcutKeys, t],
  );
  useCommandCenterActions({
    sourceId: "workspace-files",
    enabled: Boolean(serverId && workspaceId),
    actions,
  });
}

export function useWorkspaceCommandCenterActions(): void {
  const { t } = useTranslation();
  const selection = useActiveWorkspaceSelection();
  const serverId = selection?.serverId ?? null;
  const workspaceId = selection?.workspaceId ?? null;
  const cwd = useWorkspaceDirectory(serverId, workspaceId);
  const isCompact = useIsCompactFormFactor();
  const { overrides } = useKeyboardShortcutOverrides();
  const { gitActions, isGit, archiveWorkspace } = useGitActions({
    serverId: serverId ?? "",
    workspaceId,
    cwd: cwd ?? "",
    icons: GIT_ACTION_ICONS,
  });
  const runGitAction = useGitActionRunner();
  const shortcuts = useMemo(() => resolveWorkspaceShortcuts(overrides), [overrides]);
  useWorkspaceFileSearchAction(serverId, workspaceId, shortcuts.searchFiles);

  const actions = useMemo(
    () =>
      buildWorkspaceCommandCenterContributions({
        gitActions,
        labels: {
          section: t("workspace.header.actions.workspaceActions"),
          newAgent: t("workspace.tabs.actions.newAgent"),
          newTerminal: t("workspace.tabs.actions.newTerminal"),
          newBrowser: t("workspace.tabs.actions.newBrowser"),
          splitRight: t("workspace.tabs.actions.splitRight"),
          splitDown: t("workspace.tabs.actions.splitDown"),
          archiveWorkspace: t("workspace.git.actions.archive.label"),
        },
        icons: {
          ...WORKSPACE_COMMAND_CENTER_ICONS,
          archiveWorkspace: staticIcon(GIT_ACTION_ICONS.archive),
          git: (action) => staticIcon(action.icon),
        },
        shortcuts,
        capabilities: {
          isGit,
          canSplitPanes: supportsDesktopPaneSplits() && !isCompact,
          canOpenBrowserTabs: getIsElectron(),
        },
        dispatch: (action) => {
          clearCommandCenterFocusRestoreElement();
          keyboardActionDispatcher.dispatch(action);
        },
        runGitAction,
        archiveWorkspace,
      }),
    [gitActions, isCompact, shortcuts, runGitAction, t, archiveWorkspace, isGit],
  );

  useCommandCenterActions({
    sourceId: "workspace",
    enabled: Boolean(serverId && cwd),
    actions,
  });
}

export function CommandCenterWorkspaceActions() {
  useWorkspaceCommandCenterActions();
  return null;
}
