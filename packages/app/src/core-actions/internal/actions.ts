import type { ActionContext } from "@/actions";

interface CoreActionDefinition {
  id: string;
  title: string;
  context?: ActionContext;
}

/**
 * Every action JAgentDesk itself registers. A shortcut, a Command Center row or a
 * button dispatches one of these ids; a mounted surface attaches the handler,
 * and the app shell supplies the `run` for the ones no surface owns.
 */
export const CORE_ACTIONS: readonly CoreActionDefinition[] = [
  // App shell
  { id: "jagentdesk/project.open", title: "Open project" },
  { id: "jagentdesk/workspace.new", title: "New workspace" },
  { id: "jagentdesk/command-center.toggle", title: "Toggle command center" },
  { id: "jagentdesk/command-center.files", title: "Search files" },
  { id: "jagentdesk/shortcuts-dialog.toggle", title: "Show keyboard shortcuts" },
  { id: "jagentdesk/settings.toggle", title: "Toggle settings" },
  { id: "jagentdesk/theme.cycle", title: "Cycle theme" },
  { id: "jagentdesk/sidebar.toggle.left", title: "Toggle left sidebar" },
  { id: "jagentdesk/sidebar.toggle.right", title: "Toggle right sidebar", context: "workspace" },
  { id: "jagentdesk/sidebar.toggle.both", title: "Toggle both sidebars" },
  { id: "jagentdesk/workspace.navigate.index", title: "Jump to workspace" },
  { id: "jagentdesk/workspace.previous", title: "Previous workspace" },
  { id: "jagentdesk/workspace.next", title: "Next workspace" },
  { id: "jagentdesk/workspace.switcher.next", title: "Switch to recent workspace" },
  { id: "jagentdesk/workspace.switcher.previous", title: "Switch to recent workspace (reverse)" },
  { id: "jagentdesk/workspace.project.pick", title: "Switch project" },

  // Workspace
  { id: "jagentdesk/workspace.archive", title: "Archive workspace", context: "workspace" },
  { id: "jagentdesk/workspace.archive.undo", title: "Undo archive workspace" },
  { id: "jagentdesk/workspace.pin", title: "Pin chat", context: "workspace" },
  { id: "jagentdesk/workspace.rename", title: "Rename workspace", context: "workspace" },
  { id: "jagentdesk/workspace.setup.show", title: "Show setup", context: "workspace" },
  { id: "jagentdesk/workspace.focus.toggle", title: "Toggle focus mode", context: "workspace" },

  // Tabs
  // JAgentDesk: Cmd/Ctrl+T opens a new agent tab directly (no New tab launcher menu).
  { id: "jagentdesk/workspace.tab.new", title: "New tab", context: "workspace" },
  { id: "jagentdesk/workspace.browser.new", title: "New browser", context: "workspace" },
  { id: "jagentdesk/workspace.terminal.new", title: "New terminal", context: "workspace" },
  {
    id: "jagentdesk/workspace.tab.close-current",
    title: "Close current tab",
    context: "workspace",
  },
  { id: "jagentdesk/workspace.tab.navigate.index", title: "Jump to tab", context: "workspace" },
  { id: "jagentdesk/workspace.tab.previous", title: "Previous tab", context: "workspace" },
  { id: "jagentdesk/workspace.tab.next", title: "Next tab", context: "workspace" },
  { id: "jagentdesk/workspace.tab.open.changes", title: "Open changes", context: "workspace" },
  { id: "jagentdesk/workspace.tab.open.files", title: "Open files", context: "workspace" },
  {
    id: "jagentdesk/workspace.tab.open.pull-request",
    title: "Open pull request",
    context: "workspace",
  },
  {
    id: "jagentdesk/workspace.tab.open.pull-request.side-pane",
    title: "Open pull request in side pane",
    context: "workspace",
  },
  {
    id: "jagentdesk/workspace.tab.open.pull-request.focused-pane",
    title: "Open pull request in focused pane",
    context: "workspace",
  },
  { id: "jagentdesk/workspace.tab.rename-current", title: "Rename tab", context: "workspace" },
  { id: "jagentdesk/workspace.tab.reload-current", title: "Reload agent", context: "workspace" },
  {
    id: "jagentdesk/workspace.tab.copy-resume-command",
    title: "Copy resume command",
    context: "workspace",
  },
  { id: "jagentdesk/workspace.tab.copy-id", title: "Copy id", context: "workspace" },
  { id: "jagentdesk/workspace.tab.copy-file-path", title: "Copy file path", context: "workspace" },
  {
    id: "jagentdesk/workspace.tab.reveal-in-files",
    title: "Reveal in files",
    context: "workspace",
  },
  {
    id: "jagentdesk/workspace.tab.close-left",
    title: "Close tabs to the left",
    context: "workspace",
  },
  {
    id: "jagentdesk/workspace.tab.close-right",
    title: "Close tabs to the right",
    context: "workspace",
  },
  { id: "jagentdesk/workspace.tab.close-others", title: "Close other tabs", context: "workspace" },

  // Panes
  { id: "jagentdesk/workspace.pane.split.right", title: "Split pane right", context: "workspace" },
  { id: "jagentdesk/workspace.pane.split.down", title: "Split pane down", context: "workspace" },
  { id: "jagentdesk/workspace.pane.focus.left", title: "Focus pane left", context: "workspace" },
  { id: "jagentdesk/workspace.pane.focus.right", title: "Focus pane right", context: "workspace" },
  { id: "jagentdesk/workspace.pane.focus.up", title: "Focus pane up", context: "workspace" },
  { id: "jagentdesk/workspace.pane.focus.down", title: "Focus pane down", context: "workspace" },
  { id: "jagentdesk/workspace.pane.move-tab.left", title: "Move tab left", context: "workspace" },
  { id: "jagentdesk/workspace.pane.move-tab.right", title: "Move tab right", context: "workspace" },
  { id: "jagentdesk/workspace.pane.move-tab.up", title: "Move tab up", context: "workspace" },
  { id: "jagentdesk/workspace.pane.move-tab.down", title: "Move tab down", context: "workspace" },
  { id: "jagentdesk/workspace.pane.close", title: "Close pane", context: "workspace" },

  // Composer
  { id: "jagentdesk/agent.interrupt", title: "Interrupt agent", context: "agent" },
  { id: "jagentdesk/message-input.focus", title: "Focus message input", context: "agent" },
  { id: "jagentdesk/message-input.model-toggle", title: "Toggle model picker", context: "agent" },
  { id: "jagentdesk/message-input.effort-cycle", title: "Cycle effort", context: "agent" },
  { id: "jagentdesk/message-input.mode-cycle", title: "Cycle agent mode", context: "agent" },
  { id: "jagentdesk/message-input.voice-toggle", title: "Toggle voice mode", context: "agent" },
  { id: "jagentdesk/message-input.voice-mute-toggle", title: "Mute voice mode", context: "agent" },
  {
    id: "jagentdesk/message-input.dictation-toggle",
    title: "Start/stop dictation",
    context: "agent",
  },
  {
    id: "jagentdesk/message-input.dictation-confirm",
    title: "Confirm dictation",
    context: "agent",
  },
];
