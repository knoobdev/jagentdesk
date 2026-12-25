import { memo, useCallback, useMemo, useState, type ReactElement } from "react";
import { Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { ScrollView as GestureScrollView } from "react-native-gesture-handler";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import * as Clipboard from "expo-clipboard";
import { getCodeInsets } from "@/components/code-insets";
import { BlockCopyButton } from "@/components/markdown/block-copy-button";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import { useFollowEnd } from "./follow-end";
import { LongTextList, type LongTextRow } from "./list";
import { splitIntoBlocks } from "./split";
import { toolCallPartsText, type ToolCallTextPart } from "./tool-call-parts";

/**
 * A tool call whose text is too long to draw as one: wrapped blocks in one scroller. It fills a
 * sheet; inline it is `maxHeight` tall at most.
 *
 * With `followEnd` given the text is still being written, and a sheet keeps its end in view.
 */
export function ToolCallLongText({
  parts,
  maxHeight,
  followEnd,
}: {
  parts: readonly ToolCallTextPart[];
  maxHeight: number | undefined;
  followEnd?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const rows = useMemo(() => parts.flatMap(partRows), [parts]);
  const copy = useCallback(() => Clipboard.setStringAsync(toolCallPartsText(parts)), [parts]);
  return (
    <View style={maxHeight === undefined ? styles.fill : null} testID="tool-call-long-text">
      {maxHeight === undefined ? (
        <SheetRows rows={rows} followEnd={followEnd} />
      ) : (
        <InlineRows rows={rows} maxHeight={maxHeight} />
      )}
      <BlockCopyButton onCopy={copy} visible label={t("common.actions.copy")} />
    </View>
  );
}

/** Enough to hold most thoughts, so the sheet knows where the end is as soon as it opens. */
const WRITING_ROWS = 6;

function SheetRows({
  rows,
  followEnd,
}: {
  rows: readonly LongTextRow[];
  followEnd: boolean | undefined;
}): ReactElement {
  const follow = useFollowEnd<LongTextRow>(followEnd === true);
  if (followEnd === undefined) {
    return <LongTextList rows={rows} style={styles.fill} contentContainerStyle={styles.content} />;
  }
  return (
    <LongTextList
      rows={rows}
      style={styles.fill}
      contentContainerStyle={styles.content}
      initialRows={WRITING_ROWS}
      scrollRef={follow.listRef}
      onScroll={follow.onScroll}
      onLayout={follow.onLayout}
      onContentSizeChange={follow.onContentSizeChange}
    />
  );
}

const INLINE_ROWS = 4;
/** How close to the end, in points, the reader gets before more rows are mounted. */
const INLINE_MARGIN = 800;

/**
 * Inline, the row sits in the chat's own list, where a list of its own would follow the chat's
 * scrolling instead of its own. A plain scroller mounts more rows as the reader gets to them.
 */
function InlineRows({
  rows,
  maxHeight,
}: {
  rows: readonly LongTextRow[];
  maxHeight: number;
}): ReactElement {
  const [mounted, setMounted] = useState(INLINE_ROWS);
  const total = rows.length;
  const handleScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
      const left = contentSize.height - contentOffset.y - layoutMeasurement.height;
      if (left > INLINE_MARGIN) return;
      setMounted((count) => (count < total ? count + INLINE_ROWS : count));
    },
    [total],
  );
  return (
    <GestureScrollView
      style={inlineUnistylesStyle({ maxHeight })}
      contentContainerStyle={styles.content}
      nestedScrollEnabled
      onScroll={handleScroll}
      scrollEventThrottle={100}
    >
      {rows.slice(0, mounted).map((row) => (
        <View key={row.key}>{row.element}</View>
      ))}
    </GestureScrollView>
  );
}

function partRows(part: ToolCallTextPart): LongTextRow[] {
  const blocks = splitIntoBlocks(part.text).map((block, index, all) => ({
    key: `${part.key}-${index}`,
    element: (
      <TextBlock
        text={block}
        font={part.font}
        tone={part.tone}
        isPartEnd={index === all.length - 1}
        prompt={part.prompt === true && index === 0}
      />
    ),
  }));
  if (!part.title) return blocks;
  const title = {
    key: `${part.key}-title`,
    element: <Text style={styles.title}>{part.title}</Text>,
  };
  return [title, ...blocks];
}

/** Memoized: while text is being written only its last block changes. */
const TextBlock = memo(function TextBlock({
  text,
  font,
  tone,
  isPartEnd,
  prompt,
}: Pick<ToolCallTextPart, "text" | "font" | "tone"> & {
  isPartEnd: boolean;
  prompt: boolean;
}): ReactElement {
  const style = useMemo(
    () => [
      font === "ui" ? styles.plain : styles.mono,
      tone === "error" && styles.error,
      isPartEnd && styles.partEnd,
    ],
    [font, tone, isPartEnd],
  );
  return (
    <Text selectable style={style} dataSet={CODE_SURFACE_DATASET}>
      {prompt ? <Text style={styles.prompt}>$ </Text> : null}
      {text}
    </Text>
  );
});

const styles = StyleSheet.create((theme) => {
  const insets = getCodeInsets(theme);
  return {
    fill: { flex: 1, minHeight: 0 },
    // Clear of the copy button in the top trailing corner.
    content: {
      padding: insets.padding,
      paddingRight: theme.spacing[8],
      paddingBottom: insets.padding + insets.extraBottom,
    },
    mono: {
      fontFamily: theme.fontFamily.mono,
      fontSize: theme.fontSize.code,
      lineHeight: 18,
      color: theme.colors.foreground,
    },
    plain: {
      fontFamily: theme.fontFamily.ui,
      fontSize: theme.fontSize.base,
      lineHeight: 22,
      color: theme.colors.foreground,
    },
    error: { color: theme.colors.destructive },
    prompt: { color: theme.colors.foregroundMuted },
    title: {
      paddingBottom: theme.spacing[2],
      fontSize: theme.fontSize.sm,
      color: theme.colors.foregroundMuted,
    },
    partEnd: { paddingBottom: theme.spacing[4] },
  };
});
