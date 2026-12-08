import type { CommandCenterContribution, CommandCenterIcon } from "./contributions";
import { COMMAND_CENTER_THEMES_SUBLIST_ID } from "./sublist";

export interface ThemeCommandCenterOption {
  key: string;
  id: string;
  label: string;
  keywords: readonly string[];
  icon?: CommandCenterIcon;
  selected: boolean;
  select(): void;
}

export interface ThemeCommandCenterSource {
  labels: {
    section: string;
    changeTheme: string;
    placeholder: string;
    themeKeyword: string;
    searchKeywords: string;
  };
  icon?: CommandCenterIcon;
  options: readonly ThemeCommandCenterOption[];
}

export function buildThemeSublistContribution(
  source: ThemeCommandCenterSource,
): CommandCenterContribution {
  const activeOption = source.options.find((option) => option.selected);
  const items: CommandCenterContribution[] = source.options.map((option, rank) => ({
    id: `themes:${option.key}`,
    group: "themes",
    groupRank: 0,
    rank,
    keywords: option.keywords,
    visibility: "always",
    run: () => option.select(),
    presentation: {
      kind: "choice",
      path: [option.label],
      icon: option.icon,
      selected: option.selected,
      testId: `command-center-theme-${option.id}`,
    },
  }));

  return {
    id: "change-theme",
    group: "actions",
    groupRank: 0,
    rank: 6.5,
    keywords: [source.labels.themeKeyword, source.labels.searchKeywords],
    visibility: "always",
    presentation: {
      kind: "action",
      title: source.labels.changeTheme,
      value: activeOption?.label,
      sectionTitle: source.labels.section,
      icon: source.icon,
      testId: "command-center-change-theme",
    },
    sublist: {
      kind: "items",
      id: COMMAND_CENTER_THEMES_SUBLIST_ID,
      title: source.labels.changeTheme,
      placeholder: source.labels.placeholder,
      items,
    },
  };
}
