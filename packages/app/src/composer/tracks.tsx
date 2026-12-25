import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import {
  MENU_ITEM_HEIGHT,
  MenuRoot,
  MenuSeparator,
  MenuSurface,
  MenuTrigger,
  useMenuContext,
  useMenuDepth,
  type AnchoredSurfaceBoundary,
  type MenuPageDefinition,
  type MenuTriggerState,
} from "@/components/ui/menu";
import {
  HorizontalScrollBoundaryShades,
  useHorizontalScrollBoundary,
} from "@/components/ui/horizontal-scroll-boundary";
import { StatusRing } from "@/components/status-ring";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { STATUS_RING_HALO_INSET } from "@/components/status-ring/geometry";
import { CHAT_COLUMN_RAIL_DATASET } from "@/chat-rail";
import { isWeb } from "@/constants/platform";
import { usePanelAwareHorizontalScrollGesture } from "@/mobile-panels/gestures";
import { getStatusDotColor } from "@/utils/status-dot-color";
import { STATUS_INDICATOR_FILLED_DOT_SIZE } from "@/utils/status-indicator-geometry";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import { SPACING } from "@/styles/theme";
import { COMPOSER_PILL_CLEARANCE, composerPillStyles } from "./pill-styles";

/**
 * The strip of pills where a pane's ambient trackers and plugin actions live.
 *
 * Trackers expose a count and a detail panel; plugin actions expose their own icon and text.
 * Trackers used to be stacked cards, so every one of them pushed the composer further down the
 * pane. Built-in and contributed pills share this one-line rail and its deterministic geometry
 * on every platform.
 *
 * The bar floats over the transcript with no background, so content remains visible underneath.
 * Its host gives the scroll viewport a small bottom inset for as long as the bar is mounted, with
 * or without pills: that keeps the final footer clear, and pills that come and go every turn do not
 * move the transcript.
 */
export function ComposerTrackBar({ children }: { children: ReactNode }): ReactElement {
  const scrollGesture = usePanelAwareHorizontalScrollGesture();
  const scrollBoundary = useHorizontalScrollBoundary();
  const chatAreaRef = useRef<View>(null);
  const [areaHeight, setAreaHeight] = useState<number | null>(null);
  const [barHeight, setBarHeight] = useState<number | null>(null);
  const onAreaLayout = useCallback((event: LayoutChangeEvent) => {
    setAreaHeight(event.nativeEvent.layout.height);
  }, []);
  const onBarLayout = useCallback((event: LayoutChangeEvent) => {
    setBarHeight(event.nativeEvent.layout.height);
  }, []);
  const chatArea = useMemo<ComposerTrackChatArea>(
    () => ({
      ref: chatAreaRef,
      panelRoom:
        areaHeight === null || barHeight === null
          ? null
          : Math.max(0, areaHeight - barHeight - PANEL_OFFSET - PANEL_CHAT_AREA_INSET),
    }),
    [areaHeight, barHeight],
  );
  return (
    <ComposerTrackChatAreaContext.Provider value={chatArea}>
      {/* The chat area the bar floats over: its panels open inside it, not across the window. */}
      <View
        ref={chatAreaRef}
        style={styles.chatArea}
        pointerEvents="none"
        collapsable={false}
        onLayout={onAreaLayout}
        testID="composer-track-chat-area"
      />
      <View
        style={styles.bar}
        onLayout={onBarLayout}
        dataSet={CHAT_COLUMN_RAIL_DATASET}
        pointerEvents="box-none"
        testID="composer-track-bar"
      >
        <View style={styles.trackViewport} pointerEvents="box-none">
          <GestureDetector gesture={scrollGesture}>
            <Animated.ScrollView
              testID="composer-track-scroll"
              style={styles.trackScroller}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              onLayout={scrollBoundary.onLayout}
              onContentSizeChange={scrollBoundary.onContentSizeChange}
              onScroll={scrollBoundary.onScroll}
              scrollEventThrottle={16}
            >
              <View style={styles.track} pointerEvents="box-none">
                {children}
              </View>
            </Animated.ScrollView>
          </GestureDetector>
          <HorizontalScrollBoundaryShades
            visible
            backdrop="surface"
            testIDPrefix="composer-track-scroll-shade"
            bottomInset={0}
            leftStyle={scrollBoundary.leftShadeStyle}
            rightStyle={scrollBoundary.rightShadeStyle}
          />
        </View>
      </View>
    </ComposerTrackChatAreaContext.Provider>
  );
}

interface ComposerTrackChatArea {
  ref: RefObject<View | null>;
  /** Height a panel has between the pills and the chat area's top inset; null until measured. */
  panelRoom: number | null;
}

const ComposerTrackChatAreaContext = createContext<ComposerTrackChatArea | null>(null);

/**
 * How tall a track panel may be: the chat area above the pill row, less the panel's offset and
 * top inset. A panel that fits its content to this never needs to scroll its own frame.
 */
export function useComposerTrackPanelRoom(): number | null {
  return useContext(ComposerTrackChatAreaContext)?.panelRoom ?? null;
}

export interface ComposerTrackPillSegment {
  /** Leading mark — a dot, or the running ring. `null` draws the text on its own. */
  bucket: SidebarStateBucket | null;
  /** Short enough to stay on one line alongside its siblings: "1 failed", "2/7 tasks", "3". */
  text: string;
}

export interface ComposerTrackPillProps {
  /**
   * The whole pill, left to right, at most one segment per state. One segment is the common case;
   * a tracker whose children are in several states at once gives each state its own mark so none
   * of them is hidden behind the others.
   */
  segments: readonly ComposerTrackPillSegment[];
  /** Sheet header on compact. Popovers never show one. */
  panelTitle: string;
  testID: string;
  /** Spell out anything the segments abbreviate — a bare count reads as nothing out loud. */
  accessibilityLabel?: string;
  /** Panel body. Rendered into a popover on wide screens and a sheet on compact ones. */
  children: ReactNode;
  /** Pages a row can open in place of the list (`ComposerTrackRow` `opensPage`). */
  pages?: readonly MenuPageDefinition[];
  /** Controlled panel state, for a track something else can open (a sidebar line). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** A panel showing more than rows (a background task's output) can ask for more height. */
  panelMaxHeight?: number;
  /** Overrides the panel surface's chrome (radius, border) while it shows something other than rows. */
  panelSurfaceStyle?: StyleProp<ViewStyle>;
  /** The tracker's type icon, drawn before the segments (the browser tabs pill's globe). */
  leading?: ReactNode;
  /** Hover tooltip naming what the pill counts, for a pill whose segments are a bare number. */
  tooltip?: string;
  /** A fixed panel width, for a panel that reuses a list designed elsewhere at its own width. */
  panelWidth?: number;
  /**
   * False for a panel that scrolls its own body under a fixed header (the subagents host tabs).
   * The panel then sizes itself within `useComposerTrackPanelRoom()`.
   */
  panelScrollable?: boolean;
}

/**
 * Size of the panel, not the pill: the pill is as wide as its label, the panel is not. The
 * ceiling is generous because the rows carry real content — a subagent's task description, a
 * task's active form — and there is nothing above the composer competing for the space. The
 * surface still shrinks to its content and clamps to the viewport.
 */
const PANEL_MIN_WIDTH = 280;
const PANEL_MAX_WIDTH = 620;
export const COMPOSER_TRACK_PANEL_MAX_HEIGHT = 440;
const PANEL_MAX_HEIGHT = COMPOSER_TRACK_PANEL_MAX_HEIGHT;
/**
 * Gap between the pill and its panel. Wider than a dropdown's, because the panel is not a menu
 * hanging off a control — it is a surface parked over the composer, and it needs to read as
 * separate from the pill that opened it.
 */
const PANEL_OFFSET = 12;
/** A panel never comes closer than this to the chat area's edges (spec 04 §27c). */
const PANEL_CHAT_AREA_INSET = SPACING[4];

export function ComposerTrackPill({
  segments,
  panelTitle,
  testID,
  accessibilityLabel,
  children,
  pages,
  open,
  onOpenChange,
  panelMaxHeight = PANEL_MAX_HEIGHT,
  panelSurfaceStyle,
  leading,
  tooltip,
  panelWidth,
  panelScrollable = true,
}: ComposerTrackPillProps): ReactElement {
  const chatArea = useContext(ComposerTrackChatAreaContext);
  const chatAreaRef = chatArea?.ref;
  const panelRoom = chatArea?.panelRoom ?? null;
  const boundary = useMemo<AnchoredSurfaceBoundary | undefined>(
    () => (chatAreaRef ? { ref: chatAreaRef, padding: PANEL_CHAT_AREA_INSET } : undefined),
    [chatAreaRef],
  );
  const maxHeight = panelRoom === null ? panelMaxHeight : Math.min(panelMaxHeight, panelRoom);
  const trigger = (
    <ComposerTrackPillTrigger
      segments={segments}
      leading={leading}
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? segments.map((segment) => segment.text).join(" ")}
    />
  );
  return (
    <MenuRoot compactMode="sheet" open={open} onOpenChange={onOpenChange}>
      {tooltip ? (
        <Tooltip delayDuration={300}>
          <TooltipTrigger asChild>
            <View>{trigger}</View>
          </TooltipTrigger>
          <TooltipContent side="top" align="center" offset={8}>
            <Text style={styles.tooltip}>{tooltip}</Text>
          </TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <MenuSurface
        side="top"
        align="start"
        offset={PANEL_OFFSET}
        sheetTitle={panelTitle}
        pages={pages}
        width={panelWidth}
        minWidth={panelWidth === undefined ? PANEL_MIN_WIDTH : undefined}
        maxWidth={panelWidth === undefined ? PANEL_MAX_WIDTH : undefined}
        maxHeight={maxHeight}
        boundary={boundary}
        surfaceStyle={panelSurfaceStyle}
        scrollable={panelScrollable}
        testID={`${testID}-panel`}
      >
        {children}
      </MenuSurface>
    </MenuRoot>
  );
}

function ComposerTrackPillTrigger({
  segments,
  leading,
  testID,
  accessibilityLabel,
}: {
  segments: readonly ComposerTrackPillSegment[];
  leading: ReactNode;
  testID: string;
  accessibilityLabel: string;
}): ReactElement {
  const { open } = useMenuContext("ComposerTrackPill");
  const accessibilityState = useMemo(() => ({ expanded: open }), [open]);
  // React Native Web does not map `accessibilityState.expanded` to `aria-expanded`, so the web
  // attribute is set by hand — the same workaround header toggles use.
  const ariaExpandedProps = isWeb ? { "aria-expanded": open } : null;
  const pillStyle = useCallback(
    ({ hovered, pressed, open: isOpen }: MenuTriggerState) => [
      composerPillStyles.body,
      (hovered || pressed || isOpen) && composerPillStyles.bodyActive,
    ],
    [],
  );
  const labelStyle = useMemo(
    () => [composerPillStyles.label, open && composerPillStyles.labelActive],
    [open],
  );

  return (
    <MenuTrigger
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      {...ariaExpandedProps}
      style={pillStyle}
    >
      {leading}
      <View style={styles.segments}>
        {segments.map((segment, index) => (
          <View
            key={segment.bucket ?? "plain"}
            style={styles.segment}
            testID={`${testID}-segment-${index}`}
          >
            <ComposerTrackMark bucket={segment.bucket} />
            <Text style={labelStyle} numberOfLines={1}>
              {segment.text}
            </Text>
          </View>
        ))}
      </View>
    </MenuTrigger>
  );
}

/**
 * Actions that apply to the whole panel rather than one row — bulk archive today. Still rows:
 * they live on a menu surface, and a bordered button inside a list of menu items reads as a
 * foreign object. The divider is what separates them from the list, not their chrome.
 *
 * They go above the rows because the pointer arrives from the pill below. Reaching a bulk action
 * means travelling past every row it affects, which is the right price for it, and it cannot sit
 * under a thumb that was aiming for the nearest subagent.
 */
export function ComposerTrackActions({
  children,
  /** False when the list below is empty — a divider with nothing under it separates nothing. */
  divided = true,
}: {
  children: ReactNode;
  divided?: boolean;
}): ReactElement {
  return (
    <>
      {children}
      {divided ? <MenuSeparator /> : null}
    </>
  );
}

export interface ComposerTrackRowProps {
  /** A function child receives the row's own hover/press state, for hover-revealed actions. */
  children: ReactNode | ((state: { active: boolean }) => ReactNode);
  /** Rows that open something are pressable and fill on press or hover. A read-only row is not. */
  onPress?: () => void;
  /**
   * Dismiss the panel when this row is chosen. Same name, same default as `MenuItem`, because it
   * is the same decision: a row that navigates away is done with the panel, a row whose result
   * lands inside the panel is not.
   */
  closeOnSelect?: boolean;
  /**
   * A page of the panel this row opens in place of the list, instead of running `onPress`. The
   * panel stays open: Back returns to the list.
   */
  opensPage?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * True inside a panel body that is mounted but not shown (an inactive host tab): its rows stay out
 * of arrow-key navigation, focus and the accessibility tree.
 */
export const ComposerTrackRowsHidden = createContext(false);

/**
 * One line in a track panel. Every track uses it, so a subagent and a task sit on the same rail
 * and the same rhythm however different their contents are — the panels are one surface family,
 * not one design per tracker.
 *
 * Hover lives on the outer plain View and press on the inner Pressable, per docs/hover.md: rows
 * carry action buttons, and a Pressable tracking its own hover fights every Pressable inside it.
 *
 * A press is a menu selection, not a bare callback: the panel is a menu surface, so dismissal —
 * and on iOS the wait for UIKit to finish tearing the sheet down before the action runs — belongs
 * to the engine that opened it. The row only decides whether choosing it ends the panel.
 */
export function ComposerTrackRow({
  children,
  onPress,
  closeOnSelect = true,
  opensPage,
  disabled = false,
  accessibilityLabel,
  testID,
}: ComposerTrackRowProps): ReactElement {
  const { selectItem, openSub } = useMenuContext("ComposerTrackRow");
  const depth = useMenuDepth();
  const hidden = useContext(ComposerTrackRowsHidden);
  const [hovered, setHovered] = useState(false);
  const handlePointerEnter = useCallback(() => setHovered(true), []);
  const handlePointerLeave = useCallback(() => setHovered(false), []);
  const handleSelect = useCallback(() => {
    if (opensPage) {
      selectItem(() => openSub({ id: opensPage, depth }), false);
      return;
    }
    selectItem(onPress, closeOnSelect);
  }, [closeOnSelect, depth, onPress, openSub, opensPage, selectItem]);

  const itemDataSet = useMemo(
    () => ({ menuItem: hidden ? "false" : "true", menuDisabled: disabled ? "true" : "false" }),
    [disabled, hidden],
  );

  const renderRow = useCallback(
    (active: boolean) => (
      <View style={active ? styles.rowActive : styles.row}>
        {typeof children === "function" ? children({ active }) : children}
      </View>
    ),
    [children],
  );
  const renderPressed = useCallback(
    ({ pressed }: { pressed: boolean }) => renderRow(hovered || pressed),
    [hovered, renderRow],
  );

  if (!onPress && !opensPage) {
    return <View accessibilityLabel={accessibilityLabel}>{renderRow(false)}</View>;
  }

  return (
    <View>
      <Pressable
        onHoverIn={handlePointerEnter}
        onHoverOut={handlePointerLeave}
        accessibilityRole="menuitem"
        dataSet={itemDataSet}
        accessibilityLabel={accessibilityLabel}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        focusable={!hidden}
        testID={testID}
        disabled={disabled}
        onPress={handleSelect}
      >
        {renderPressed}
      </Pressable>
    </View>
  );
}

/**
 * A segment's state mark. Running is the ring every other running indicator in the app uses; the
 * rest are the dot it grows from.
 *
 * Each one is sized to the glyph you can see rather than to a slot wide enough for the largest of
 * them. The mark leads the pill, so a box wider than its glyph is padding on both sides at once:
 * it holds the dot off the pill's leading edge while the label runs flush to the trailing one, and
 * it opens a gap to its own label as wide as the gap to the next segment. The ring's halo is
 * knockout for marks that sit on top of an icon, and nothing sits under this one, so it comes off
 * too — leaving every mark's visible edge on the same rail whatever state it is in.
 */
export function ComposerTrackMark({
  bucket,
}: {
  bucket: SidebarStateBucket | null;
}): ReactElement | null {
  if (!bucket) {
    return null;
  }
  if (bucket === "running") {
    return (
      <View style={styles.ringMark}>
        <StatusRing />
      </View>
    );
  }
  return <View style={dotColorStyle(bucket)} />;
}

function dotColorStyle(bucket: Exclude<SidebarStateBucket, "running">) {
  switch (bucket) {
    case "needs_input":
      return styles.dotNeedsInput;
    case "failed":
      return styles.dotFailed;
    case "attention":
      return styles.dotAttention;
    case "done":
      return styles.dotDone;
  }
}

const styles = StyleSheet.create((theme) => {
  // Colours come from the one bucket-to-colour map so the pill cannot drift from the status dots
  // everywhere else, and are baked into each variant so the style prop stays a stable object.
  const statusDot = (bucket: Exclude<SidebarStateBucket, "running">) => ({
    width: STATUS_INDICATOR_FILLED_DOT_SIZE,
    height: STATUS_INDICATOR_FILLED_DOT_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: getStatusDotColor({ theme, bucket, showDoneAsInactive: true }) ?? undefined,
  });

  // The rail every panel row sits on: inset from the panel edge so the fill is a rounded block
  // inside it, and tall enough that revealing an action button cannot resize the row.
  //
  // Compact and desktop differ here and only here. A finger needs the taller row a menu row gets
  // on compact; a pointer does not, and the popover keeps its density.
  const trackRow = {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: { xs: MENU_ITEM_HEIGHT.xs, md: 32 },
    marginHorizontal: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: { xs: theme.spacing[2], md: theme.spacing[1] },
    borderRadius: theme.borderRadius.md,
  } as const;

  return {
    chatArea: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    bar: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: "center",
      paddingHorizontal: theme.spacing[4],
      paddingBottom: {
        xs: COMPOSER_PILL_CLEARANCE.compact,
        md: COMPOSER_PILL_CLEARANCE.wide,
      },
    },
    trackViewport: {
      width: "100%",
      maxWidth: theme.contentMaxWidth,
      minWidth: 0,
      flexGrow: 0,
      flexShrink: 1,
    },
    // Only as wide as its pills, so the rest of the row passes touches to the transcript. The
    // scroller can't use box-none for that: Android's horizontal ScrollView won't scroll with it.
    trackScroller: {
      alignSelf: "flex-start",
      // Web sizes a flex-start scroller to its content, so without a cap it overflows the bar.
      maxWidth: "100%",
    },
    track: {
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[1],
    },
    row: trackRow,
    rowActive: { ...trackRow, backgroundColor: theme.colors.surface2 },
    // Segments sit twice as far apart as a mark sits from its own text, so a count reads as
    // belonging to the mark on its left rather than to the words on its right.
    segments: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      minWidth: 0,
      gap: theme.spacing[4],
    },
    segment: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      minWidth: 0,
      gap: theme.spacing[2],
    },
    // Trims the ring's halo so the circle you can see is the box, like the dot's box is the dot.
    ringMark: {
      margin: -STATUS_RING_HALO_INSET,
    },
    dotNeedsInput: statusDot("needs_input"),
    dotFailed: statusDot("failed"),
    dotAttention: statusDot("attention"),
    dotDone: statusDot("done"),
    tooltip: { fontSize: theme.fontSize.sm, color: theme.colors.popoverForeground },
  };
});
