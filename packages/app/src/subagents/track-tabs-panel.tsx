import { useCallback, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ScrollView, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { IndependentScrollBoundary } from "@/components/ui/independent-scroll-boundary";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import {
  COMPOSER_TRACK_PANEL_MAX_HEIGHT,
  ComposerTrackMark,
  ComposerTrackRowsHidden,
  useComposerTrackPanelRoom,
} from "@/composer/tracks";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  pickTrackTab,
  rememberTrackTab,
  rememberedTrackTab,
  stepTrackTab,
  type TrackItem,
  type TrackTab,
} from "./track-tabs";
import { useTrackTabKeys } from "./use-track-tab-keys";

/** Rows the list shows before it is measured, so the first frame is close to the final size. */
const ESTIMATED_ROW_HEIGHT = 44;
const MIN_LIST_HEIGHT = 96;
/** The popover's own padding and the gaps between rows, which the room has to leave for. */
const POPOVER_CHROME = 24;
/** The sheet's handle, title and bottom inset: the sheet caps its content at 80 % of the window. */
const SHEET_CHROME = 140;
const SHEET_MAX_FRACTION = 0.8;
const ACTIVE_DATASET = { active: "true" };
const HIDDEN_DATASET = { active: "false" };
/** One width for every tab, so switching tabs never resizes the popover. */
export const TRACK_TABS_PANEL_WIDTH = 440;

/**
 * The track panel when the chat has agents on more than one host (spec 04 §15): a tab row that
 * stays put, and under it one list per host. Every list stays mounted, so each keeps its own
 * scroll position, and the list area is as tall as the tallest of them, so switching tabs never
 * moves the panel.
 */
export function TrackTabsPanel({
  tabs,
  chatKey,
  children,
  renderItem,
}: {
  tabs: readonly TrackTab[];
  /** The open chat, which the remembered tab belongs to. */
  chatKey: string;
  /** Rows for the whole panel, above the tabs. Part of the panel so its lists leave room for them. */
  children?: ReactNode;
  renderItem: (item: TrackItem) => ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const room = useComposerTrackPanelRoom();
  const { height: windowHeight } = useWindowDimensions();
  const containerRef = useRef<View>(null);
  const [chosen, setChosen] = useState<string | null>(() =>
    pickTrackTab(tabs, rememberedTrackTab(chatKey)),
  );
  const activeId = tabs.some((tab) => tab.id === chosen)
    ? chosen
    : pickTrackTab(tabs, rememberedTrackTab(chatKey));
  const choose = useCallback(
    (tabId: string) => {
      rememberTrackTab(chatKey, tabId);
      setChosen(tabId);
    },
    [chatKey],
  );
  const step = useCallback(
    (direction: 1 | -1) => {
      const next = stepTrackTab(tabs, activeId, direction);
      if (next) choose(next);
    },
    [activeId, choose, tabs],
  );
  useTrackTabKeys({ containerRef, enabled: true, onStep: step });

  const [headHeight, setHeadHeight] = useState(0);
  const handleHeadLayout = useCallback(
    (event: LayoutChangeEvent) => setHeadHeight(event.nativeEvent.layout.height),
    [],
  );
  const [contentHeights, setContentHeights] = useState<Record<string, number>>({});
  const measureTab = useCallback((tabId: string, height: number) => {
    setContentHeights((current) =>
      current[tabId] === height ? current : { ...current, [tabId]: height },
    );
  }, []);

  const cap = isCompact
    ? windowHeight * SHEET_MAX_FRACTION - SHEET_CHROME - headHeight
    : Math.min(COMPOSER_TRACK_PANEL_MAX_HEIGHT, room ?? COMPOSER_TRACK_PANEL_MAX_HEIGHT) -
      POPOVER_CHROME -
      headHeight;
  const tallest = Math.max(
    0,
    ...tabs.map((tab) => contentHeights[tab.id] ?? tab.items.length * ESTIMATED_ROW_HEIGHT),
  );
  const listHeight = Math.max(Math.min(tallest, cap), Math.min(MIN_LIST_HEIGHT, tallest));
  const listStyle = useMemo(() => ({ height: listHeight }), [listHeight]);

  const options = useMemo<SegmentedControlOption<string>[]>(
    () =>
      tabs.map((tab) => ({
        value: tab.id,
        label: tab.isLocal ? t("connectedHosts.views.thisHost") : tab.label,
        badge: String(tab.items.length),
        icon: tab.attention ? () => <ComposerTrackMark bucket={tab.attention} /> : undefined,
        testID: `subagents-track-tab-${tab.id}`,
      })),
    [t, tabs],
  );

  return (
    <View
      ref={containerRef}
      style={isCompact ? styles.panelCompact : styles.panel}
      testID="subagents-track-tabs"
    >
      <View onLayout={handleHeadLayout}>
        {children}
        <View style={styles.tabRow}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.tabRowContent}
          >
            <SegmentedControl
              options={options}
              value={activeId}
              onValueChange={choose}
              size="sm"
              testID="subagents-track-tab-row"
            />
          </ScrollView>
        </View>
      </View>
      <View style={listStyle}>
        {tabs.map((tab) => (
          <TrackTabList
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            onMeasure={measureTab}
            renderItem={renderItem}
          />
        ))}
      </View>
    </View>
  );
}

function TrackTabList({
  tab,
  active,
  onMeasure,
  renderItem,
}: {
  tab: TrackTab;
  active: boolean;
  onMeasure: (tabId: string, height: number) => void;
  renderItem: (item: TrackItem) => ReactNode;
}): ReactElement {
  const handleContentSize = useCallback(
    (_width: number, height: number) => onMeasure(tab.id, height),
    [onMeasure, tab.id],
  );
  return (
    <View
      style={active ? styles.listActive : styles.listHidden}
      pointerEvents={active ? "auto" : "none"}
      aria-hidden={!active}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      testID={`subagents-track-tab-list-${tab.id}`}
      dataSet={active ? ACTIVE_DATASET : HIDDEN_DATASET}
    >
      <IndependentScrollBoundary activateOnStart={false}>
        <ScrollView
          onContentSizeChange={handleContentSize}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
        >
          <ComposerTrackRowsHidden.Provider value={!active}>
            {tab.items.map((item) => (
              <View key={item.key}>{renderItem(item)}</View>
            ))}
          </ComposerTrackRowsHidden.Provider>
        </ScrollView>
      </IndependentScrollBoundary>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  panel: { width: TRACK_TABS_PANEL_WIDTH, maxWidth: "100%" },
  panelCompact: { width: "100%" },
  tabRow: {
    // The sheet's title already leaves room above; a popover has no title.
    paddingTop: { xs: theme.spacing[1], md: theme.spacing[2] },
    paddingBottom: theme.spacing[2],
    marginBottom: theme.spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  // The inset is inside the scroller, so tabs line up with the title and the rows' text and still
  // slide out to the surface's edge when there are more of them than fit.
  tabRowContent: { flexGrow: 0, paddingHorizontal: theme.spacing[3] },
  listContent: { paddingBottom: theme.spacing[1] },
  listActive: { ...StyleSheet.absoluteFill, opacity: 1 },
  listHidden: { ...StyleSheet.absoluteFill, opacity: 0 },
}));
