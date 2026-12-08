import { useToast } from "@/contexts/toast-context";
import { getDesktopHost } from "@/desktop/host";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { getCommandCenterIcon } from "./icon";
import { usesDesktopBindings } from "@/keyboard";

import { useMemo } from "react";
import { router, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  CalendarClock,
  Copy,
  FolderPlus,
  History,
  Home,
  Import,
  Keyboard,
  Palette,
  Plus,
  Settings,
} from "lucide-react-native";
import { withUnistyles } from "react-native-unistyles";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useImportSession } from "@/hooks/use-import-session";
import { keyboardActionDispatcher } from "@/keyboard/keyboard-action-dispatcher";
import { resolveShortcutKeysForAction } from "@/keyboard/keyboard-shortcuts";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { openWorkspaceSwitcherSticky } from "@/workspace-switcher";
import { clearCommandCenterFocusRestoreElement } from "@/utils/command-center-focus-restore";
import {
  buildOpenProjectRoute,
  buildSchedulesRoute,
  buildSessionsRoute,
  buildSettingsRoute,
} from "@/utils/host-routes";
import { getShortcutOs } from "@/utils/shortcut-platform";
import type { CommandCenterContribution, CommandCenterIconProps } from "./contributions";
import { useCommandCenterActions } from "./provider";
import { useThemeOptions } from "@/appearance/theme-options";
import { buildThemeSublistContribution } from "./root-contributions";
import { getThemeCommandCenterIcon } from "./theme-icon";

const ThemeIcon = getCommandCenterIcon(Palette);

const ThemedPlus = withUnistyles(Plus, (theme) => ({ color: theme.colors.foregroundMuted }));
const ThemedFolderPlus = withUnistyles(FolderPlus, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedHistory = withUnistyles(History, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedCalendarClock = withUnistyles(CalendarClock, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedKeyboard = withUnistyles(Keyboard, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedSettings = withUnistyles(Settings, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedHome = withUnistyles(Home, (theme) => ({ color: theme.colors.foregroundMuted }));
const ThemedImport = withUnistyles(Import, (theme) => ({ color: theme.colors.foregroundMuted }));

const BrowserHostCopyIcon = getCommandCenterIcon(Copy);

const ThemedArrowLeftRight = withUnistyles(ArrowLeftRight, (theme) => ({
  color: theme.colors.foregroundMuted,
}));

function SwitchWorkspaceIcon({ size }: CommandCenterIconProps) {
  return <ThemedArrowLeftRight size={size} strokeWidth={2.2} />;
}

function PlusIcon({ size }: CommandCenterIconProps) {
  return <ThemedPlus size={size} strokeWidth={2.4} />;
}

function AddProjectIcon({ size }: CommandCenterIconProps) {
  return <ThemedFolderPlus size={size} strokeWidth={2.2} />;
}

function SettingsIcon({ size }: CommandCenterIconProps) {
  return <ThemedSettings size={size} strokeWidth={2.2} />;
}

function HistoryIcon({ size }: CommandCenterIconProps) {
  return <ThemedHistory size={size} strokeWidth={2.2} />;
}

function SchedulesIcon({ size }: CommandCenterIconProps) {
  return <ThemedCalendarClock size={size} strokeWidth={2.2} />;
}

function KeyboardIcon({ size }: CommandCenterIconProps) {
  return <ThemedKeyboard size={size} strokeWidth={2.2} />;
}

function HomeIcon({ size }: CommandCenterIconProps) {
  return <ThemedHome size={size} strokeWidth={2.2} />;
}

function ImportIcon({ size }: CommandCenterIconProps) {
  return <ThemedImport size={size} strokeWidth={2.2} />;
}

export function CommandCenterRootActions() {
  const { t } = useTranslation();
  const toast = useToast();
  const browserHostLabel = getDesktopHost()?.browserHostLabel;
  const { overrides } = useKeyboardShortcutOverrides();
  const openAddProject = useOpenAddProject();
  const { open: openImportSession, sheet: importSessionSheet } = useImportSession();
  const settingsRoute = useMemo<Href>(() => buildSettingsRoute(), []);
  const homeRoute = useMemo<Href>(() => buildOpenProjectRoute(), []);
  const sessionsRoute = useMemo<Href>(() => buildSessionsRoute(), []);
  const schedulesRoute = useMemo<Href>(() => buildSchedulesRoute(), []);
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const setShortcutsDialogOpen = useKeyboardShortcutsStore((state) => state.setShortcutsDialogOpen);
  const shortcutPlatform = useMemo(
    () => ({ isMac: getShortcutOs() === "mac", usesDesktopBindings }),
    [],
  );
  const actions = useMemo<CommandCenterContribution[]>(
    () => [
      ...(browserHostLabel
        ? [
            {
              id: "copy-browser-host-name",
              group: "actions",
              groupRank: 0,
              rank: 9,
              keywords: ["browser", "host", "window", browserHostLabel],
              visibility: "query" as const,
              run: async () => {
                try {
                  await copyToClipboard(browserHostLabel);
                  toast.copied();
                } catch {
                  toast.error(t("common.errors.unableToCopy"));
                }
              },
              presentation: {
                kind: "action" as const,
                title: t("shell.commandCenter.copyBrowserHostName"),
                subtitle: browserHostLabel,
                sectionTitle: t("shell.commandCenter.actions"),
                icon: BrowserHostCopyIcon,
              },
            },
          ]
        : []),
      {
        id: "add-project",
        group: "actions",
        groupRank: 0,
        rank: 0,
        keywords: ["open", "project", "folder", "workspace", "repo"],
        visibility: "query",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          openAddProject();
        },
        presentation: {
          kind: "action",
          title: t("shell.commandCenter.addProject"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: AddProjectIcon,
          // The help id remains "new-agent" because user overrides are keyed by its binding id.
          shortcutKeys:
            resolveShortcutKeysForAction("new-agent", overrides, shortcutPlatform) ?? undefined,
        },
      },
      {
        id: "new-workspace",
        group: "actions",
        groupRank: 0,
        rank: 1,
        keywords: ["new", "workspace", "worktree", "branch"],
        visibility: "always",
        run: () => {
          keyboardActionDispatcher.dispatch({ id: "workspace.new", scope: "sidebar" });
        },
        presentation: {
          kind: "action",
          title: t("sidebar.actions.newWorkspace"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: PlusIcon,
          shortcutKeys:
            resolveShortcutKeysForAction("new-workspace", overrides, shortcutPlatform) ?? undefined,
        },
      },
      {
        id: "switch-recent-workspace",
        group: "actions",
        groupRank: 0,
        rank: 1.5,
        keywords: ["switch", "recent", "workspace", "mru", "previous", "ctrl-tab"],
        visibility: "query",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          openWorkspaceSwitcherSticky(activeWorkspaceSelection);
        },
        presentation: {
          kind: "action",
          title: t("settings.shortcuts.help.switchRecentWorkspace"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: SwitchWorkspaceIcon,
          shortcutKeys:
            resolveShortcutKeysForAction("workspace-switcher-next", overrides, shortcutPlatform) ??
            undefined,
        },
      },
      {
        id: "import-session",
        group: "actions",
        groupRank: 0,
        rank: 2,
        keywords: ["import", "session", "terminal"],
        visibility: "always",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          openImportSession();
        },
        presentation: {
          kind: "action",
          title: t("importSession.title"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: ImportIcon,
        },
      },
      {
        id: "home",
        group: "actions",
        groupRank: 0,
        rank: 3,
        keywords: ["home", "start", "pair", "device", "providers"],
        visibility: "query",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          router.push(homeRoute);
        },
        presentation: {
          kind: "action",
          title: t("shell.commandCenter.home"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: HomeIcon,
        },
      },
      {
        id: "history",
        group: "actions",
        groupRank: 0,
        rank: 4,
        keywords: ["history", "sessions", "recent"],
        visibility: "always",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          router.push(sessionsRoute);
        },
        presentation: {
          kind: "action",
          title: t("sidebar.sections.sessions"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: HistoryIcon,
        },
      },
      {
        id: "schedules",
        group: "actions",
        groupRank: 0,
        rank: 5,
        keywords: ["schedules", "scheduled", "automation", "recurring"],
        visibility: "always",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          router.push(schedulesRoute);
        },
        presentation: {
          kind: "action",
          title: t("sidebar.sections.schedules"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: SchedulesIcon,
        },
      },
      {
        id: "settings",
        group: "actions",
        groupRank: 0,
        rank: 6,
        keywords: ["settings", "preferences", "config", "configuration"],
        visibility: "always",
        run: () => {
          clearCommandCenterFocusRestoreElement();
          router.push(settingsRoute);
        },
        presentation: {
          kind: "action",
          title: t("sidebar.actions.settings"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: SettingsIcon,
          shortcutKeys:
            resolveShortcutKeysForAction("toggle-settings", overrides, shortcutPlatform) ??
            undefined,
        },
      },
      {
        id: "keyboard-shortcuts",
        group: "actions",
        groupRank: 0,
        rank: 7,
        keywords: ["keyboard", "shortcuts", "keys", "hotkeys"],
        visibility: "always",
        run: () => setShortcutsDialogOpen(true),
        presentation: {
          kind: "action",
          title: t("sidebar.help.shortcuts"),
          sectionTitle: t("shell.commandCenter.actions"),
          icon: KeyboardIcon,
          shortcutKeys:
            resolveShortcutKeysForAction("show-shortcuts", overrides, shortcutPlatform) ??
            undefined,
        },
      },
    ],
    [
      activeWorkspaceSelection,
      browserHostLabel,
      toast,
      homeRoute,
      openAddProject,
      openImportSession,
      overrides,
      schedulesRoute,
      sessionsRoute,
      setShortcutsDialogOpen,
      settingsRoute,
      shortcutPlatform,
      t,
    ],
  );

  // Paseo #12215: browse and switch themes from a Command Center sub-list.
  const themeOptions = useThemeOptions();
  const themeActions = useMemo<CommandCenterContribution[]>(
    () => [
      buildThemeSublistContribution({
        labels: {
          section: t("shell.commandCenter.actions"),
          changeTheme: t("shell.commandCenter.changeTheme"),
          placeholder: t("shell.commandCenter.themePlaceholder"),
          themeKeyword: t("settings.appearance.theme.title"),
          searchKeywords: t("shell.commandCenter.themeSearchKeywords"),
        },
        icon: ThemeIcon,
        options: themeOptions.map((option) => ({
          key: option.key,
          id: option.id,
          label: option.label,
          keywords: [
            option.id,
            ...(option.colorScheme
              ? [option.colorScheme, t(`settings.appearance.theme.options.${option.colorScheme}`)]
              : []),
          ],
          icon: getThemeCommandCenterIcon(option.swatch),
          selected: option.selected,
          select: option.select,
        })),
      }),
    ],
    [t, themeOptions],
  );

  useCommandCenterActions({ sourceId: "root", enabled: true, actions });
  useCommandCenterActions({ sourceId: "root-themes", enabled: true, actions: themeActions });
  return importSessionSheet;
}
