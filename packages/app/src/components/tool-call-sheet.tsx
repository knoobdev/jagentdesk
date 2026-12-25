import React, { createContext, useContext, useCallback, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { View, Text, Pressable } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import Animated from "react-native-reanimated";
import {
  BottomSheetScrollView,
  BottomSheetBackdrop,
  BottomSheetBackgroundProps,
} from "@gorhom/bottom-sheet";
import { X } from "lucide-react-native";
import {
  IsolatedBottomSheetModal,
  useIsolatedBottomSheetVisibility,
} from "@/components/ui/isolated-bottom-sheet-modal";
import {
  isToolCallRunning,
  toolCallDetailOf,
  useToolCallPresentation,
  type ToolCallSource,
} from "@/tool-calls/call";
import { isGrowingText } from "./long-text/tool-call-parts";
import { ToolCallDetailsContent } from "./tool-call-details";

// ----- Types -----

/**
 * The chat's own copy of a call, looked up again whenever the chat changes, so an open sheet keeps
 * up with a call that is still running. `shown` is what the sheet shows so far; null keeps that.
 */
export type FindToolCall = (itemId: string, shown: ToolCallSource) => ToolCallSource | null;

interface OpenedToolCall {
  itemId: string;
  /** The call as its row had it when it was pressed. */
  call: ToolCallSource;
  /** The call was still writing its text, so the sheet opens tall and stays on the newest line. */
  isWriting: boolean;
}

interface ToolCallSheetContextValue {
  openToolCall: (itemId: string, call: ToolCallSource) => void;
  closeToolCall: () => void;
}

// ----- Context -----

const ToolCallSheetContext = createContext<ToolCallSheetContextValue | null>(null);

export function useToolCallSheet(): ToolCallSheetContextValue {
  const context = useContext(ToolCallSheetContext);
  if (!context) {
    throw new Error("useToolCallSheet must be used within a ToolCallSheetProvider");
  }
  return context;
}

// ----- Custom Background Component -----

function CustomSheetBackground({ style }: BottomSheetBackgroundProps) {
  const { theme } = useUnistyles();
  const containerStyle = useMemo(
    () => [style, { backgroundColor: theme.colors.surface2, borderRadius: 16 }],
    [style, theme.colors.surface2],
  );
  return <Animated.View pointerEvents="none" style={containerStyle} />;
}

// ----- Provider Component -----

interface ToolCallSheetProviderProps {
  findToolCall: FindToolCall;
  children: ReactNode;
}

const SNAP_POINTS = ["60%", "95%"];
const TALL = 1;

export function ToolCallSheetProvider({ findToolCall, children }: ToolCallSheetProviderProps) {
  const { theme } = useUnistyles();
  const [opened, setOpened] = React.useState<OpenedToolCall | null>(null);
  const [isSheetOpen, setIsSheetOpen] = React.useState(false);
  const [detent, setDetent] = React.useState(-1);

  const openToolCall = useCallback((itemId: string, call: ToolCallSource) => {
    const isWriting = isToolCallRunning(call.status) && isGrowingText(toolCallDetailOf(call));
    setOpened({ itemId, call, isWriting });
    setIsSheetOpen(true);
  }, []);

  const closeToolCall = useCallback(() => {
    setIsSheetOpen(false);
  }, []);

  const {
    sheetRef: bottomSheetRef,
    handleSheetChange,
    handleSheetDismiss,
  } = useIsolatedBottomSheetVisibility({
    visible: isSheetOpen,
    onClose: closeToolCall,
  });

  const handleDetentChange = useCallback(
    (index: number) => {
      setDetent(index);
      handleSheetChange(index);
    },
    [handleSheetChange],
  );

  const handleToolCallSheetDismiss = useCallback(() => {
    handleSheetDismiss();
    setOpened(null);
    setDetent(-1);
  }, [handleSheetDismiss]);

  const renderBackdrop = useCallback(
    (props: React.ComponentProps<typeof BottomSheetBackdrop>) => (
      <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
    ),
    [],
  );

  const contextValue = useMemo(
    () => ({ openToolCall, closeToolCall }),
    [openToolCall, closeToolCall],
  );

  const handleIndicatorStyle = useMemo(
    () => ({ backgroundColor: theme.colors.palette.zinc[600] }),
    [theme.colors.palette.zinc],
  );

  return (
    <ToolCallSheetContext.Provider value={contextValue}>
      {children}
      <IsolatedBottomSheetModal
        ref={bottomSheetRef}
        snapPoints={SNAP_POINTS}
        index={opened?.isWriting ? TALL : 0}
        enableDynamicSizing={false}
        onChange={handleDetentChange}
        onDismiss={handleToolCallSheetDismiss}
        backdropComponent={renderBackdrop}
        enablePanDownToClose
        backgroundComponent={CustomSheetBackground}
        handleIndicatorStyle={handleIndicatorStyle}
      >
        {opened ? (
          <ToolCallSheetContent
            key={opened.itemId}
            opened={opened}
            findToolCall={findToolCall}
            // Below its tall detent, and until it gets there, a sheet holds its scroller still.
            canScroll={detent === TALL}
            onClose={closeToolCall}
          />
        ) : null}
      </IsolatedBottomSheetModal>
    </ToolCallSheetContext.Provider>
  );
}

// ----- Sheet Content Component -----

interface ToolCallSheetContentProps {
  opened: OpenedToolCall;
  findToolCall: FindToolCall;
  canScroll: boolean;
  onClose: () => void;
}

/** The opened call as the chat has it now; as it last was once the chat no longer has it. */
function useCurrentCall({ itemId, call }: OpenedToolCall, findToolCall: FindToolCall) {
  const shown = useRef(call);
  shown.current = findToolCall(itemId, shown.current) ?? shown.current;
  return shown.current;
}

function ToolCallSheetContent({
  opened,
  findToolCall,
  canScroll,
  onClose,
}: ToolCallSheetContentProps) {
  const { theme } = useUnistyles();
  const call = useCurrentCall(opened, findToolCall);
  const { presentation } = useToolCallPresentation(call);
  const { displayName, detail, errorText, icon: IconComponent, isLoadingDetails } = presentation;

  return (
    <View style={styles.container} testID="tool-call-sheet">
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <IconComponent size={20} color={theme.colors.foreground} />
          <Text style={styles.headerTitle} numberOfLines={1}>
            {displayName}
          </Text>
        </View>
        <Pressable onPress={onClose} style={styles.closeButton}>
          <X size={20} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>

      {/* Content */}
      <ToolCallDetailsContent
        detail={detail}
        toolName={call.toolName}
        client={call.client}
        errorText={errorText}
        fillAvailableHeight
        showLoadingSkeleton={isLoadingDetails}
        Scroller={SheetScroller}
        isWriting={opened.isWriting}
        followEnd={opened.isWriting ? canScroll : undefined}
      />
    </View>
  );
}

function SheetScroller({ children }: { children: ReactNode }) {
  return (
    <BottomSheetScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
      {children}
    </BottomSheetScrollView>
  );
}

// ----- Styles -----

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface2,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flex: 1,
  },
  headerTitle: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    flex: 1,
  },
  closeButton: {
    padding: theme.spacing[2],
  },
  content: {
    flex: 1,
    minHeight: 0,
    backgroundColor: theme.colors.surface2,
  },
  contentContainer: {
    padding: 0,
    flexGrow: 1,
  },
}));
