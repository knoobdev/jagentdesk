import { whenMatchesPlatform, type DisplayPlatform, type EffectiveKeybinding } from "@/keyboard";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { chordStringToShortcutKeys } from "@/keyboard/shortcut-string";

interface ShortcutRowDefinition {
  actionId: string;
  labelKey: string;
  noteKey?: string;
}

interface ShortcutSectionDefinition {
  id: string;
  titleKey: string;
  rows: readonly ShortcutRowDefinition[];
}

/**
 * Settings → Shortcuts and the shortcuts dialog, in display order. JAgentDesk keeps its own
 * sections (Navigation, Tabs & Panes, Projects, Panels, Agent Input) and row order from its
 * pre-registry table (Paseo #12122 port).
 */
const SHORTCUT_SECTIONS: readonly ShortcutSectionDefinition[] = [
  {
    id: "navigation",
    titleKey: "settings.shortcuts.sections.navigation",
    rows: [
      {
        actionId: "jagentdesk/command-center.files",
        labelKey: "settings.shortcuts.help.searchFiles",
      },
      {
        actionId: "jagentdesk/workspace.navigate.index",
        labelKey: "settings.shortcuts.help.jumpToWorkspace",
      },
      {
        actionId: "jagentdesk/workspace.tab.navigate.index",
        labelKey: "settings.shortcuts.help.jumpToTab",
      },
      {
        actionId: "jagentdesk/workspace.previous",
        labelKey: "settings.shortcuts.help.previousWorkspace",
      },
      {
        actionId: "jagentdesk/workspace.next",
        labelKey: "settings.shortcuts.help.nextWorkspace",
      },
      {
        actionId: "jagentdesk/workspace.switcher.next",
        labelKey: "settings.shortcuts.help.switchRecentWorkspace",
      },
      {
        actionId: "jagentdesk/workspace.switcher.previous",
        labelKey: "settings.shortcuts.help.switchRecentWorkspaceReverse",
      },
    ],
  },
  {
    id: "tabs-panes",
    titleKey: "settings.shortcuts.sections.tabsPanes",
    rows: [
      {
        actionId: "jagentdesk/workspace.tab.new",
        labelKey: "settings.shortcuts.help.newTab",
      },
      {
        actionId: "jagentdesk/workspace.tab.close-current",
        labelKey: "settings.shortcuts.help.closeCurrentTab",
      },
      {
        actionId: "jagentdesk/workspace.tab.previous",
        labelKey: "settings.shortcuts.help.previousTab",
      },
      {
        actionId: "jagentdesk/workspace.tab.next",
        labelKey: "settings.shortcuts.help.nextTab",
      },
      {
        actionId: "jagentdesk/workspace.pane.split.right",
        labelKey: "settings.shortcuts.help.splitPaneRight",
      },
      {
        actionId: "jagentdesk/workspace.pane.split.down",
        labelKey: "settings.shortcuts.help.splitPaneDown",
      },
      {
        actionId: "jagentdesk/workspace.pane.focus.left",
        labelKey: "settings.shortcuts.help.focusPaneLeft",
      },
      {
        actionId: "jagentdesk/workspace.pane.focus.right",
        labelKey: "settings.shortcuts.help.focusPaneRight",
      },
      {
        actionId: "jagentdesk/workspace.pane.focus.up",
        labelKey: "settings.shortcuts.help.focusPaneUp",
      },
      {
        actionId: "jagentdesk/workspace.pane.focus.down",
        labelKey: "settings.shortcuts.help.focusPaneDown",
      },
      {
        actionId: "jagentdesk/workspace.pane.move-tab.left",
        labelKey: "settings.shortcuts.help.moveTabLeft",
      },
      {
        actionId: "jagentdesk/workspace.pane.move-tab.right",
        labelKey: "settings.shortcuts.help.moveTabRight",
      },
      {
        actionId: "jagentdesk/workspace.pane.move-tab.up",
        labelKey: "settings.shortcuts.help.moveTabUp",
      },
      {
        actionId: "jagentdesk/workspace.pane.move-tab.down",
        labelKey: "settings.shortcuts.help.moveTabDown",
      },
      {
        actionId: "jagentdesk/workspace.pane.close",
        labelKey: "settings.shortcuts.help.closePane",
        noteKey: "settings.shortcuts.helpNotes.showKeyboardShortcuts",
      },
    ],
  },
  {
    id: "projects",
    titleKey: "settings.shortcuts.sections.projects",
    rows: [
      {
        actionId: "jagentdesk/project.open",
        labelKey: "settings.shortcuts.help.openProject",
      },
      {
        actionId: "jagentdesk/workspace.new",
        labelKey: "settings.shortcuts.help.newWorkspace",
      },
      {
        actionId: "jagentdesk/workspace.archive",
        labelKey: "settings.shortcuts.help.archiveWorkspace",
        noteKey: "settings.shortcuts.helpNotes.showKeyboardShortcuts",
      },
      {
        actionId: "jagentdesk/workspace.archive.undo",
        labelKey: "Undo archive workspace",
      },
      {
        actionId: "jagentdesk/workspace.pin",
        labelKey: "Pin chat",
      },
    ],
  },
  {
    id: "panels",
    titleKey: "settings.shortcuts.sections.panels",
    rows: [
      {
        actionId: "jagentdesk/workspace.terminal.new",
        labelKey: "settings.shortcuts.help.newTerminal",
      },
      {
        actionId: "jagentdesk/command-center.toggle",
        labelKey: "settings.shortcuts.help.toggleCommandCenter",
      },
      {
        actionId: "jagentdesk/shortcuts-dialog.toggle",
        labelKey: "settings.shortcuts.help.showKeyboardShortcuts",
        noteKey: "settings.shortcuts.helpNotes.showKeyboardShortcuts",
      },
      {
        actionId: "jagentdesk/sidebar.toggle.left",
        labelKey: "settings.shortcuts.help.toggleLeftSidebar",
      },
      {
        actionId: "jagentdesk/sidebar.toggle.right",
        labelKey: "settings.shortcuts.help.toggleRightSidebar",
      },
      {
        actionId: "jagentdesk/sidebar.toggle.both",
        labelKey: "settings.shortcuts.help.toggleBothSidebars",
      },
      {
        actionId: "jagentdesk/settings.toggle",
        labelKey: "settings.shortcuts.help.toggleSettings",
      },
      {
        actionId: "jagentdesk/workspace.focus.toggle",
        labelKey: "settings.shortcuts.help.toggleFocusMode",
      },
      {
        actionId: "jagentdesk/theme.cycle",
        labelKey: "settings.shortcuts.help.cycleTheme",
      },
    ],
  },
  {
    id: "agent-input",
    titleKey: "settings.shortcuts.sections.agentInput",
    rows: [
      {
        actionId: "jagentdesk/message-input.focus",
        labelKey: "settings.shortcuts.help.focusMessageInput",
      },
      {
        actionId: "jagentdesk/message-input.model-toggle",
        labelKey: "settings.shortcuts.help.toggleModelPicker",
      },
      {
        actionId: "jagentdesk/message-input.effort-cycle",
        labelKey: "settings.shortcuts.help.cycleEffort",
      },
      {
        actionId: "jagentdesk/message-input.mode-cycle",
        labelKey: "settings.shortcuts.help.cycleAgentMode",
      },
      {
        actionId: "jagentdesk/message-input.voice-toggle",
        labelKey: "settings.shortcuts.help.toggleVoiceMode",
      },
      {
        actionId: "jagentdesk/message-input.dictation-toggle",
        labelKey: "settings.shortcuts.help.startStopDictation",
      },
      {
        actionId: "jagentdesk/agent.interrupt",
        labelKey: "settings.shortcuts.help.interruptAgent",
      },
      {
        actionId: "jagentdesk/message-input.voice-mute-toggle",
        labelKey: "settings.shortcuts.help.muteUnmuteVoiceMode",
      },
    ],
  },
];

export interface ShortcutRow {
  /**
   * The action id for the action's first binding on this platform; the action
   * id and the binding id for any further one. `#` cannot appear in an action
   * id, so no row's id is another action's.
   */
  id: string;
  label: string;
  note?: string;
  /** The binding a rebind edits. An action with several bindings here has a row for each. */
  binding: EffectiveKeybinding;
  /** The keys that fire it, or `null` when the user unassigned it. */
  chord: ShortcutKey[][] | null;
}

export interface ShortcutSection {
  id: string;
  title: string;
  rows: ShortcutRow[];
}

/** A section listed after core's, such as one per plugin, with its text resolved. */
export interface ShortcutSectionInput {
  id: string;
  title: string;
  rows: readonly { actionId: string; label: string }[];
}

function rowsFor(
  definition: { actionId: string; label: string; note?: string },
  bindings: readonly EffectiveKeybinding[],
  platform: DisplayPlatform,
): ShortcutRow[] {
  const rows: ShortcutRow[] = [];
  for (const binding of bindings) {
    if (binding.actionId !== definition.actionId || !whenMatchesPlatform(binding.when, platform)) {
      continue;
    }
    const row: ShortcutRow = {
      id: rows.length === 0 ? definition.actionId : `${definition.actionId}#${binding.id}`,
      label: definition.label,
      binding,
      chord: binding.parsedChord.length === 0 ? null : chordStringToShortcutKeys(binding.combo),
    };
    if (definition.note) row.note = definition.note;
    rows.push(row);
  }
  return rows;
}

/**
 * The shortcut sections for this platform: core's, then `sections` in order. A
 * row with no binding here is left out, and so is a section left empty.
 */
export function buildShortcutSections(input: {
  bindings: readonly EffectiveKeybinding[];
  platform: DisplayPlatform;
  translate: (key: string) => string;
  sections?: readonly ShortcutSectionInput[];
}): ShortcutSection[] {
  const { bindings, platform, translate } = input;
  const core: ShortcutSectionInput[] = SHORTCUT_SECTIONS.map((section) => ({
    id: section.id,
    title: translate(section.titleKey),
    rows: section.rows.map((row) => ({
      actionId: row.actionId,
      label: translate(row.labelKey),
      ...(row.noteKey ? { note: translate(row.noteKey) } : {}),
    })),
  }));
  return [...core, ...(input.sections ?? [])].flatMap((section) => {
    const rows = section.rows.flatMap((row) => rowsFor(row, bindings, platform));
    return rows.length > 0 ? [{ id: section.id, title: section.title, rows }] : [];
  });
}
