import { describe, expect, it, vi } from "vitest";
import { keyboardEventToComboString } from "./shortcut-string";
import {
  buildKeyboardShortcutHelpSections,
  buildEffectiveBindings,
  DEFAULT_BINDINGS,
  normalizeCapturedShortcutCombo,
  isShortcutCaptureComplete,
  getBindingIdForAction,
  getDefaultKeysForAction,
  getWorkspaceIndexJumpModifierKey,
  getWorkspaceSwitcherCycleKey,
  getWorkspaceSwitcherReleaseModifier,
  resolveShortcutKeysForAction,
  resolveKeyboardShortcut,
  type ChordState,
  type KeyboardShortcutContext,
  type KeyboardShortcutInput,
  type ParsedShortcutBinding,
  parseBindingChord,
  type ShortcutOverrides,
  UNASSIGNED_COMBO,
} from "./keyboard-shortcuts";

function keyboardInput(overrides: Partial<KeyboardShortcutInput>): KeyboardShortcutInput {
  return {
    key: "",
    code: "",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    ...overrides,
  };
}

function shortcutContext(
  overrides: Partial<KeyboardShortcutContext> = {},
): KeyboardShortcutContext {
  return {
    isMac: false,
    usesDesktopBindings: false,
    focusScope: "other",
    commandCenterOpen: false,
    ...overrides,
  };
}

function initialChordState(): ChordState {
  return {
    candidateIndices: [],
    step: 0,
    timeoutId: null,
  };
}

function resolveShortcut(input: {
  event: Partial<KeyboardShortcutInput>;
  context?: Partial<KeyboardShortcutContext>;
  chordState?: ChordState;
  onChordReset?: () => void;
  bindings?: readonly ParsedShortcutBinding[];
}) {
  return resolveKeyboardShortcut({
    event: keyboardInput(input.event),
    context: shortcutContext(input.context),
    chordState: input.chordState ?? initialChordState(),
    onChordReset: input.onChordReset ?? (() => undefined),
    ...(input.bindings ? { bindings: input.bindings } : {}),
  });
}

function expectShortcutResolution(input: {
  event: Partial<KeyboardShortcutInput>;
  context?: Partial<KeyboardShortcutContext>;
  action: string;
  payload?: unknown;
  preventDefault?: boolean;
  stopPropagation?: boolean;
}) {
  const result = resolveShortcut({
    event: input.event,
    context: input.context,
  });

  expect(result.match?.action).toBe(input.action);
  if ("payload" in input) {
    expect(result.match?.payload).toEqual(input.payload);
  }
  expect(result.match?.preventDefault).toBe(input.preventDefault ?? true);
  expect(result.match?.stopPropagation).toBe(input.stopPropagation ?? true);
  expect(result.preventDefault).toBe(false);
  expect(result.nextChordState).toEqual(initialChordState());
}

function expectNoShortcutResolution(input: {
  event: Partial<KeyboardShortcutInput>;
  context?: Partial<KeyboardShortcutContext>;
}) {
  const result = resolveShortcut({
    event: input.event,
    context: input.context,
  });

  expect(result.match).toBeNull();
  expect(result.preventDefault).toBe(false);
  expect(result.nextChordState).toEqual(initialChordState());
}

// Archive chords for the destructive-shortcut tests (spec 11 §10).
const ARCHIVE_EVENTS = [
  {
    isMac: true,
    event: { key: "Backspace", code: "Backspace", metaKey: true, shiftKey: true },
  },
  {
    isMac: false,
    event: { key: "Backspace", code: "Backspace", ctrlKey: true, shiftKey: true },
  },
];

const TEXT_SCOPES = ["message-input", "editable", "terminal"] as const;
const ARCHIVE_FROM_TEXT = ARCHIVE_EVENTS.flatMap(({ isMac, event }) =>
  TEXT_SCOPES.map((focusScope) => ({ isMac, event, focusScope })),
);

interface MatchingShortcutCase {
  name: string;
  event: Partial<KeyboardShortcutInput>;
  context?: Partial<KeyboardShortcutContext>;
  action: string;
  payload?: unknown;
  preventDefault?: boolean;
  stopPropagation?: boolean;
}

interface NonMatchingShortcutCase {
  name: string;
  event: Partial<KeyboardShortcutInput>;
  context?: Partial<KeyboardShortcutContext>;
}

interface HelpSectionCase {
  name: string;
  context: {
    isMac: boolean;
    usesDesktopBindings: boolean;
  };
  expectedKeys: Record<string, string[]>;
}

describe("keyboard-shortcuts", () => {
  const matchingCases: MatchingShortcutCase[] = [
    {
      name: "matches Cmd+O to open project",
      event: { key: "o", code: "KeyO", metaKey: true },
      context: { isMac: true },
      action: "agent.new",
    },
    {
      name: "matches Cmd+N to create new workspace on mac",
      event: { key: "n", code: "KeyN", metaKey: true },
      context: { isMac: true, commandCenterOpen: false },
      action: "workspace.new",
    },
    {
      name: "matches Ctrl+N to create new workspace on non-mac",
      event: { key: "n", code: "KeyN", ctrlKey: true },
      context: { isMac: false, commandCenterOpen: false, focusScope: "other" },
      action: "workspace.new",
    },
    {
      name: "matches Cmd+P to switch project on mac",
      event: { key: "p", code: "KeyP", metaKey: true },
      context: { isMac: true, commandCenterOpen: false },
      action: "workspace.project.pick",
    },
    {
      name: "matches Ctrl+P to switch project on non-mac",
      event: { key: "p", code: "KeyP", ctrlKey: true },
      context: { isMac: false, commandCenterOpen: false, focusScope: "other" },
      action: "workspace.project.pick",
    },
    {
      name: "matches question-mark shortcut to toggle the shortcuts dialog",
      event: { key: "?", code: "Slash", shiftKey: true },
      context: { focusScope: "other" },
      action: "shortcuts.dialog.toggle",
    },
    {
      name: "matches workspace index jump on web via Alt+digit",
      event: { key: "2", code: "Digit2", altKey: true },
      context: { usesDesktopBindings: false },
      action: "workspace.navigate.index",
      payload: { index: 2 },
    },
    {
      name: "matches workspace index jump on desktop via Mod+digit",
      event: { key: "2", code: "Digit2", metaKey: true },
      context: { isMac: true, usesDesktopBindings: true },
      action: "workspace.navigate.index",
      payload: { index: 2 },
    },
    {
      name: "matches tab index jump on mac desktop via Cmd+Alt+digit",
      event: { key: "@", code: "Digit2", metaKey: true, altKey: true },
      context: { isMac: true, usesDesktopBindings: true },
      action: "workspace.tab.navigate.index",
      payload: { index: 2 },
    },
    {
      name: "matches tab index jump on non-mac desktop via Alt+digit",
      event: { key: "2", code: "Digit2", altKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      action: "workspace.tab.navigate.index",
      payload: { index: 2 },
    },
    {
      name: "matches tab index jump on web via Alt+Shift+digit",
      event: { key: "@", code: "Digit2", altKey: true, shiftKey: true },
      context: { usesDesktopBindings: false },
      action: "workspace.tab.navigate.index",
      payload: { index: 2 },
    },
    {
      name: "matches workspace relative navigation on web via Alt+[",
      event: { key: "[", code: "BracketLeft", altKey: true },
      context: { usesDesktopBindings: false },
      action: "workspace.navigate.relative",
      payload: { delta: -1 },
    },
    {
      name: "matches workspace relative navigation on desktop via Mod+]",
      event: { key: "]", code: "BracketRight", ctrlKey: true },
      context: { usesDesktopBindings: true },
      action: "workspace.navigate.relative",
      payload: { delta: 1 },
    },
    {
      name: "matches tab relative navigation via Alt+Shift+]",
      event: { key: "}", code: "BracketRight", altKey: true, shiftKey: true },
      action: "workspace.tab.navigate.relative",
      payload: { delta: 1 },
    },
    {
      name: "matches tab relative navigation on macOS desktop via Cmd+Shift+[",
      event: { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true },
      context: { isMac: true, usesDesktopBindings: true },
      action: "workspace.tab.navigate.relative",
      payload: { delta: -1 },
    },
    {
      name: "matches tab relative navigation on macOS desktop via Cmd+Shift+]",
      event: { key: "}", code: "BracketRight", metaKey: true, shiftKey: true },
      context: { isMac: true, usesDesktopBindings: true },
      action: "workspace.tab.navigate.relative",
      payload: { delta: 1 },
    },
    {
      name: "matches Mod+T to open new tab",
      event: { key: "t", code: "KeyT", metaKey: true },
      context: { isMac: true },
      action: "workspace.tab.new",
    },
    {
      name: "matches Alt+Shift+W to close current tab on web",
      event: { key: "W", code: "KeyW", altKey: true, shiftKey: true },
      context: { usesDesktopBindings: false },
      action: "workspace.tab.close.current",
    },
    {
      name: "matches Cmd+W to close current tab on mac desktop",
      event: { key: "w", code: "KeyW", metaKey: true },
      context: { isMac: true, usesDesktopBindings: true },
      action: "workspace.tab.close.current",
    },
    {
      name: "matches Ctrl+W to close current tab on non-mac desktop",
      event: { key: "w", code: "KeyW", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      action: "workspace.tab.close.current",
    },
    {
      name: "matches Ctrl+O to open project on non-mac",
      event: { key: "o", code: "KeyO", ctrlKey: true },
      context: { isMac: false },
      action: "agent.new",
    },
    {
      name: "matches Ctrl+K for command center on non-mac",
      event: { key: "k", code: "KeyK", ctrlKey: true },
      context: { isMac: false },
      action: "command-center.toggle",
    },
    {
      name: "matches Cmd+Backslash to split pane right on macOS",
      event: { key: "\\", code: "Backslash", metaKey: true },
      context: { isMac: true },
      action: "workspace.pane.split.right",
    },
    {
      name: "matches Cmd+Shift+Backslash to split pane down on macOS",
      event: { key: "|", code: "Backslash", metaKey: true, shiftKey: true },
      context: { isMac: true },
      action: "workspace.pane.split.down",
    },
    {
      name: "matches Cmd+Shift+ArrowRight to focus pane right on macOS",
      event: { key: "ArrowRight", code: "ArrowRight", metaKey: true, shiftKey: true },
      context: { isMac: true },
      action: "workspace.pane.focus.right",
    },
    {
      name: "matches Cmd+Shift+Alt+ArrowDown to move tab down on macOS",
      event: {
        key: "ArrowDown",
        code: "ArrowDown",
        metaKey: true,
        shiftKey: true,
        altKey: true,
      },
      context: { isMac: true },
      action: "workspace.pane.move-tab.down",
    },
    {
      name: "matches Cmd+Shift+W to close pane on macOS",
      event: { key: "W", code: "KeyW", metaKey: true, shiftKey: true },
      context: { isMac: true },
      action: "workspace.pane.close",
    },
    {
      name: "matches Cmd+B sidebar toggle on macOS",
      event: { key: "b", code: "KeyB", metaKey: true },
      context: { isMac: true },
      action: "sidebar.toggle.left",
    },
    {
      name: "routes Mod+. to toggle both sidebars on non-mac",
      event: { key: ".", code: "Period", ctrlKey: true },
      context: { isMac: false },
      action: "sidebar.toggle.both",
    },
    {
      name: "matches Dvorak logical Cmd+. to toggle both sidebars on macOS",
      event: { key: ".", code: "KeyE", metaKey: true },
      context: { isMac: true },
      action: "sidebar.toggle.both",
    },
    {
      name: "routes Mod+D to message-input action outside terminal",
      event: { key: "d", code: "KeyD", metaKey: true },
      context: { isMac: true, focusScope: "message-input" },
      action: "message-input.action",
      payload: { kind: "dictation-toggle" },
    },
    {
      name: "toggles the model picker from the composer",
      event: { key: "/", code: "Slash", metaKey: true },
      context: { isMac: true, focusScope: "message-input" },
      action: "message-input.action",
      payload: { kind: "model-toggle" },
    },
    {
      name: "toggles the model picker while its search field has focus",
      event: { key: "/", code: "Slash", metaKey: true },
      context: { isMac: true, focusScope: "editable" },
      action: "message-input.action",
      payload: { kind: "model-toggle" },
    },
    {
      name: "cycles effort with the shifted slash character",
      event: { key: "?", code: "Slash", metaKey: true, shiftKey: true },
      context: { isMac: true, focusScope: "message-input" },
      action: "message-input.action",
      payload: { kind: "effort-cycle" },
    },
    {
      name: "routes Shift+Tab to cycle agent mode from the message input",
      event: { key: "Tab", code: "Tab", shiftKey: true },
      context: { focusScope: "message-input" },
      action: "message-input.action",
      payload: { kind: "mode-cycle" },
    },
    {
      name: "routes space to voice mute toggle outside editable scopes",
      event: { key: " ", code: "Space" },
      context: { focusScope: "other" },
      action: "message-input.action",
      payload: { kind: "voice-mute-toggle" },
    },
    {
      name: "routes Escape to agent interrupt outside terminal focus",
      event: { key: "Escape", code: "Escape" },
      context: { focusScope: "message-input" },
      action: "agent.interrupt",
      preventDefault: false,
      stopPropagation: false,
    },
    // macOS rewrites event.key when Option is held (Option+T -> "†",
    // Option+[ -> "“", Option+Shift+W -> "„", etc.). Every Alt-bound
    // letter / bracket shortcut must still resolve.
    {
      name: "matches Cmd+Alt+T to cycle theme on macOS when Option substitutes event.key",
      event: { key: "\u2020", code: "KeyT", metaKey: true, altKey: true },
      context: { isMac: true },
      action: "theme.cycle",
    },
    {
      name: "matches Alt+Shift+[ to previous tab on macOS when Option substitutes event.key",
      event: { key: "\u201D", code: "BracketLeft", altKey: true, shiftKey: true },
      context: { isMac: true, usesDesktopBindings: false },
      action: "workspace.tab.navigate.relative",
      payload: { delta: -1 },
    },
    {
      name: "matches Alt+Shift+] to next tab on macOS when Option substitutes event.key",
      event: { key: "\u2019", code: "BracketRight", altKey: true, shiftKey: true },
      context: { isMac: true, usesDesktopBindings: false },
      action: "workspace.tab.navigate.relative",
      payload: { delta: 1 },
    },
    {
      name: "matches Alt+[ to previous workspace on macOS web when Option substitutes event.key",
      event: { key: "\u201C", code: "BracketLeft", altKey: true },
      context: { isMac: true, usesDesktopBindings: false },
      action: "workspace.navigate.relative",
      payload: { delta: -1 },
      preventDefault: true,
      stopPropagation: true,
    },
    {
      name: "matches Alt+] to next workspace on macOS web when Option substitutes event.key",
      event: { key: "\u2018", code: "BracketRight", altKey: true },
      context: { isMac: true, usesDesktopBindings: false },
      action: "workspace.navigate.relative",
      payload: { delta: 1 },
      preventDefault: true,
      stopPropagation: true,
    },
    {
      name: "matches Alt+Shift+W to close current tab on macOS web when Option substitutes event.key",
      event: { key: "\u201E", code: "KeyW", altKey: true, shiftKey: true },
      context: { isMac: true, usesDesktopBindings: false },
      action: "workspace.tab.close.current",
    },
  ];

  it.each(matchingCases)(
    "$name",
    ({ event, context, action, payload, preventDefault, stopPropagation }) => {
      expectShortcutResolution({
        event,
        context,
        action,
        ...(payload !== undefined ? { payload } : {}),
        ...(preventDefault !== undefined ? { preventDefault } : {}),
        ...(stopPropagation !== undefined ? { stopPropagation } : {}),
      });
    },
  );

  describe("undo archive workspace", () => {
    it.each([
      { isMac: true, event: { key: "z", code: "KeyZ", metaKey: true } },
      { isMac: false, event: { key: "z", code: "KeyZ", ctrlKey: true } },
    ])("routes Cmd/Ctrl+Z outside text and terminals (mac: $isMac)", ({ isMac, event }) => {
      expectShortcutResolution({ event, context: { isMac }, action: "workspace.archive.undo" });
    });

    it.each(["editable", "message-input", "terminal"] as const)(
      "leaves Cmd+Z to the focused %s",
      (focusScope) => {
        expectNoShortcutResolution({
          event: { key: "z", code: "KeyZ", metaKey: true },
          context: { isMac: true, focusScope },
        });
      },
    );
  });

  // Spec 11 §10 / A11.10.1: Cmd+Shift+Backspace is a text-editing chord, so a destructive
  // shortcut must never fire from a text field or the terminal, even after a rebind.
  describe("destructive shortcuts", () => {
    it.each(ARCHIVE_EVENTS)("archives outside text fields (mac: $isMac)", ({ isMac, event }) => {
      expectShortcutResolution({ event, context: { isMac }, action: "workspace.archive" });
    });

    it.each(ARCHIVE_FROM_TEXT)(
      "does not archive from $focusScope (mac: $isMac)",
      ({ isMac, event, focusScope }) => {
        expectNoShortcutResolution({ event, context: { isMac, focusScope } });
      },
    );

    it("does not close the pane from the composer", () => {
      expectNoShortcutResolution({
        event: { key: "W", code: "KeyW", metaKey: true, shiftKey: true },
        context: { isMac: true, focusScope: "message-input" },
      });
    });

    it.each(["message-input", "editable", "terminal"] as const)(
      "keeps the guard on a rebound archive shortcut (%s)",
      (focusScope) => {
        const bindings = buildEffectiveBindings({
          "worktree-archive-cmd-shift-backspace-mac": "Cmd+Alt+Backspace",
        });
        const event = { key: "Backspace", code: "Backspace", metaKey: true, altKey: true };
        expect(
          resolveShortcut({ event, context: { isMac: true, focusScope }, bindings }).match,
        ).toBeNull();
        expect(
          resolveShortcut({ event, context: { isMac: true, focusScope: "other" }, bindings }).match
            ?.action,
        ).toBe("workspace.archive");
      },
    );
  });

  const nonMatchingCases: NonMatchingShortcutCase[] = [
    {
      name: "does not keep old Mod+Alt+N binding",
      event: { key: "n", code: "KeyN", metaKey: true, altKey: true },
      context: { isMac: true },
    },
    {
      name: "does not keep old Alt+Shift+T binding",
      event: { key: "T", code: "KeyT", altKey: true, shiftKey: true },
    },
    {
      name: "does not keep old Cmd+Shift+O open-project binding after rebind to Cmd+O",
      event: { key: "O", code: "KeyO", metaKey: true, shiftKey: true },
      context: { isMac: true },
    },
    {
      name: "does not keep old Ctrl+Shift+O open-project binding after rebind to Ctrl+O",
      event: { key: "O", code: "KeyO", ctrlKey: true, shiftKey: true },
      context: { isMac: false },
    },
    {
      name: "does not match question-mark shortcut inside editable scopes",
      event: { key: "?", code: "Slash", shiftKey: true },
      context: { focusScope: "message-input" },
    },
    {
      name: "does not switch project with Ctrl+P on non-mac while terminal is focused",
      event: { key: "p", code: "KeyP", ctrlKey: true },
      context: { isMac: false, focusScope: "terminal" },
    },
    {
      name: "does not switch project with Cmd+P while the command center is open",
      event: { key: "p", code: "KeyP", metaKey: true },
      context: { isMac: true, commandCenterOpen: true },
    },
    {
      name: "does not close tab with Ctrl+W on mac desktop (Cmd+W only)",
      event: { key: "w", code: "KeyW", ctrlKey: true },
      context: { isMac: true, usesDesktopBindings: true },
    },
    {
      name: "does not close tab with Ctrl+W on non-mac desktop when terminal is focused",
      event: { key: "w", code: "KeyW", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true, focusScope: "terminal" },
    },
    {
      name: "does not match Ctrl+T on mac (Cmd only)",
      event: { key: "t", code: "KeyT", ctrlKey: true },
      context: { isMac: true },
    },
    {
      name: "keeps mac Option+digit available for international text input",
      event: { key: "@", code: "Digit2", altKey: true },
      context: { isMac: true, usesDesktopBindings: true, focusScope: "message-input" },
    },
    {
      name: "does not match Ctrl+K for command center on non-mac in terminal",
      event: { key: "k", code: "KeyK", ctrlKey: true },
      context: { isMac: false, focusScope: "terminal" },
    },
    {
      name: "does not bind Ctrl+B on non-mac while terminal is focused",
      event: { key: "b", code: "KeyB", ctrlKey: true },
      context: { isMac: false, focusScope: "terminal" },
    },
    {
      name: "does not route message-input actions when terminal is focused",
      event: { key: "d", code: "KeyD", metaKey: true },
      context: { isMac: true, focusScope: "terminal" },
    },
    {
      name: "does not cycle agent mode outside the message input",
      event: { key: "Tab", code: "Tab", shiftKey: true },
      context: { focusScope: "other" },
    },
    {
      name: "does not repeat agent mode cycling while Shift+Tab is held",
      event: { key: "Tab", code: "Tab", shiftKey: true, repeat: true },
      context: { focusScope: "message-input" },
    },
    {
      name: "does not bind Cmd+Enter as a rebindable message queue shortcut",
      event: { key: "Enter", code: "Enter", metaKey: true },
      context: { isMac: true, focusScope: "message-input" },
    },
    {
      name: "does not bind Ctrl+Enter as a rebindable message queue shortcut",
      event: { key: "Enter", code: "Enter", ctrlKey: true },
      context: { isMac: false, focusScope: "message-input" },
    },
    {
      name: "does not interrupt agent when terminal is focused",
      event: { key: "Escape", code: "Escape" },
      context: { focusScope: "terminal" },
    },
    {
      name: "does not interrupt agent when command center is open",
      event: { key: "Escape", code: "Escape" },
      context: { commandCenterOpen: true },
    },
    {
      name: "does not bind pane shortcuts on non-mac platforms",
      event: { key: "\\", code: "Backslash", ctrlKey: true },
      context: { isMac: false },
    },
    {
      name: "keeps Cmd+Shift+ArrowRight available for message input selection",
      event: { key: "ArrowRight", code: "ArrowRight", metaKey: true, shiftKey: true },
      context: { isMac: true, focusScope: "message-input" },
    },
    {
      name: "keeps Cmd+Shift+ArrowLeft available for generic editable selection",
      event: { key: "ArrowLeft", code: "ArrowLeft", metaKey: true, shiftKey: true },
      context: { isMac: true, focusScope: "editable" },
    },
    {
      name: "keeps space typing available in message input",
      event: { key: " ", code: "Space" },
      context: { focusScope: "message-input" },
    },
    {
      name: "keeps Dvorak Cmd+V available for paste in message input",
      event: { key: "v", code: "Period", metaKey: true },
      context: { isMac: true, usesDesktopBindings: true, focusScope: "message-input" },
    },
    // Sanity: the macOS Option-substitution fallback must still respect
    // modifier checks — pressing Option+T alone (no Cmd) must not trigger
    // the Cmd+Alt+T theme-cycle binding.
    {
      name: "does not cycle theme on macOS when Cmd is missing (Alt+T alone)",
      event: { key: "\u2020", code: "KeyT", altKey: true },
      context: { isMac: true },
    },
  ];

  it.each(nonMatchingCases)("$name", ({ event, context }) => {
    expectNoShortcutResolution({ event, context });
  });

  // A rebound pane-focus shortcut has to fire wherever the user is typing.
  // Its default combo carries `editable: false` so that Cmd+Shift+Arrow keeps
  // selecting text (the two cases above), and that guard describes the default
  // combo rather than the action, so it must not survive the rebind.
  describe("a rebound pane-focus shortcut", () => {
    const PANE_FOCUS_DOWN_BINDING = "workspace-pane-focus-down-cmd-shift-down";
    // macOS emits U+2206 for Option+J; the stored combo comes from the code.
    const altJ = { key: "\u2206", code: "KeyJ", altKey: true };

    it.each(["message-input", "editable"] as const)("fires with %s focused", (focusScope) => {
      const result = resolveShortcut({
        event: altJ,
        context: { isMac: true, focusScope },
        bindings: buildEffectiveBindings({ [PANE_FOCUS_DOWN_BINDING]: "Alt+J" }),
      });

      expect(result.match?.action).toBe("workspace.pane.focus.down");
    });

    it("still fires outside a text field", () => {
      const result = resolveShortcut({
        event: altJ,
        context: { isMac: true, focusScope: "other" },
        bindings: buildEffectiveBindings({ [PANE_FOCUS_DOWN_BINDING]: "Alt+J" }),
      });

      expect(result.match?.action).toBe("workspace.pane.focus.down");
    });
  });

  it("prefers advancing chord candidates over single-combo matches on the same prefix", () => {
    const bindings = buildEffectiveBindings({
      "workspace-terminal-new-ctrl-shift-t-non-mac": "Ctrl+W S",
    });
    const chordBindingIndex = bindings.findIndex(
      (binding) => binding.id === "workspace-terminal-new-ctrl-shift-t-non-mac",
    );
    expect(chordBindingIndex).toBeGreaterThan(-1);

    const firstResult = resolveShortcut({
      event: { key: "w", code: "KeyW", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      bindings,
    });

    expect(firstResult.match).toBeNull();
    expect(firstResult.preventDefault).toBe(true);
    expect(firstResult.nextChordState.step).toBe(1);
    expect(firstResult.nextChordState.candidateIndices).toEqual([chordBindingIndex]);

    const secondResult = resolveShortcut({
      event: { key: "s", code: "KeyS" },
      context: { isMac: false, usesDesktopBindings: true },
      chordState: firstResult.nextChordState,
      bindings,
    });

    expect(secondResult.match?.action).toBe("workspace.terminal.new");
    expect(secondResult.match?.payload).toBeNull();
    expect(secondResult.match?.preventDefault).toBe(true);
    expect(secondResult.match?.stopPropagation).toBe(true);
    expect(secondResult.preventDefault).toBe(false);
    expect(secondResult.nextChordState).toEqual(initialChordState());
  });

  it("resolves a browser-origin shortcut with browser focus instead of host focus", () => {
    expectShortcutResolution({
      event: { key: "t", code: "KeyT", ctrlKey: true },
      context: { usesDesktopBindings: true, focusScope: "browser" },
      action: "workspace.tab.new",
    });
  });

  it("completes a chord whose second step carries a modifier", () => {
    const bindings = buildEffectiveBindings({
      "command-center-toggle-ctrl-k-non-mac": "Ctrl+K Ctrl+J",
    });

    // The browser emits a keydown for the bare Control key before every combo,
    // so the stream for Ctrl+K, release, Ctrl+J is four keydowns, not two.
    const firstModifier = resolveShortcut({
      event: { key: "Control", code: "ControlLeft", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      bindings,
    });
    const firstStep = resolveShortcut({
      event: { key: "k", code: "KeyK", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      chordState: firstModifier.nextChordState,
      bindings,
    });
    expect(firstStep.nextChordState.step).toBe(1);

    const secondModifier = resolveShortcut({
      event: { key: "Control", code: "ControlLeft", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      chordState: firstStep.nextChordState,
      bindings,
    });
    const secondStep = resolveShortcut({
      event: { key: "j", code: "KeyJ", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      chordState: secondModifier.nextChordState,
      bindings,
    });

    expect(secondStep.match?.action).toBe("command-center.toggle");
  });

  it("schedules a chord reset timeout for advancing candidates", () => {
    vi.useFakeTimers();

    const bindings = buildEffectiveBindings({
      "workspace-terminal-new-ctrl-shift-t-non-mac": "Ctrl+W S",
    });
    const onChordReset = vi.fn();

    const result = resolveShortcut({
      event: { key: "w", code: "KeyW", ctrlKey: true },
      context: { isMac: false, usesDesktopBindings: true },
      onChordReset,
      bindings,
    });

    expect(result.match).toBeNull();
    expect(result.preventDefault).toBe(true);
    expect(result.nextChordState.timeoutId).not.toBeNull();

    vi.advanceTimersByTime(1500);

    expect(onChordReset).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("dispatches a captured Dvorak binding on the same logical key", () => {
    const event = keyboardInput({ key: "b", code: "KeyN", metaKey: true });
    const combo = keyboardEventToComboString(event as KeyboardEvent);
    expect(combo).toBe("Cmd+B");
    const bindings = buildEffectiveBindings({ "sidebar-toggle-left-mac-cmd-b": combo! });

    expect(
      resolveShortcut({ event, context: { isMac: true, usesDesktopBindings: true }, bindings })
        .match?.action,
    ).toBe("sidebar.toggle.left");
    expect(
      resolveShortcut({
        event: { key: "x", code: "KeyB", metaKey: true },
        context: { isMac: true, usesDesktopBindings: true },
        bindings,
      }).match,
    ).toBeNull();
  });

  describe("non-Latin keyboard layouts", () => {
    const desktopNonMac = { isMac: false, usesDesktopBindings: true };

    it("dispatches a captured Russian letter shortcut on the same key", () => {
      const event = keyboardInput({ key: "и", code: "KeyB", ctrlKey: true });
      const combo = keyboardEventToComboString(event as KeyboardEvent);
      expect(combo).toBe("Ctrl+B");
      const bindings = buildEffectiveBindings({
        "sidebar-toggle-left-ctrl-period-non-mac": combo!,
      });

      expect(resolveShortcut({ event, context: desktopNonMac, bindings }).match?.action).toBe(
        "sidebar.toggle.left",
      );
    });

    it("dispatches a recorded dotted-uppercase letter with Shift held", () => {
      const event = keyboardInput({ key: "İ", code: "KeyS", ctrlKey: true, shiftKey: true });
      const combo = keyboardEventToComboString(event as KeyboardEvent);
      expect(combo).toBe("Ctrl+Shift+S");
      const bindings = buildEffectiveBindings({
        "sidebar-toggle-left-ctrl-period-non-mac": combo!,
      });
      expect(resolveShortcut({ event, context: desktopNonMac, bindings }).match?.action).toBe(
        "sidebar.toggle.left",
      );
    });

    it.each(["и", "И", "β", "ش", "ב", "é"])(
      "matches default and recorded letter bindings for unsupported letter %s",
      (key) => {
        const event = keyboardInput({ key, code: "KeyB", ctrlKey: true });
        expectShortcutResolution({
          event,
          context: desktopNonMac,
          action: "sidebar.toggle.left",
        });
        const combo = keyboardEventToComboString(event as KeyboardEvent);
        expect(combo).toBe("Ctrl+B");
        expect(
          resolveShortcut({
            event,
            context: desktopNonMac,
            bindings: buildEffectiveBindings({
              "sidebar-toggle-left-ctrl-period-non-mac": combo!,
            }),
          }).match?.action,
        ).toBe("sidebar.toggle.left");
      },
    );

    it.each(["v", "†", "Dead", "Unidentified", ""])(
      "does not match an unrelated character or named key %s by physical letter",
      (key) => {
        expectNoShortcutResolution({
          event: { key, code: "KeyB", ctrlKey: true },
          context: desktopNonMac,
        });
      },
    );

    it("does not match non-letter bindings by physical key for unsupported letters", () => {
      expectNoShortcutResolution({
        event: { key: "ю", code: "Period", ctrlKey: true },
        context: desktopNonMac,
      });
    });
  });
});

describe("keyboard-shortcut help sections", () => {
  function findRow(sections: ReturnType<typeof buildKeyboardShortcutHelpSections>, id: string) {
    for (const section of sections) {
      const row = section.rows.find((candidate) => candidate.id === id);
      if (row) {
        return row;
      }
    }
    return null;
  }

  const helpCases: HelpSectionCase[] = [
    {
      name: "uses web defaults for workspace and tab jump",
      context: { isMac: true, usesDesktopBindings: false },
      expectedKeys: {
        "new-agent": ["mod", "O"],
        "workspace-tab-new": ["mod", "T"],
        "workspace-jump-index": ["alt", "1-9"],
        "workspace-tab-jump-index": ["alt", "shift", "1-9"],
        "workspace-tab-close-current": ["alt", "shift", "W"],
        "workspace-pane-split-right": ["mod", "\\"],
        "workspace-pane-close": ["mod", "shift", "W"],
        "cycle-agent-mode": ["shift", "Tab"],
        "toggle-model-picker": ["mod", "/"],
        "cycle-effort": ["mod", "shift", "/"],
      },
    },
    {
      name: "uses desktop defaults for workspace and tab jump",
      context: { isMac: true, usesDesktopBindings: true },
      expectedKeys: {
        "new-agent": ["mod", "O"],
        "new-workspace": ["mod", "N"],
        "workspace-tab-new": ["mod", "T"],
        "workspace-jump-index": ["mod", "1-9"],
        "workspace-tab-jump-index": ["mod", "alt", "1-9"],
        "workspace-tab-close-current": ["mod", "W"],
        "workspace-pane-split-right": ["mod", "\\"],
        "workspace-pane-close": ["mod", "shift", "W"],
      },
    },
    {
      name: "uses non-mac desktop defaults for tab jump and close tab",
      context: { isMac: false, usesDesktopBindings: true },
      expectedKeys: {
        "workspace-tab-jump-index": ["alt", "1-9"],
        "workspace-tab-close-current": ["ctrl", "W"],
      },
    },
    {
      name: "uses ctrl+b for the left sidebar and ctrl+period for both sidebars on non-mac",
      context: { isMac: false, usesDesktopBindings: false },
      expectedKeys: {
        "toggle-left-sidebar": ["ctrl", "B"],
        "toggle-both-sidebars": ["ctrl", "."],
      },
    },
  ];

  it.each(helpCases)("$name", ({ context, expectedKeys }) => {
    const sections = buildKeyboardShortcutHelpSections(context);

    for (const [id, keys] of Object.entries(expectedKeys)) {
      expect(findRow(sections, id)?.chord).toEqual([keys]);
    }
  });

  it("returns stable i18n keys for section titles and help rows", () => {
    const sections = buildKeyboardShortcutHelpSections({ isMac: true, usesDesktopBindings: true });
    const projects = sections.find((section) => section.id === "projects");
    const panels = sections.find((section) => section.id === "panels");
    const openProject = findRow(sections, "new-agent");
    const cycleAgentMode = findRow(sections, "cycle-agent-mode");
    const showShortcuts = findRow(sections, "show-shortcuts");

    expect(projects?.titleKey).toBe("settings.shortcuts.sections.projects");
    expect(panels?.titleKey).toBe("settings.shortcuts.sections.panels");
    expect(openProject?.labelKey).toBe("settings.shortcuts.help.openProject");
    expect(openProject?.label).toBe("Open project");
    expect(cycleAgentMode?.labelKey).toBe("settings.shortcuts.help.cycleAgentMode");
    expect(showShortcuts?.noteKey).toBe("settings.shortcuts.helpNotes.showKeyboardShortcuts");
  });

  it("does not expose Enter send behavior as rebindable shortcut rows", () => {
    const sections = buildKeyboardShortcutHelpSections({ isMac: true, usesDesktopBindings: true });

    expect(findRow(sections, "message-input-send")).toBeNull();
    expect(findRow(sections, "message-input-queue")).toBeNull();
    expect(
      getBindingIdForAction("message-input-send", { isMac: true, usesDesktopBindings: true }),
    ).toBeNull();
    expect(
      getBindingIdForAction("message-input-queue", { isMac: true, usesDesktopBindings: true }),
    ).toBeNull();
  });
});

describe("getWorkspaceIndexJumpModifierKey", () => {
  it("uses Alt on web, regardless of OS", () => {
    expect(getWorkspaceIndexJumpModifierKey({ isMac: true, usesDesktopBindings: false })).toBe(
      "Alt",
    );
    expect(getWorkspaceIndexJumpModifierKey({ isMac: false, usesDesktopBindings: false })).toBe(
      "Alt",
    );
  });

  it("uses Cmd (Meta) on desktop Mac, not Control or Alt", () => {
    expect(getWorkspaceIndexJumpModifierKey({ isMac: true, usesDesktopBindings: true })).toBe(
      "Meta",
    );
  });

  it("uses Ctrl on desktop non-Mac, not Meta or Alt", () => {
    expect(getWorkspaceIndexJumpModifierKey({ isMac: false, usesDesktopBindings: true })).toBe(
      "Control",
    );
  });
});

describe("number-group shortcut capture", () => {
  const tabBindingId = "workspace-tab-navigate-index-cmd-alt-digit-mac-desktop";
  it.each([
    { id: tabBindingId, action: "workspace.tab.navigate.index", row: "workspace-tab-jump-index" },
    {
      id: "workspace-navigate-index-cmd-digit-mac",
      action: "workspace.navigate.index",
      row: "workspace-jump-index",
    },
  ])("captures Ctrl+1 as the entire number group for $row", ({ id, action, row }) => {
    const combo = normalizeCapturedShortcutCombo(id, "Ctrl+1");
    expect(combo).toBe("Ctrl+Digit");
    const overrides = { [id]: combo };
    const bindings = buildEffectiveBindings(overrides);
    for (let index = 1; index <= 9; index++) {
      const result = resolveShortcut({
        event: { key: String(index), code: `Digit${index}`, ctrlKey: true },
        context: { isMac: true, usesDesktopBindings: true, focusScope: "message-input" },
        bindings,
      });
      expect(result.match?.action).toBe(action);
      expect(result.match?.payload).toEqual({ index });
    }
    expect(
      resolveShortcutKeysForAction(row, overrides, { isMac: true, usesDesktopBindings: true }),
    ).toEqual([["ctrl", "1-9"]]);
    expect(
      resolveShortcut({
        event: { key: "0", code: "Digit0", ctrlKey: true },
        context: { isMac: true, usesDesktopBindings: true },
        bindings,
      }).match,
    ).toBeNull();
  });
  it("preserves literal numbers for non-index actions and existing nonnumeric combos", () => {
    expect(normalizeCapturedShortcutCombo("show-shortcuts", "Ctrl+1")).toBe("Ctrl+1");
    expect(normalizeCapturedShortcutCombo(tabBindingId, "Ctrl+K")).toBe("Ctrl+K");
    expect(normalizeCapturedShortcutCombo(tabBindingId, "Ctrl+0")).toBe("Ctrl+0");
    expect(normalizeCapturedShortcutCombo(tabBindingId, "Ctrl+9")).toBe("Ctrl+Digit");
  });
});

describe("shortcut capture completion", () => {
  const indexBindings = DEFAULT_BINDINGS.filter((binding) => binding.payload?.type === "index");
  it.each(indexBindings)("requires a final 1–9 number for $id", ({ id }) => {
    for (const combos of [[], ["Ctrl+K"], ["Ctrl+0"], ["Ctrl+Digit", "Ctrl+K"]]) {
      expect(isShortcutCaptureComplete(id, combos)).toBe(false);
    }
    for (let index = 1; index <= 9; index++) {
      const combo = normalizeCapturedShortcutCombo(id, `Ctrl+${index}`);
      expect(isShortcutCaptureComplete(id, [combo])).toBe(true);
      expect(isShortcutCaptureComplete(id, ["Ctrl+K", combo])).toBe(true);
    }
  });
  it("keeps ordinary shortcuts available without a number", () => {
    expect(isShortcutCaptureComplete("show-shortcuts", [])).toBe(false);
    expect(isShortcutCaptureComplete("show-shortcuts", ["Ctrl+K"])).toBe(true);
    expect(isShortcutCaptureComplete("show-shortcuts", ["Ctrl+0"])).toBe(true);
  });
});

it("advertises macOS desktop tab navigation", () => {
  const desktopMac = { isMac: true, usesDesktopBindings: true };
  expect(getDefaultKeysForAction("workspace-tab-prev", desktopMac)).toEqual([
    ["mod", "shift", "["],
  ]);
  expect(getDefaultKeysForAction("workspace-tab-next", desktopMac)).toEqual([
    ["mod", "shift", "]"],
  ]);
});

describe("fast workspace switcher shortcuts", () => {
  it.each([
    { name: "macOS desktop", context: { isMac: true, usesDesktopBindings: true } },
    { name: "non-mac desktop", context: { isMac: false, usesDesktopBindings: true } },
  ])("matches Ctrl+Tab and Ctrl+Shift+Tab across terminal focus on $name", ({ context }) => {
    for (const focusScope of ["other", "terminal", "message-input", "browser"] as const) {
      expectShortcutResolution({
        event: { key: "Tab", code: "Tab", ctrlKey: true },
        context: { ...context, focusScope },
        action: "workspace.switcher.cycle",
        payload: { delta: 1 },
      });
      expectShortcutResolution({
        event: { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true },
        context: { ...context, focusScope },
        action: "workspace.switcher.cycle",
        payload: { delta: -1 },
      });
    }
    expectNoShortcutResolution({
      event: { key: "Tab", code: "Tab", metaKey: true },
      context,
    });
    expectNoShortcutResolution({
      event: { key: "Tab", code: "Tab", altKey: true },
      context,
    });
  });

  it.each([
    { name: "macOS web", context: { isMac: true, usesDesktopBindings: false } },
    { name: "non-mac web", context: { isMac: false, usesDesktopBindings: false } },
  ])("matches Alt+Backquote and Alt+Shift+Backquote on $name", ({ context }) => {
    expectShortcutResolution({
      event: { key: "`", code: "Backquote", altKey: true },
      context: { ...context, focusScope: "terminal" },
      action: "workspace.switcher.cycle",
      payload: { delta: 1 },
    });
    expectShortcutResolution({
      event: { key: "~", code: "Backquote", altKey: true, shiftKey: true },
      context: { ...context, focusScope: "other" },
      action: "workspace.switcher.cycle",
      payload: { delta: -1 },
    });
  });

  it("derives the release-to-commit modifier dynamically from active bindings", () => {
    expect(
      getWorkspaceSwitcherReleaseModifier({
        delta: 1,
        isMac: true,
        usesDesktopBindings: true,
      }),
    ).toBe("Control");
    expect(
      getWorkspaceSwitcherReleaseModifier({
        delta: -1,
        isMac: false,
        usesDesktopBindings: false,
      }),
    ).toBe("Alt");
    expect(
      getWorkspaceSwitcherReleaseModifier({
        delta: 1,
        isMac: true,
        usesDesktopBindings: true,
        bindings: buildEffectiveBindings({
          "workspace-switcher-next-ctrl-tab-desktop": "Cmd+J",
        }),
      }),
    ).toBe("Meta");
    expect(
      getWorkspaceSwitcherReleaseModifier({
        delta: 1,
        isMac: false,
        usesDesktopBindings: true,
        bindings: buildEffectiveBindings({
          "workspace-switcher-next-ctrl-tab-desktop": "F8",
        }),
      }),
    ).toBeNull();
  });

  it("derives the cycle keycap label from the active binding for desktop, web, and rebinds", () => {
    expect(
      getWorkspaceSwitcherCycleKey({
        isMac: true,
        usesDesktopBindings: true,
      }),
    ).toBe("Tab");
    expect(
      getWorkspaceSwitcherCycleKey({
        isMac: false,
        usesDesktopBindings: false,
      }),
    ).toBe("`");
    expect(
      getWorkspaceSwitcherCycleKey({
        isMac: true,
        usesDesktopBindings: true,
        bindings: buildEffectiveBindings({
          "workspace-switcher-next-ctrl-tab-desktop": "Cmd+J",
        }),
      }),
    ).toBe("J");
  });
});

describe("unassigned shortcuts (Paseo #2510)", () => {
  const platform = { isMac: true, usesDesktopBindings: true };

  it("an unassigned binding has an empty chord and shows no keys", () => {
    const bindingId = getBindingIdForAction("toggle-command-center", platform);
    expect(bindingId).not.toBeNull();
    const overrides: ShortcutOverrides = { [bindingId!]: UNASSIGNED_COMBO };
    const effective = buildEffectiveBindings(overrides).find((binding) => binding.id === bindingId);
    expect(effective?.parsedChord).toEqual([]);
    expect(resolveShortcutKeysForAction("toggle-command-center", overrides, platform)).toBeNull();
  });

  it("falls back to the default for a missing or corrupt override", () => {
    const bindingId = getBindingIdForAction("toggle-command-center", platform)!;
    const fallback = resolveShortcutKeysForAction("toggle-command-center", {}, platform);
    expect(fallback).not.toBeNull();
    const corrupt = { [bindingId]: 42 } as unknown as ShortcutOverrides;
    expect(resolveShortcutKeysForAction("toggle-command-center", corrupt, platform)).toEqual(
      fallback,
    );
  });

  it("parses an empty combo as an empty chord", () => {
    expect(parseBindingChord("")).toEqual([]);
  });
});
