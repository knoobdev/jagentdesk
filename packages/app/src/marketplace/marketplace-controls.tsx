import { gumloopChipStyles } from "@/components/gumloop-shell/list-styles";
import { useCallback, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { AdaptiveTextInput } from "@/components/adaptive-modal-sheet";
import type { Theme } from "@/styles/theme";
import { MARKETPLACE_CATEGORIES, type MarketplaceSort } from "@/marketplace/catalog";

const SORT_OPTIONS: MarketplaceSort[] = [
  "popular",
  "recentlyAdded",
  "recentlyReleased",
  "alphabetical",
];

interface ChipProps {
  value: string;
  label: string;
  active: boolean;
  onToggle: (value: string) => void;
}

// Gumloop chips (lavender when selected) serve both the category chips and the sort pills.
function chipStyle(active: boolean) {
  return active ? gumloopChipStyles.chipActive : gumloopChipStyles.chip;
}
function chipTextStyle(active: boolean) {
  return active ? gumloopChipStyles.textActive : gumloopChipStyles.text;
}

function FilterChip({ value, label, active, onToggle }: ChipProps) {
  const handlePress = useCallback(() => onToggle(value), [onToggle, value]);
  const state = useMemo(() => ({ selected: active }), [active]);
  return (
    <Pressable
      onPress={handlePress}
      style={chipStyle(active)}
      accessibilityRole="button"
      accessibilityState={state}
    >
      <Text style={chipTextStyle(active)}>{label}</Text>
    </Pressable>
  );
}

interface SortOptionProps {
  value: MarketplaceSort;
  label: string;
  active: boolean;
  onSelect: (value: MarketplaceSort) => void;
}

function SortOption({ value, label, active, onSelect }: SortOptionProps) {
  const handlePress = useCallback(() => onSelect(value), [onSelect, value]);
  const state = useMemo(() => ({ selected: active }), [active]);
  return (
    <Pressable
      onPress={handlePress}
      style={chipStyle(active)}
      accessibilityRole="button"
      accessibilityState={state}
    >
      <Text style={chipTextStyle(active)}>{label}</Text>
    </Pressable>
  );
}

export interface MarketplaceControlsProps {
  search: string;
  searchResetKey: number;
  onSearchChange: (value: string) => void;
  sort: MarketplaceSort;
  onSortChange: (value: MarketplaceSort) => void;
  selectedCategories: string[];
  onToggleCategory: (value: string) => void;
  platforms: string[];
  selectedPlatforms: string[];
  onTogglePlatform: (value: string) => void;
  onClearFilters: () => void;
  resultCount: number;
}

export function MarketplaceControls({
  search,
  searchResetKey,
  onSearchChange,
  sort,
  onSortChange,
  selectedCategories,
  onToggleCategory,
  platforms,
  selectedPlatforms,
  onTogglePlatform,
  onClearFilters,
  resultCount,
}: MarketplaceControlsProps) {
  const { t } = useTranslation();
  const sortLabels = useMemo<Record<MarketplaceSort, string>>(
    () => ({
      popular: t("marketplace.sort.popular"),
      recentlyAdded: t("marketplace.sort.recentlyAdded"),
      recentlyReleased: t("marketplace.sort.recentlyReleased"),
      alphabetical: t("marketplace.sort.alphabetical"),
    }),
    [t],
  );
  const hasFilters = selectedCategories.length > 0 || selectedPlatforms.length > 0;

  return (
    <View style={styles.container}>
      <AdaptiveTextInput
        style={styles.search}
        initialValue={search}
        resetKey={`marketplace-search-${searchResetKey}`}
        onChangeText={onSearchChange}
        placeholder={t("marketplace.search.placeholder")}
        autoCapitalize="none"
        autoCorrect={false}
      />

      <View style={styles.sortRow}>
        {SORT_OPTIONS.map((option) => (
          <SortOption
            key={option}
            value={option}
            label={sortLabels[option]}
            active={sort === option}
            onSelect={onSortChange}
          />
        ))}
      </View>

      <Text style={styles.groupLabel}>{t("marketplace.filters.categories")}</Text>
      <View style={styles.chips}>
        {MARKETPLACE_CATEGORIES.map((category) => (
          <FilterChip
            key={category}
            value={category}
            label={category}
            active={selectedCategories.includes(category)}
            onToggle={onToggleCategory}
          />
        ))}
      </View>

      {platforms.length > 0 ? (
        <>
          <Text style={styles.groupLabel}>{t("marketplace.filters.platforms")}</Text>
          <View style={styles.chips}>
            {platforms.map((platform) => (
              <FilterChip
                key={platform}
                value={platform}
                label={platform}
                active={selectedPlatforms.includes(platform)}
                onToggle={onTogglePlatform}
              />
            ))}
          </View>
        </>
      ) : null}

      <View style={styles.footerRow}>
        <Text style={styles.count}>
          {t("marketplace.filters.resultCount", { count: resultCount })}
        </Text>
        {hasFilters ? (
          <Pressable onPress={onClearFilters} accessibilityRole="button">
            <Text style={styles.clear}>{t("marketplace.filters.clear")}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  container: { gap: theme.spacing[2] },
  search: {
    backgroundColor: theme.colors.surface1,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.md,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
    // Kill the browser's accent focus ring on web (the shared AdaptiveTextInput
    // paints `outlineColor: accent`; this caller style lands after it). No accent
    // border/background on focus — the resting border is the only affordance.
    outlineWidth: 0,
    outlineColor: "transparent",
  },
  sortRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  groupLabel: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[1],
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[1.5] },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: theme.spacing[1],
  },
  count: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  clear: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.accent,
  },
}));
