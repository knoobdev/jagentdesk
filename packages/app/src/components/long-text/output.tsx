import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Pressable, Text, View, type StyleProp, type TextStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { splitIntoBlocks } from "./split";

const MOUNTED_BLOCKS = 8;

/**
 * The end of a long output, inside a scroller of the caller's: a log is read from its last lines.
 * Earlier blocks mount when the reader asks, so a full 64 KB one does not cost its bitmaps up front.
 */
export function LongOutputTail({
  text,
  style,
}: {
  text: string;
  style: StyleProp<TextStyle>;
}): ReactElement {
  const { t } = useTranslation();
  const blocks = useMemo(
    () => splitIntoBlocks(text).map((block, index) => ({ key: String(index), text: block })),
    [text],
  );
  const [mounted, setMounted] = useState(MOUNTED_BLOCKS);
  const showMore = useCallback(() => setMounted((count) => count + MOUNTED_BLOCKS), []);
  return (
    <View testID="long-output">
      {blocks.length > mounted ? (
        <Pressable
          onPress={showMore}
          accessibilityRole="button"
          style={styles.more}
          testID="long-output-more"
        >
          <Text style={styles.moreLabel}>{t("message.backgroundWork.detail.showMore")}</Text>
        </Pressable>
      ) : null}
      {blocks.slice(-mounted).map((block) => (
        <Text key={block.key} selectable style={style} dataSet={CODE_SURFACE_DATASET}>
          {block.text}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  more: { alignSelf: "flex-start", paddingBottom: theme.spacing[2] },
  moreLabel: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
}));
