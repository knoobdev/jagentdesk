import type { PluginThemeOption } from "@/plugins/themes";
import {
  PLUGIN_THEME_PREFERENCE,
  THEME_SWATCHES,
  THEME_TO_UNISTYLES,
  type ThemeName,
} from "@/styles/theme";

export type BuiltInThemePreference = ThemeName | "auto";

/** Settings → Appearance lists these first, then the dark variants. */
export const PRIMARY_THEMES: readonly BuiltInThemePreference[] = [
  "gumloop",
  "light",
  "dark",
  "auto",
];
export const DARK_VARIANT_THEMES: readonly BuiltInThemePreference[] = [
  "gumloopDark",
  "zinc",
  "midnight",
  "claude",
  "ghostty",
  "pureBlack",
];

const ORDERED_BUILT_IN_THEMES = [...PRIMARY_THEMES, ...DARK_VARIANT_THEMES];

// A saved plugin theme that is no longer installed renders the default theme.
const FALLBACK_THEME_PREFERENCE: BuiltInThemePreference = "gumloop";

const LIGHT_UNISTYLES_THEMES = new Set<string>(["light", "gumloopLight"]);

export interface ThemeCatalogOption {
  key: string;
  id: string;
  label: string;
  swatch: string | null;
  colorScheme: "light" | "dark" | null;
  selected: boolean;
  select: () => void;
}

export interface ResolveThemeCatalogInput {
  theme: BuiltInThemePreference | typeof PLUGIN_THEME_PREFERENCE;
  pluginThemeId: string | null;
  pluginThemes: readonly PluginThemeOption[];
  labelForBuiltIn: (name: BuiltInThemePreference) => string;
  onSelectBuiltIn: (name: BuiltInThemePreference) => void;
  onSelectPlugin: (option: PluginThemeOption) => void;
}

function colorSchemeFor(name: BuiltInThemePreference): "light" | "dark" | null {
  if (name === "auto") return null;
  return LIGHT_UNISTYLES_THEMES.has(THEME_TO_UNISTYLES[name]) ? "light" : "dark";
}

/**
 * Theme ordering, the fallback when a saved plugin theme disappears, the active theme and the
 * selection callbacks, in one place (Paseo #12215). The Command Center theme sub-list reads it.
 */
export function resolveThemeCatalog(input: ResolveThemeCatalogInput): ThemeCatalogOption[] {
  const selectedPluginTheme =
    input.theme === PLUGIN_THEME_PREFERENCE
      ? (input.pluginThemes.find((option) => option.id === input.pluginThemeId) ?? null)
      : null;
  const builtInValue =
    input.theme === PLUGIN_THEME_PREFERENCE ? FALLBACK_THEME_PREFERENCE : input.theme;

  const builtIn: ThemeCatalogOption[] = ORDERED_BUILT_IN_THEMES.map((name) => ({
    key: `built-in:${name}`,
    id: name,
    label: input.labelForBuiltIn(name),
    swatch: name === "auto" ? null : THEME_SWATCHES[name],
    colorScheme: colorSchemeFor(name),
    selected: selectedPluginTheme === null && builtInValue === name,
    select: () => input.onSelectBuiltIn(name),
  }));

  const contributed: ThemeCatalogOption[] = input.pluginThemes.map((option) => ({
    key: `plugin:${option.id}`,
    id: option.id,
    label: option.name,
    swatch: option.swatch,
    colorScheme: option.theme.colorScheme,
    selected: selectedPluginTheme?.id === option.id,
    select: () => input.onSelectPlugin(option),
  }));

  return [...builtIn, ...contributed];
}
