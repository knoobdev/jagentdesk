import { memo, useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import * as Clipboard from "expo-clipboard";
import { ChevronDown, ChevronRight, Eye } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { BlockCopyButton } from "@/components/markdown/block-copy-button";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { syntaxTokenStyleFor } from "@/styles/syntax-token-styles";
import { LongTextList, type LongTextRow } from "@/components/long-text/list";
import { isLongText, needsBlocks, splitIntoBlocks } from "@/components/long-text/split";
import { ICON_SIZE } from "@/styles/theme";
import { highlightToKeyedLines, type KeyedLine } from "@/utils/highlight-cache";
import { formatReadTime } from "./format";
import { PROVIDER_TAB_ID, scriptLanguage, type LastRead, type OutputTab } from "./sources";
import type { ScriptSource } from "./sources";

const ThemedChevronRight = withUnistyles(ChevronRight, mutedIconColorMapping);
const ThemedChevronDown = withUnistyles(ChevronDown, mutedIconColorMapping);
const ThemedEye = withUnistyles(Eye, mutedIconColorMapping);

/** The script stays short in the popover; the page scrolls in the sheet. */
const SCRIPT_MAX_HEIGHT = 240;

/**
 * "Output · t.log · err.log": the provider's output and each redirect file (ADR-0064), in the
 * place of the "Output" heading.
 */
export function OutputSourceTabs({
  tabs,
  selected,
  onSelect,
}: {
  tabs: readonly OutputTab[];
  selected: string;
  onSelect: (id: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.tabsScroll}
      contentContainerStyle={styles.tabs}
      accessibilityRole="tablist"
      testID="background-work-output-tabs"
    >
      {tabs.map((tab) => (
        <SourceTab
          key={tab.id}
          id={tab.id}
          label={tabLabel(t, tab)}
          selected={tab.id === selected}
          onSelect={onSelect}
        />
      ))}
    </ScrollView>
  );
}

function tabLabel(t: ReturnType<typeof useTranslation>["t"], tab: OutputTab): string {
  if (tab.kind === "provider") return t("message.backgroundWork.detail.output");
  if (tab.kind === "activity") return t("message.backgroundWork.activity.tab");
  if (tab.kind === "progress") return t("progress.title");
  return tab.label;
}

function SourceTab({
  id,
  label,
  selected,
  onSelect,
}: {
  id: string;
  label: string;
  selected: boolean;
  onSelect: (id: string) => void;
}): ReactElement {
  const press = useCallback(() => onSelect(id), [id, onSelect]);
  const testKey = id === PROVIDER_TAB_ID ? "provider" : id.replace(/[^a-z0-9]+/gi, "-");
  const state = useMemo(() => ({ selected }), [selected]);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="tab"
      accessibilityState={state}
      style={selected ? selectedTabStyle : tabStyle}
      testID={`background-work-output-tab-${testKey}`}
    >
      <Text style={selected ? styles.tabLabelSelected : styles.tabLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * "Read by the agent 2 minutes ago" with "Show what it read" (ADR-0064 §3). What it read opens
 * as {@link LastReadLayer} over the output box, so the box keeps its height in the popover.
 */
export function ReadByAgentStrip({
  lastRead,
  open,
  onToggle,
}: {
  lastRead: LastRead;
  open: boolean;
  onToggle: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const time = formatReadTime(lastRead.at, t);
  const state = useMemo(() => ({ expanded: open }), [open]);
  return (
    <View style={styles.readStrip} testID="background-work-read-by-agent">
      <ThemedEye size={ICON_SIZE.xs} />
      <Text style={styles.readText} numberOfLines={1}>
        {t("message.backgroundWork.detail.readByAgent", { time })}
      </Text>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={state}
        style={linkStyle}
        testID="background-work-read-by-agent-toggle"
      >
        <Text style={styles.link}>
          {open
            ? t("message.backgroundWork.detail.hideWhatItRead")
            : t("message.backgroundWork.detail.showWhatItRead")}
        </Text>
      </Pressable>
    </View>
  );
}

/** What the agent read, filling the output box above the live output. */
export function LastReadLayer({ lastRead }: { lastRead: LastRead }): ReactElement {
  const { t } = useTranslation();
  const copy = useCallback(() => Clipboard.setStringAsync(lastRead.content), [lastRead.content]);
  const longRows = useMemo(
    () => withNote(longTextRows(lastRead.content), lastRead.truncated),
    [lastRead.content, lastRead.truncated],
  );
  return (
    <View style={styles.readLayer} testID="background-work-read-by-agent-content">
      {longRows ? (
        <LongTextList
          nested
          rows={longRows}
          style={styles.fill}
          contentContainerStyle={styles.readLayerContent}
        />
      ) : (
        <ScrollView style={styles.fill} contentContainerStyle={styles.readLayerContent}>
          <Text style={styles.mono} selectable dataSet={CODE_SURFACE_DATASET}>
            {lastRead.content || " "}
          </Text>
          {lastRead.truncated ? <TruncatedNote /> : null}
        </ScrollView>
      )}
      <BlockCopyButton
        onCopy={copy}
        visible
        label={t("message.backgroundWork.detail.copyWhatItRead")}
      />
    </View>
  );
}

/** "Script · wait.sh · 12 lines", collapsed; opens to the script, highlighted (ADR-0064 §2). */
export function ScriptSection({ script }: { script: ScriptSource }): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const copy = useCallback(() => Clipboard.setStringAsync(script.content), [script.content]);
  const state = useMemo(() => ({ expanded: open }), [open]);
  return (
    <View style={styles.scriptSection} testID="background-work-script">
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityState={state}
        style={scriptRowStyle}
        testID="background-work-script-toggle"
      >
        {open ? (
          <ThemedChevronDown size={ICON_SIZE.sm} />
        ) : (
          <ThemedChevronRight size={ICON_SIZE.sm} />
        )}
        <Text style={styles.scriptSummary} numberOfLines={1}>
          {t("message.backgroundWork.detail.scriptSummary", {
            file: script.label,
            lines: script.lineCount,
          })}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.fence} testID="background-work-script-content">
          <HighlightedScript
            content={script.content}
            label={script.label}
            truncated={script.truncated}
          />
          <BlockCopyButton
            onCopy={copy}
            visible
            label={t("message.backgroundWork.detail.copyScript")}
          />
        </View>
      ) : null}
    </View>
  );
}

function TruncatedNote(): ReactElement {
  const { t } = useTranslation();
  return <Text style={styles.note}>{t("message.backgroundWork.detail.showingFirst64Kb")}</Text>;
}

/** Rows for a text a phone cannot draw as one; null when it can, and always in a browser. */
function longTextRows(text: string): LongTextRow[] | null {
  if (!needsBlocks(text)) return null;
  return splitIntoBlocks(text).map((block, index) => ({
    key: String(index),
    element: (
      <Text style={styles.mono} selectable dataSet={CODE_SURFACE_DATASET}>
        {block}
      </Text>
    ),
  }));
}

function withNote(rows: LongTextRow[] | null, truncated: boolean): LongTextRow[] | null {
  return rows && truncated ? [...rows, { key: "note", element: <TruncatedNote /> }] : rows;
}

const SCRIPT_BLOCK_LINES = 40;

function longScriptRows(code: string, lines: KeyedLine[] | null): LongTextRow[] | null {
  const plain = longTextRows(code);
  // A line that is long by itself has to be cut, which the highlighted tokens cannot be.
  if (!plain || !lines || code.split("\n").some(isLongText)) return plain;
  return Array.from({ length: Math.ceil(lines.length / SCRIPT_BLOCK_LINES) }, (_, block) => ({
    key: String(block),
    element: (
      <ScriptLines
        lines={lines.slice(block * SCRIPT_BLOCK_LINES, (block + 1) * SCRIPT_BLOCK_LINES)}
      />
    ),
  }));
}

const HighlightedScript = memo(function HighlightedScript({
  content,
  label,
  truncated,
}: {
  content: string;
  label: string;
  truncated: boolean;
}): ReactElement {
  const code = content.endsWith("\n") ? content.slice(0, -1) : content;
  const lines = useMemo(
    () => highlightToKeyedLines(code, scriptLanguage(label, content)),
    [code, content, label],
  );
  const longRows = useMemo(
    () => withNote(longScriptRows(code, lines), truncated),
    [code, lines, truncated],
  );
  if (longRows) {
    return <LongTextList nested rows={longRows} style={styles.scriptScroll} />;
  }
  return (
    <ScrollView style={styles.scriptScroll} nestedScrollEnabled>
      {lines ? (
        <ScriptLines lines={lines} />
      ) : (
        <Text style={styles.mono} selectable dataSet={CODE_SURFACE_DATASET}>
          {code}
        </Text>
      )}
      {truncated ? <TruncatedNote /> : null}
    </ScrollView>
  );
});

function ScriptLines({ lines }: { lines: readonly KeyedLine[] }): ReactElement {
  const segments: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) segments.push(<Text key={`${line.key}-nl`}>{"\n"}</Text>);
    for (const { key, token } of line.tokens) {
      segments.push(
        <Text
          key={`${line.key}-${key}`}
          style={token.style ? syntaxTokenStyleFor(token.style) : undefined}
        >
          {token.text}
        </Text>,
      );
    }
  });
  return (
    <Text style={styles.mono} selectable dataSet={CODE_SURFACE_DATASET}>
      {segments}
    </Text>
  );
}

interface PressState {
  hovered?: boolean;
  pressed: boolean;
}

function tabStyle({ hovered, pressed }: PressState) {
  return [styles.tab, (hovered || pressed) && styles.tabHovered];
}

function selectedTabStyle() {
  return [styles.tab, styles.tabSelected];
}

function linkStyle({ hovered, pressed }: PressState) {
  return [styles.readToggle, (hovered || pressed) && styles.readToggleActive];
}

function scriptRowStyle({ hovered, pressed }: PressState) {
  return [styles.scriptRow, (hovered || pressed) && styles.scriptRowHovered];
}

const styles = StyleSheet.create((theme) => {
  const small = {
    fontSize: theme.fontSize.xs,
    lineHeight: 16,
    color: theme.colors.foregroundMuted,
  } as const;
  const link = { ...small, fontWeight: theme.fontWeight.medium } as const;
  return {
    tabsScroll: { flexGrow: 0, flexShrink: 1, minWidth: 0 },
    tabs: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
    tab: {
      height: 24,
      justifyContent: "center",
      paddingHorizontal: theme.spacing[2],
      borderRadius: theme.borderRadius.md,
      maxWidth: 200,
    },
    tabHovered: { backgroundColor: theme.colors.surface2 },
    tabSelected: {
      backgroundColor: theme.colors.surface2,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    tabLabel: { ...small, fontWeight: theme.fontWeight.medium },
    tabLabelSelected: {
      ...small,
      fontWeight: theme.fontWeight.medium,
      color: theme.colors.foreground,
    },
    readStrip: {
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[1.5],
      minHeight: 24,
      paddingHorizontal: theme.spacing[2],
      borderRadius: theme.borderRadius.md,
      backgroundColor: theme.colors.surface2,
    },
    readText: { ...small, flexShrink: 1, minWidth: 0 },
    readToggle: {
      marginLeft: "auto",
      paddingHorizontal: theme.spacing[1],
      borderRadius: theme.borderRadius.sm,
    },
    readToggleActive: { backgroundColor: theme.colors.surface1 },
    link,
    // The markdown fence, as the command block above.
    fence: {
      position: "relative",
      padding: theme.spacing[3],
      paddingRight: theme.spacing[8],
      borderRadius: theme.borderRadius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
    },
    // Over the output box's padding, on the box's own surface.
    readLayer: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      // Above the terminal's own scrollbar.
      zIndex: 1,
      backgroundColor: theme.colors.surface2,
    },
    readLayerContent: { padding: theme.spacing[2], paddingRight: theme.spacing[8] },
    fill: { flex: 1 },
    scriptScroll: { maxHeight: SCRIPT_MAX_HEIGHT },
    mono: {
      fontFamily: theme.fontFamily.mono,
      fontSize: theme.fontSize.code,
      lineHeight: 17,
      color: theme.colors.foreground,
    },
    note: { ...small, marginTop: theme.spacing[2] },
    scriptSection: { gap: theme.spacing[2] },
    scriptRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[1],
      alignSelf: "flex-start",
      height: 24,
      paddingLeft: theme.spacing[1],
      paddingRight: theme.spacing[2],
      marginLeft: -theme.spacing[1],
      borderRadius: theme.borderRadius.md,
    },
    scriptRowHovered: { backgroundColor: theme.colors.surface2 },
    scriptSummary: { ...small, fontWeight: theme.fontWeight.medium },
  };
});
