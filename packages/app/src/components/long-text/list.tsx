import { useCallback, type ReactElement, type Ref } from "react";
import {
  FlatList as PlainFlatList,
  type FlatListProps,
  type ListRenderItemInfo,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { FlatList as PresentationFlatList } from "@/components/ui/scroll-view";

export interface LongTextRow {
  key: string;
  element: ReactElement;
}

/**
 * Rows of long text in a scroller of their own. Only the rows near the viewport are mounted: each
 * is a bitmap on iOS, and a whole 64 KB output would hold hundreds of megabytes of them.
 */
export function LongTextList({
  rows,
  style,
  contentContainerStyle,
  nested = false,
  initialRows = 3,
  scrollRef,
  ...events
}: {
  rows: readonly LongTextRow[];
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  /** Inside a page or sheet that scrolls itself; otherwise the list is the sheet's scroller. */
  nested?: boolean;
  /** Rows mounted at once, before the reader has scrolled. */
  initialRows?: number;
  scrollRef?: Ref<PlainFlatList<LongTextRow>>;
} & Pick<
  FlatListProps<LongTextRow>,
  "onScroll" | "onLayout" | "onContentSizeChange"
>): ReactElement {
  const renderItem = useCallback(({ item }: ListRenderItemInfo<LongTextRow>) => item.element, []);
  const List = nested ? PlainFlatList : PresentationFlatList;
  return (
    <List
      {...events}
      ref={scrollRef}
      data={rows}
      keyExtractor={rowKey}
      renderItem={renderItem}
      style={style}
      contentContainerStyle={contentContainerStyle}
      initialNumToRender={initialRows}
      maxToRenderPerBatch={3}
      windowSize={5}
      nestedScrollEnabled
      showsVerticalScrollIndicator
    />
  );
}

function rowKey(row: LongTextRow): string {
  return row.key;
}
