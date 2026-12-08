import type { KeybindingInput } from "@/keyboard";

/**
 * JAgentDesk's default shortcuts, in resolution order: among bindings that match
 * the same key in the same context, the earlier one wins. Binding ids key the
 * user's stored overrides, so an id never changes once shipped.
 */
// JAgentDesk keeps its own table (Paseo #12122 port): no New-tab-launcher target bindings
// (JAgentDesk has no launcher), `destructive` on archive and close pane, and Escape interrupting
// the agent everywhere but the terminal.
export const CORE_BINDINGS: readonly KeybindingInput[] = [
  // --- Open project ---
  // Open project moved from Cmd+Shift+O to Cmd+O. The binding ids intentionally
  // keep their original "cmd-shift-o" / "ctrl-shift-o" names: user shortcut
  // overrides are keyed by binding id, so renaming them would silently drop a
  // user's customized Open project shortcut on upgrade.
  {
    id: "agent-new-cmd-shift-o-mac",
    actionId: "jagentdesk/project.open",
    combo: "Cmd+O",
    when: { mac: true },
  },
  {
    id: "agent-new-ctrl-shift-o-non-mac",
    actionId: "jagentdesk/project.open",
    combo: "Ctrl+O",
    when: { mac: false, terminal: false },
  },
  // --- New workspace ---
  {
    id: "workspace-new-cmd-n-mac",
    actionId: "jagentdesk/workspace.new",
    combo: "Cmd+N",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-new-ctrl-n-non-mac",
    actionId: "jagentdesk/workspace.new",
    combo: "Ctrl+N",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Search files (switch project on the New Workspace screen) ---
  {
    id: "workspace-project-pick-cmd-p-mac",
    actionId: "jagentdesk/command-center.files",
    combo: "Cmd+P",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-project-pick-ctrl-p-non-mac",
    actionId: "jagentdesk/command-center.files",
    combo: "Ctrl+P",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Archive workspace ---
  // COMPAT(workspaceArchiveShortcutOverride): added in v0.1.106; remove after
  // 2027-01-11 with a stored-override migration. Keeps existing custom chords.
  {
    id: "worktree-archive-cmd-shift-backspace-mac",
    actionId: "jagentdesk/workspace.archive",
    combo: "Cmd+Shift+Backspace",
    when: { mac: true, commandCenter: false, destructive: true },
  },
  // COMPAT(workspaceArchiveShortcutOverride): added in v0.1.106; remove after
  // 2027-01-11 with a stored-override migration. Keeps existing custom chords.
  {
    id: "worktree-archive-ctrl-shift-backspace-non-mac",
    actionId: "jagentdesk/workspace.archive",
    combo: "Ctrl+Shift+Backspace",
    when: { mac: false, commandCenter: false, terminal: false, destructive: true },
  },
  // --- Undo archive workspace ---
  // Only claims the key while an archive can be undone; otherwise text undo runs as usual.
  {
    id: "workspace-archive-undo-cmd-z-mac",
    actionId: "jagentdesk/workspace.archive.undo",
    combo: "Cmd+Z",
    when: { mac: true, commandCenter: false, editable: false, terminal: false },
  },
  {
    id: "workspace-archive-undo-ctrl-z-non-mac",
    actionId: "jagentdesk/workspace.archive.undo",
    combo: "Ctrl+Z",
    when: { mac: false, commandCenter: false, editable: false, terminal: false },
  },
  // --- Pin workspace ---
  {
    id: "workspace-pin-cmd-shift-p-mac",
    actionId: "jagentdesk/workspace.pin",
    combo: "Cmd+Shift+P",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pin-ctrl-shift-p-non-mac",
    actionId: "jagentdesk/workspace.pin",
    combo: "Ctrl+Shift+P",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Tab management ---
  {
    id: "workspace-tab-new-cmd-t-mac",
    actionId: "jagentdesk/workspace.tab.new",
    combo: "Cmd+T",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-tab-new-ctrl-t-non-mac",
    actionId: "jagentdesk/workspace.tab.new",
    combo: "Ctrl+T",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "workspace-tab-close-current-cmd-w-mac",
    actionId: "jagentdesk/workspace.tab.close-current",
    combo: "Cmd+W",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-tab-close-current-ctrl-w-non-mac",
    actionId: "jagentdesk/workspace.tab.close-current",
    combo: "Ctrl+W",
    when: { mac: false, desktop: true, commandCenter: false, terminal: false },
  },
  {
    id: "workspace-tab-close-current-alt-shift-w-web",
    actionId: "jagentdesk/workspace.tab.close-current",
    combo: "Alt+Shift+W",
    when: { desktop: false, commandCenter: false },
  },
  // --- Workspace index jump ---
  {
    id: "workspace-navigate-index-cmd-digit-mac",
    actionId: "jagentdesk/workspace.navigate.index",
    combo: "Cmd+Digit",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-navigate-index-ctrl-digit-non-mac",
    actionId: "jagentdesk/workspace.navigate.index",
    combo: "Ctrl+Digit",
    when: { mac: false, desktop: true, commandCenter: false, terminal: false },
  },
  {
    id: "workspace-navigate-index-alt-digit-web",
    actionId: "jagentdesk/workspace.navigate.index",
    combo: "Alt+Digit",
    when: { desktop: false, commandCenter: false },
  },
  // --- Tab index jump ---
  {
    id: "workspace-tab-navigate-index-cmd-alt-digit-mac-desktop",
    actionId: "jagentdesk/workspace.tab.navigate.index",
    combo: "Cmd+Alt+Digit",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-index-alt-digit-desktop",
    actionId: "jagentdesk/workspace.tab.navigate.index",
    combo: "Alt+Digit",
    when: { mac: false, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-index-alt-shift-digit-web",
    actionId: "jagentdesk/workspace.tab.navigate.index",
    combo: "Alt+Shift+Digit",
    when: { desktop: false, commandCenter: false },
  },
  // --- Workspace relative navigation ---
  {
    id: "workspace-navigate-relative-cmd-left-mac",
    actionId: "jagentdesk/workspace.previous",
    combo: "Cmd+[",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-navigate-relative-ctrl-left-non-mac",
    actionId: "jagentdesk/workspace.previous",
    combo: "Ctrl+[",
    when: { mac: false, desktop: true, commandCenter: false, terminal: false },
  },
  {
    id: "workspace-navigate-relative-cmd-right-mac",
    actionId: "jagentdesk/workspace.next",
    combo: "Cmd+]",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-navigate-relative-ctrl-right-non-mac",
    actionId: "jagentdesk/workspace.next",
    combo: "Ctrl+]",
    when: { mac: false, desktop: true, commandCenter: false, terminal: false },
  },
  {
    id: "workspace-navigate-relative-alt-left-web",
    actionId: "jagentdesk/workspace.previous",
    combo: "Alt+[",
    when: { desktop: false, commandCenter: false },
  },
  {
    id: "workspace-navigate-relative-alt-right-web",
    actionId: "jagentdesk/workspace.next",
    combo: "Alt+]",
    when: { desktop: false, commandCenter: false },
  },
  // --- Fast MRU workspace switcher ---
  // Physical Ctrl+Tab / Ctrl+Shift+Tab on all desktop OSes (macOS, Windows, Linux), including
  // terminal focus. Web browsers reserve Ctrl+Tab, so web uses Alt+` / Alt+Shift+` in JAgentDesk's
  // existing Alt+* workspace namespace.
  {
    id: "workspace-switcher-next-ctrl-tab-desktop",
    actionId: "jagentdesk/workspace.switcher.next",
    combo: "Ctrl+Tab",
    when: { desktop: true, commandCenter: false },
    holdRelease: true,
  },
  {
    id: "workspace-switcher-prev-ctrl-shift-tab-desktop",
    actionId: "jagentdesk/workspace.switcher.previous",
    combo: "Ctrl+Shift+Tab",
    when: { desktop: true, commandCenter: false },
    holdRelease: true,
  },
  {
    id: "workspace-switcher-next-alt-backquote-web",
    actionId: "jagentdesk/workspace.switcher.next",
    combo: "Alt+`",
    when: { desktop: false, commandCenter: false },
    holdRelease: true,
  },
  {
    id: "workspace-switcher-prev-alt-shift-backquote-web",
    actionId: "jagentdesk/workspace.switcher.previous",
    combo: "Alt+Shift+`",
    when: { desktop: false, commandCenter: false },
    holdRelease: true,
  },
  // --- Tab relative navigation ---
  // macOS desktop uses Cmd+Shift+brackets; the browser owns those keys, so
  // macOS web keeps Alt+Shift alongside every non-mac platform.
  {
    id: "workspace-tab-navigate-relative-cmd-shift-left-mac",
    actionId: "jagentdesk/workspace.tab.previous",
    combo: "Cmd+Shift+[",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-relative-cmd-shift-right-mac",
    actionId: "jagentdesk/workspace.tab.next",
    combo: "Cmd+Shift+]",
    when: { mac: true, desktop: true, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-relative-alt-shift-left",
    actionId: "jagentdesk/workspace.tab.previous",
    combo: "Alt+Shift+[",
    when: { mac: false, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-relative-alt-shift-right",
    actionId: "jagentdesk/workspace.tab.next",
    combo: "Alt+Shift+]",
    when: { mac: false, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-relative-alt-shift-left-mac-web",
    actionId: "jagentdesk/workspace.tab.previous",
    combo: "Alt+Shift+[",
    when: { mac: true, desktop: false, commandCenter: false },
  },
  {
    id: "workspace-tab-navigate-relative-alt-shift-right-mac-web",
    actionId: "jagentdesk/workspace.tab.next",
    combo: "Alt+Shift+]",
    when: { mac: true, desktop: false, commandCenter: false },
  },
  // --- Pane management (mac only) ---
  {
    id: "workspace-pane-split-right-cmd-backslash",
    actionId: "jagentdesk/workspace.pane.split.right",
    combo: "Cmd+\\",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-split-down-cmd-shift-backslash",
    actionId: "jagentdesk/workspace.pane.split.down",
    combo: "Cmd+Shift+\\",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-focus-left-cmd-shift-left",
    actionId: "jagentdesk/workspace.pane.focus.left",
    combo: "Cmd+Shift+ArrowLeft",
    when: { mac: true, commandCenter: false, editable: false },
  },
  {
    id: "workspace-pane-focus-right-cmd-shift-right",
    actionId: "jagentdesk/workspace.pane.focus.right",
    combo: "Cmd+Shift+ArrowRight",
    when: { mac: true, commandCenter: false, editable: false },
  },
  {
    id: "workspace-pane-focus-up-cmd-shift-up",
    actionId: "jagentdesk/workspace.pane.focus.up",
    combo: "Cmd+Shift+ArrowUp",
    when: { mac: true, commandCenter: false, editable: false },
  },
  {
    id: "workspace-pane-focus-down-cmd-shift-down",
    actionId: "jagentdesk/workspace.pane.focus.down",
    combo: "Cmd+Shift+ArrowDown",
    when: { mac: true, commandCenter: false, editable: false },
  },
  {
    id: "workspace-pane-move-tab-left-cmd-shift-alt-left",
    actionId: "jagentdesk/workspace.pane.move-tab.left",
    combo: "Cmd+Alt+Shift+ArrowLeft",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-move-tab-right-cmd-shift-alt-right",
    actionId: "jagentdesk/workspace.pane.move-tab.right",
    combo: "Cmd+Alt+Shift+ArrowRight",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-move-tab-up-cmd-shift-alt-up",
    actionId: "jagentdesk/workspace.pane.move-tab.up",
    combo: "Cmd+Alt+Shift+ArrowUp",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-move-tab-down-cmd-shift-alt-down",
    actionId: "jagentdesk/workspace.pane.move-tab.down",
    combo: "Cmd+Alt+Shift+ArrowDown",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-pane-close-cmd-shift-w",
    actionId: "jagentdesk/workspace.pane.close",
    combo: "Cmd+Shift+W",
    when: { mac: true, commandCenter: false, destructive: true },
  },
  // --- New terminal ---
  {
    id: "workspace-terminal-new-cmd-shift-t-mac",
    actionId: "jagentdesk/workspace.terminal.new",
    combo: "Cmd+Shift+T",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "workspace-terminal-new-ctrl-shift-t-non-mac",
    actionId: "jagentdesk/workspace.terminal.new",
    combo: "Ctrl+Shift+T",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Command center ---
  {
    id: "command-center-toggle-cmd-k-mac",
    actionId: "jagentdesk/command-center.toggle",
    combo: "Cmd+K",
    when: { mac: true },
  },
  {
    id: "command-center-toggle-ctrl-k-non-mac",
    actionId: "jagentdesk/command-center.toggle",
    combo: "Ctrl+K",
    when: { mac: false, terminal: false },
  },
  // --- Keyboard shortcuts dialog ---
  {
    id: "shortcuts-dialog-toggle-question-mark",
    actionId: "jagentdesk/shortcuts-dialog.toggle",
    combo: "Shift+?",
    repeat: false,
    when: { focusScope: "other" },
  },
  // --- Sidebar toggles ---
  {
    id: "sidebar-toggle-left-mac-cmd-b",
    actionId: "jagentdesk/sidebar.toggle.left",
    combo: "Cmd+B",
    when: { mac: true },
  },
  {
    id: "sidebar-toggle-left-ctrl-period-non-mac",
    actionId: "jagentdesk/sidebar.toggle.left",
    combo: "Ctrl+B",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "sidebar-toggle-right-cmd-e-mac",
    actionId: "jagentdesk/sidebar.toggle.right",
    combo: "Cmd+E",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "sidebar-toggle-right-ctrl-e-non-mac",
    actionId: "jagentdesk/sidebar.toggle.right",
    combo: "Ctrl+E",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "sidebar-toggle-right-ctrl-backquote",
    actionId: "jagentdesk/sidebar.toggle.right",
    combo: "Ctrl+`",
    when: { commandCenter: false },
  },
  // --- Toggle both sidebars ---
  {
    id: "sidebar-toggle-both-cmd-period-mac",
    actionId: "jagentdesk/sidebar.toggle.both",
    combo: "Cmd+.",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "sidebar-toggle-both-ctrl-period-non-mac",
    actionId: "jagentdesk/sidebar.toggle.both",
    combo: "Ctrl+.",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Settings toggle ---
  {
    id: "settings-toggle-cmd-comma-mac",
    actionId: "jagentdesk/settings.toggle",
    combo: "Cmd+,",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "settings-toggle-ctrl-comma-non-mac",
    actionId: "jagentdesk/settings.toggle",
    combo: "Ctrl+,",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Focus mode ---
  {
    id: "view-toggle-focus-cmd-shift-f-mac",
    actionId: "jagentdesk/workspace.focus.toggle",
    combo: "Cmd+Shift+F",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "view-toggle-focus-ctrl-shift-f-non-mac",
    actionId: "jagentdesk/workspace.focus.toggle",
    combo: "Ctrl+Shift+F",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Theme cycling ---
  {
    id: "theme-cycle-cmd-shift-t-mac",
    actionId: "jagentdesk/theme.cycle",
    combo: "Cmd+Alt+T",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "theme-cycle-ctrl-alt-t-non-mac",
    actionId: "jagentdesk/theme.cycle",
    combo: "Ctrl+Alt+T",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  // --- Message input ---
  {
    id: "message-input-focus-cmd-l-mac",
    actionId: "jagentdesk/message-input.focus",
    combo: "Cmd+L",
    when: { mac: true, commandCenter: false },
  },
  {
    id: "message-input-focus-ctrl-l-non-mac",
    actionId: "jagentdesk/message-input.focus",
    combo: "Ctrl+L",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "message-input-model-toggle-mod-slash",
    actionId: "jagentdesk/message-input.model-toggle",
    combo: "Mod+/",
    repeat: false,
    when: { commandCenter: false, focusScope: ["message-input", "editable", "other"] },
  },
  {
    id: "message-input-effort-cycle-mod-shift-slash",
    actionId: "jagentdesk/message-input.effort-cycle",
    combo: "Mod+Shift+/",
    repeat: false,
    when: { commandCenter: false, focusScope: "message-input" },
  },
  {
    id: "message-input-mode-cycle-shift-tab",
    actionId: "jagentdesk/message-input.mode-cycle",
    combo: "Shift+Tab",
    repeat: false,
    when: { commandCenter: false, focusScope: "message-input" },
  },
  {
    id: "message-input-voice-toggle-cmd-shift-d-mac",
    actionId: "jagentdesk/message-input.voice-toggle",
    combo: "Cmd+Shift+D",
    repeat: false,
    when: { mac: true, commandCenter: false, terminal: false },
  },
  {
    id: "message-input-voice-toggle-ctrl-shift-d-non-mac",
    actionId: "jagentdesk/message-input.voice-toggle",
    combo: "Ctrl+Shift+D",
    repeat: false,
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "message-input-dictation-toggle-cmd-d-mac",
    actionId: "jagentdesk/message-input.dictation-toggle",
    combo: "Cmd+D",
    when: { mac: true, commandCenter: false, terminal: false },
  },
  {
    id: "message-input-dictation-toggle-ctrl-d-non-mac",
    actionId: "jagentdesk/message-input.dictation-toggle",
    combo: "Ctrl+D",
    when: { mac: false, commandCenter: false, terminal: false },
  },
  {
    id: "agent-interrupt",
    actionId: "jagentdesk/agent.interrupt",
    combo: "Escape",
    when: { commandCenter: false, terminal: false },
    preventDefault: false,
    stopPropagation: false,
  },
  {
    id: "message-input-dictation-confirm-enter",
    actionId: "jagentdesk/message-input.dictation-confirm",
    combo: "Enter",
    when: { commandCenter: false, terminal: false },
  },
  {
    id: "message-input-voice-mute-toggle",
    actionId: "jagentdesk/message-input.voice-mute-toggle",
    combo: "Space",
    repeat: false,
    when: { commandCenter: false, focusScope: "other" },
  },
];
