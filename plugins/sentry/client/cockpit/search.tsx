import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { Theme } from "../../../../packages/app/src/plugins/builtin/host-api";
import { applyCompletion, completionAt, suggestionsFor } from "./model";
import { SearchField } from "./ui";

function Suggestion({
  label,
  kind,
  onPick,
}: {
  label: string;
  kind: "key" | "value";
  onPick: (label: string) => void;
}) {
  const pick = useCallback(() => onPick(label), [label, onPick]);
  return (
    <Pressable
      onPress={pick}
      style={styles.suggestion}
      accessibilityRole="button"
      testID={`sentry-suggest-${label}`}
    >
      <Text style={kind === "key" ? styles.suggestionKey : styles.suggestionValue}>
        {kind === "key" ? `${label}:` : label}
      </Text>
    </Pressable>
  );
}

/**
 * Sentry's issue search: free text plus `key:value` filters, with the key list and known values
 * offered under the field as you type. Enter runs it; the tab's own filter shows in front.
 */
export function IssueSearchBar({
  value,
  onSubmit,
  compact,
  prefix,
  placeholder,
  extraKeys,
  testID = "sentry-issue-search",
}: {
  value: string;
  onSubmit: (text: string) => void;
  compact: boolean;
  prefix?: string;
  placeholder?: string;
  extraKeys?: readonly string[];
  testID?: string;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => setText(value), [value]);
  const completion = useMemo(() => completionAt(text), [text]);
  const suggestions = useMemo(
    () => (focused ? suggestionsFor(completion, extraKeys) : []),
    [completion, extraKeys, focused],
  );
  const pick = useCallback(
    (choice: string) => {
      if (completion) setText(applyCompletion(text, completion, choice));
    },
    [completion, text],
  );
  const submit = useCallback(() => onSubmit(text), [onSubmit, text]);
  const focus = useCallback(() => setFocused(true), []);
  // Leave time for a suggestion press to land before the list closes.
  const blur = useCallback(() => setTimeout(() => setFocused(false), 150), []);
  return (
    <View style={styles.root}>
      <View style={styles.fieldRow}>
        {prefix && !compact ? (
          <View style={styles.prefix}>
            <Text style={styles.prefixText} numberOfLines={1}>
              {prefix}
            </Text>
          </View>
        ) : null}
        <SearchField
          value={text}
          onChangeText={setText}
          onSubmit={submit}
          onFocus={focus}
          onBlur={blur}
          placeholder={placeholder ?? t("sentryCockpit.issues.searchPlaceholder")}
          compact={compact}
          mono
          testID={testID}
        />
      </View>
      {suggestions.length > 0 ? (
        <View style={styles.menu} testID="sentry-search-suggestions">
          <Text style={styles.menuTitle}>
            {completion?.kind === "value"
              ? t("sentryCockpit.search.values", { key: completion.key })
              : t("sentryCockpit.search.keys")}
          </Text>
          {suggestions.map((label) => (
            <Suggestion key={label} label={label} kind={completion?.kind ?? "key"} onPick={pick} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minWidth: 0, zIndex: 10 },
  fieldRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  prefix: {
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: theme.colors.surface2,
    maxWidth: 240,
  },
  prefixText: {
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  menu: {
    position: "absolute",
    top: 40,
    left: 0,
    right: 0,
    maxHeight: 320,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    overflow: "hidden",
    ...theme.shadow.lg,
  },
  menuTitle: {
    fontSize: 11,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    textTransform: "uppercase",
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  suggestion: { paddingHorizontal: 12, paddingVertical: 6 },
  suggestionKey: {
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  suggestionValue: {
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
}));
