# Themes

Theme objects live in `packages/app/src/styles/theme.ts`; `styles/unistyles.ts` registers them.
A fresh install starts on **Gumloop** (`DEFAULT_THEME`). UI and monospace font stacks are the same
in every theme. [design.md](design.md) owns the design rules that apply on top of the tokens.

Every theme renders the same shell (ADR-0084); a theme only changes colours.

| Setting value                                                         | Label in Appearance                               |
| --------------------------------------------------------------------- | ------------------------------------------------- |
| `gumloop`                                                             | Gumloop                                           |
| `gumloopDark`                                                         | Gumloop Dark                                      |
| `light`, `dark`, `zinc`, `midnight`, `claude`, `ghostty`, `pureBlack` | Light, Dark, Zinc, Midnight, Claude, Ghostty, ... |
| `auto`                                                                | System (Light or Dark by system appearance)       |
| `plugin`                                                              | The selected plugin theme                         |

Gumloop Dark is its own choice; System never selects it. Gumloop keeps its own syntax and terminal
palettes: `applyAppearance` skips the syntax-theme setting for both Gumloop keys, and Appearance
shows the syntax row as fixed.

## Stored values

`normalizeAppSettings` in `packages/app/src/hooks/use-settings/storage.ts` rewrites the theme once on
load:

- `clickup` becomes `gumloop` and `clickupDark` becomes `gumloopDark` (`COMPAT(gumloopTheme)`).
- Settings written before `defaultThemeVersion` 2 with `auto` or no theme move to `gumloop`. Choosing
  System afterwards keeps System.

A selected plugin theme whose plugin is gone falls back to Gumloop
(`packages/app/src/screens/settings/appearance/theme-target.ts`).

## Shell

There is one shell, in `components/gumloop-shell/`, for every theme. Until v0.12.10 the Paseo
themes brought back a classic shell (rail, long plugin list, a footer with only Usage); users read
that as a different product, so it was removed. Never branch on the theme to change layout.
`useGumloopDesktopShell()` in `use-gumloop-chrome.ts` only separates desktop from phone.
`shell-i18n-keys.test.ts` fails when shell code passes `t()` a key that does not exist, which is
how `bots.title` reached the sidebar as raw text.

### Desktop

One 324px sidebar (`sidebar.tsx`) holds all app navigation.

- **Header, fixed:** logo, Command Center search, collapse button; the host switcher; **New agent**.
- **Middle, scrolls:** the root destinations Home, History, Schedules, Skills, Bots, Market, Usage,
  Insights; a **Tools** group with every other built-in and installed plugin destination; **Projects**
  (the workspace list).
- **Footer, fixed:** the usage row, the connection card (Direct, Tailscale, or Relay), and the account
  row with Pair device, Settings, Notifications, and More as 32px icon buttons (`account-button.tsx`).

The right inspector (the explorer pane) opens at 525px and resizes from its left edge like Paseo's
explorer sidebar: the split `ResizeHandle`, at least 240px, and 360px always left for the workspace
body (`components/explorer-sidebar-layout.ts`). Each client remembers its width (`inspectorWidth` in
the panel store). A fixed width left browser tabs there too narrow to use.

Destinations come from `useAppNavItems` and the plugin registries, so a plugin turned on or off on the
host adds or removes its entry without a reload. A destination only shows while its plugin is
enabled. Tools and Projects start open, and their folds persist per device (`sidebar-state.ts`). Keep
Tools open by default: up to v0.10.0 it folded itself past six entries and users never found Docker,
Data or Jira. The persisted state is versioned, so a fold saved by v0.10.0 is dropped once on upgrade.

Opening a workspace, Settings, or a built-in destination with a left panel drills the sidebar in:

| Route        | Drill-in panel                                                                              |
| ------------ | ------------------------------------------------------------------------------------------- |
| Workspace    | `workspace-sidebar.tsx`: Agents, Terminals, Files, Changes, then Recents                    |
| Settings     | The settings list, portalled in through `GUMLOOP_PANEL_HOST`                                |
| Plugin route | `BuiltinLeftPanel` from the built-in plugin host ([builtin-plugins.md](builtin-plugins.md)) |

The back arrow returns to root navigation without leaving the current page. The switcher next to the
title jumps to another item of the same kind.

A plugin sidebar view (`packages/app/src/plugins/sidebar-view/`) replaces only the middle region at
the root level. Settings → Sidebar selects it per device; a failed view offers recovery.

The collapse button and ⌘\ / Ctrl+\ (`use-sidebar-shortcut.web.ts`) hide the sidebar completely; the
panel store remembers the choice.

### Compact

There is no tab bar. The same `GumloopSidebar` opens as a drawer (`drawer.tsx`), `min(324, 85%)` of
the window wide. `compact-header.tsx` shows the menu button, a left-aligned title, and one action.
That top bar is the page's only title row: under it `<PageHeader>` drops its own title and keeps the
description, secondary actions and tabs. A page's `primaryAction` ("Add memory") becomes the top
bar's right button in place of the generic `+`. In a workspace the focused workspace portals two
things into the top bar: its `⋯` menu (`GUMLOOP_COMPACT_ACTIONS_HOST`) and its tab switcher as the
title (`GUMLOOP_COMPACT_TITLE_HOST`, `screens/workspace/compact-workspace-header/`). The title keeps
the workspace name, names the active tab under it, shows a chevron when there is more than one tab,
and opens the list of the workspace's tabs with New agent and New terminal. Phones have no tab row
under the top bar; only a compact desktop window with one pane keeps that row. Page bodies keep their own 16 px side padding,
because `useGumloopPageGutterStyle()` is `null` on phones. Panes, files, and subagents open on the shared sheet stack; the explorer opens full screen through
`GUMLOOP_INSPECTOR_HOST`. Motion and visibility belong to the mobile panel model in
[mobile-panels.md](mobile-panels.md).

### Composer

`GumloopComposerFrame` (`composer-frame.tsx`) draws a 2px gradient border from
`chrome.composerGradient` with the SVG painter in `gradient-fill.tsx`. The frame is decoration only;
the composer owns editing, queueing, and submission.

## Shell tokens

`theme.chrome` (`ShellChrome` in `theme.ts`) holds the shell tokens shared controls read: the
primary button fill, outline buttons, cards, switch geometry, title and row weights, the composer
and send gradients. `shellChrome()` builds it for every theme: geometry and weights are Gumloop's,
colours come from the theme's palette. Every theme carries the full set because Unistyles web
compiles style factories against CSS variables; see
[unistyles.md](unistyles.md#never-branch-on-theme-values-inside-stylesheetcreate-web).

The shell reads Gumloop's colour token names (`surfaceSidebar`, `selectedRow`, `accentPink`, …). A
Paseo palette without its own value for one takes it from the token listed in
`PASEO_SHELL_TOKEN_SOURCES` (`selectedRow` from `surface3`, `accentPink` from `accent`);
`theme-shell-tokens.test.ts` checks every Paseo theme against that table.

Rows and chips that sit on `surface0` use `surfaceHover` and `surfaceSelected`, not `surface1` or
`surface2`; inputs step to `borderFocus` on focus. Paseo palettes derive all three from contrast
steps (`derivePageSurfaceStates`, `deriveBorderFocus` in `derive-colors.ts`). Gumloop themes keep
their own scale: Gumloop Light takes `surface2`/`surface3`, because its `surface1` (`#FFFFFF`) does
not show on its `surface0` (`#FCFCFC`); Gumloop Dark takes `surface1`/`surface2`, which it already
used. Only `borderFocus` is derived for Gumloop. `theme-page-states.test.ts` pins both.

`ShellChrome` still declares rail, top bar, tab bar, search, and hero-glow tokens that nothing reads.
They are left over from the removed shell. Do not build on them.

Plugin themes derive hover, selected, neutral fill, and quiet text roles from contrast ratios
(`packages/app/src/styles/derive-colors.ts`); a contribution can override them. Gumloop's measured
surfaces are set explicitly.
