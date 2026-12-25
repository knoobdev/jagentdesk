import { useCallback, useEffect, useRef } from "react";
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

/** How close to the end, in points, still counts as reading the end. */
const END_MARGIN = 24;

export interface ScrollPosition {
  offset: number;
  viewport: number;
  content: number;
}

/**
 * Whether the reader is still at the end after a scroll. Text that arrives moves the end away
 * without moving the reader, so only scrolling up stops the following, and getting back to the
 * end resumes it.
 */
export function followsEnd(
  wasFollowing: boolean,
  previousOffset: number,
  { offset, viewport, content }: ScrollPosition,
): boolean {
  if (content - offset - viewport <= END_MARGIN) return true;
  return wasFollowing && offset >= previousOffset;
}

/**
 * Keeps a list on its last line while its text grows, until the reader scrolls up. While `enabled`
 * is false the list stays where it is: a bottom sheet undoes any scrolling before it is fully open.
 */
export function useFollowEnd<Row>(enabled: boolean) {
  const listRef = useRef<FlatList<Row>>(null);
  const following = useRef(true);
  const offset = useRef(0);
  const contentHeight = useRef(0);

  const scrollToEnd = useCallback(() => {
    if (!enabled || !following.current) return;
    // Past the end; the scroller stops at it. The list's own scrollToEnd() goes by the height of
    // the last row it measured, which is one piece of text behind.
    listRef.current?.scrollToOffset({ offset: contentHeight.current, animated: false });
  }, [enabled]);
  useEffect(scrollToEnd, [scrollToEnd]);

  const onScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!enabled) return;
      const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
      following.current = followsEnd(following.current, offset.current, {
        offset: contentOffset.y,
        viewport: layoutMeasurement.height,
        content: contentSize.height,
      });
      offset.current = contentOffset.y;
    },
    [enabled],
  );
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      contentHeight.current = height;
      scrollToEnd();
    },
    [scrollToEnd],
  );
  return { listRef, onScroll, onContentSizeChange, onLayout: scrollToEnd };
}
