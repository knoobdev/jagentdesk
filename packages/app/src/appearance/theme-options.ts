import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAppSettings } from "@/hooks/use-settings";
import {
  rememberPluginThemeHost,
  usePluginThemeCatalog,
  type PluginThemeOption,
} from "@/plugins/themes";
import { PLUGIN_THEME_PREFERENCE } from "@/styles/theme";
import {
  resolveThemeCatalog,
  type BuiltInThemePreference,
  type ThemeCatalogOption,
} from "./theme-catalog";

export type { BuiltInThemePreference, ThemeCatalogOption };

/** Every selectable theme, built-in and plugin, with its selection callback (Paseo #12215). */
export function useThemeOptions(): readonly ThemeCatalogOption[] {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const pluginThemes = usePluginThemeCatalog();

  const onSelectBuiltIn = useCallback(
    (theme: BuiltInThemePreference) => {
      void updateSettings({ theme });
    },
    [updateSettings],
  );
  const onSelectPlugin = useCallback(
    (option: PluginThemeOption) => {
      rememberPluginThemeHost(option);
      void updateSettings({ theme: PLUGIN_THEME_PREFERENCE, pluginThemeId: option.id });
    },
    [updateSettings],
  );
  const labelForBuiltIn = useCallback(
    (name: BuiltInThemePreference) => t(`settings.appearance.theme.options.${name}`),
    [t],
  );

  return useMemo(
    () =>
      resolveThemeCatalog({
        theme: settings.theme,
        pluginThemeId: settings.pluginThemeId ?? null,
        pluginThemes,
        labelForBuiltIn,
        onSelectBuiltIn,
        onSelectPlugin,
      }),
    [
      labelForBuiltIn,
      onSelectBuiltIn,
      onSelectPlugin,
      pluginThemes,
      settings.pluginThemeId,
      settings.theme,
    ],
  );
}
