# Keyboard shortcuts

A shortcut is two registrations. An action in the action registry (`@/actions`) is something the app can run. A binding in the keybinding registry (`@/keyboard`) connects keys to an action. `@/keyboard` imports `@/actions`; `@/actions` knows nothing about keys. The design is Paseo's (#12122); this doc names where JAgentDesk differs.

JAgentDesk's own actions and default bindings are in [`core-actions/internal/actions.ts`](../packages/app/src/core-actions/internal/actions.ts) and [`bindings.ts`](../packages/app/src/core-actions/internal/bindings.ts). `CoreActionsProvider` registers them at app start, so Settings, badges and Command Center see every core shortcut before any surface mounts. Add a shortcut by adding a binding; add platform support through a key source.

## Actions and handlers

An action id such as `jagentdesk/workspace.tab.next` is the only key for dispatch, badges (`useShortcutKeys`, `Shortcut`), Command Center rows and Settings rows.

A mounted surface supplies behavior with `useActionHandler(actionId, handler, { enabled, scope })`. Dispatch tries handlers in active action scopes innermost first, then unscoped handlers while no overlay covers the app, with the earliest registration first among equals. When every handler declines, the action's own `run` handles it. The app shell supplies `run` for the core actions no screen owns (`APP_SHELL_ACTION_IDS` in [`app-shell-runs.ts`](../packages/app/src/core-actions/internal/app-shell-runs.ts)). Every other core action has no `run`, so it runs only while a surface handles it. Do not give such an action a declining `run`: an action with a `run` counts as available, and its chords then reserve a first step that another shortcut needs.

A handler declines only by returning `{ handled: false }` synchronously. Any other return, including a promise, counts as handled. Say which handler wins with `enabled` and scopes, not with mount order.

Finite variants are separate actions: `workspace.tab.next` and `workspace.tab.previous`, one action per `message-input.*` operation. Only a binding declared with `Digit` supplies data, as `index`. It keeps supplying the pressed digit when an override narrows it to one digit, because Settings saved captured digits literally before it captured number groups.

## Action scopes

A surface that shadows a shortcut while it is active creates a scope with `useActionScope(name, { active })`, and passes it to its handlers as `scope` or wraps its children in `<ActionScope activation>`. The innermost active scope wins. There are no priorities.

The composer activates `jagentdesk/composer` while it takes input, and the New workspace screen activates `jagentdesk/new-workspace` while it is focused, so Shift+Tab there reaches its own composer and never the mode control of a backgrounded agent composer.

Scopes order by activation, so they cannot tell which of two active surfaces the user is in. Say that with `enabled`:

- Several composers can be active at once, such as the main pane's and an Explorer dock agent tab's. Composer handlers register through `useComposerKeyboardActions` ([`composer/keyboard-scope.tsx`](../packages/app/src/composer/keyboard-scope.tsx)), which enables only the composer whose input had focus last. A blur, such as a click on the timeline, keeps that composer; deactivating or unmounting it releases the keys. Until an active composer's input has had focus, the innermost composer wins.
- Desktop Settings covers the workspace, which stays mounted beneath it. Composers go inactive while `useSettingsCoversWorkspace()` holds, so Escape reaches Settings' handler and closes Settings. Compact Settings covers nothing, and Escape there still interrupts the agent.

An overlay that holds the keyboard, such as a dialog, a menu or the Command Center, covers the app while it is open. `useOverlayRegistration` makes the cover when the overlay takes focus (`manageFocus`, on by default) and returns it as `actionScope` next to `ref`. Wrap the overlay's content in `<ActionScope activation={actionScope}>`. While the overlay is the latest cover, it hides every activation not inside it and every handler mounted in no scope. An action's `run` stays available. A registration that only claims keys, such as the device-pairing code check or the hover card, passes `manageFocus: false` and covers nothing. An overlay opened with a shortcut closes with the same shortcut only through a handler inside its cover, such as `KeyboardToggleClose` in the model picker, because the cover hides the trigger's handler.

A Command Center row runs its action for the screen beneath the Command Center: it calls `canDispatch` and `dispatch` with `{ beneath: "jagentdesk/command-center" }`. The list is built for each opening, so it shows only rows that a handler on that screen or the action's `run` can take.

A handler is bound to one activation, not to a scope name. Two panes that show the same surface activate the same name separately, and a handler in one pane never runs for the other.

An action scope is different from the focus scope in a binding's `when` clause. Action scopes come from mounted surfaces; the focus scope comes from the focused input (message input, terminal, other text field, Command Center).

## Bindings

A binding has an id, an action id, a combo and a `when` clause. User overrides are keyed by binding id, so never rename a shipped id, even when its combo changes.

JAgentDesk's binding list differs from Paseo's:

- `when: { destructive: true }` ([`keyboard/internal/when.ts`](../packages/app/src/keyboard/internal/when.ts)) keeps a binding from firing while a text field or the terminal has focus, whatever combo the user rebinds it to. Workspace archive and Close pane carry it; Cmd/Ctrl+Shift+Backspace is also a text-editing chord.
- Cmd/Ctrl+T opens a new agent tab (`jagentdesk/workspace.tab.new`). JAgentDesk has no New-tab launcher, so Paseo's `tab.menu.open` and `workspace.tab.target.*` actions are not registered.
- Settings → Shortcuts keeps JAgentDesk's sections (navigation, tabs and panes, projects, panels, agent input) and labels ([`core-actions/internal/sections.ts`](../packages/app/src/core-actions/internal/sections.ts)).
- Toggle both sidebars runs the desktop shell's own toggle, which also handles the focused file explorer.

Among bindings that match the same key in the same context, a user-set binding wins over a default, then the earliest registered wins. If its action declines, the registry tries the next matching binding. A chord's first step is reserved only while the chord's action can run, and a key continues a chord only when the chord ranks ahead of every runnable binding that the key completes.

Settings → Shortcuts asks the registry about every captured combo with `checkCapture`. A combo that can never fire for that binding is refused with a reason: an unmodified or Shift-only printable key on a binding whose `when` holds only while typing. A combo that shares a key press with another binding is saved and shown on both rows as "Also used by …", and the user-set binding runs. The shipped defaults share no key press; `core-bindings.test.ts` pins that, so a fresh install shows no warning.

Badges show the first assigned binding for the platform (`displayKeysFor`). Command Center row badges read the same registry, so a rebinding or an unassigned shortcut shows there at once.

A surface that reads keys itself while it holds the keyboard, such as the workspace switcher HUD, matches them with `createChordMatcher`. A binding whose action finishes when its modifier is released, such as Ctrl+Tab in the switcher, sets `holdRelease`; the Electron browser pane forwards that key-up.

Tests that drive real keys through the real table use `createRecordingCoreRegistries` or `createRegistriesRoot` from `@/core-actions/testing`.

## Plugin actions

Plugins register actions and bindings through the same two registries with `addAction`, `addKeybinding`, `useActionScope`, `useActionHandler`, `Shortcut`, and `action` on Command Center items. [`plugins/shortcuts/`](../packages/app/src/plugins/shortcuts/index.ts) connects each installation's contributions.

- Ids are namespaced: the plugin's `open` is the action `plugin-<pluginId>/open`, its binding ids are `plugin-<pluginId>/<id>`, and its scopes are `plugin-<pluginId>/<name>`. Overrides key off these ids, so the user's rebinding survives reinstalls and reloads.
- A plugin installed on several hosts adds the same action once per host; the registry keeps one action whose owners are the host ids. `pluginActionOwnerOrder`, passed to `CoreActionsProvider`, picks the host: a global action runs on the host of the screen the user is on, else the host the user last picked for the plugin's screens (`pluginScreensHostKey`), else the first online host. A workspace or agent action runs only on the active host. Offline hosts never run.
- Each run gets its own plugin runtime, disposed when the run settles, so a plugin action has the same `jagentdesk`, RPC and navigation capabilities as a Command Center item.
- Every plugin screen, panel and popover activates `jagentdesk/plugin-surface`. A plugin handler without `scope` belongs to that activation.
- Plugin titles are localized when the plugin registers them, like every other plugin contribution.
- Core actions and bindings register before any plugin, so a core default binding is tried before a plugin binding on the same key.
- Settings → Shortcuts and the shortcuts dialog add one section per plugin, titled with its name. The example is `plugin-examples/shortcuts`.

## Key sources

Routing runs whenever the app mounts its key sources, independently of layout. Use `useHardwareKeyboardPresent()` for hints and the Shortcuts settings section.

iOS reads hardware keys from the window press stream, which reaches JavaScript after the focused text control has handled the press, so `preventDefault` cannot stop a key from typing. Keys a text control would type are claimed up front as `UIKeyCommand`s ([`sources/ios-claims.ts`](../packages/app/src/keyboard/internal/sources/ios-claims.ts)): composer Return, the top overlay's Enter and arrows, and the Shift or Option shortcuts active in the current focus scope. Cmd and Ctrl combos are never claimed. Never register Backspace. Changes to the native module need a native rebuild.

## Keys shared with text editing

A binding on a key the platform already uses for editing, such as Cmd/Ctrl+Z for workspace archive undo, declares `when: { editable: false }`, and its handler is `enabled` only while it has work. A disabled or declining handler leaves the key unhandled, so the pipeline skips `preventDefault` and the platform's own undo runs.
