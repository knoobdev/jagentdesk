import { SheetBackdrop } from "./sheet-backdrop";
import {
  BottomSheetScope,
  type AttachSheetContentDrag,
  type SheetContentDragGesture,
} from "@/components/ui/bottom-sheet-scope";
import { useState } from "react";
import {
  BottomSheetModal as GorhomBottomSheetModal,
  type BottomSheetModalProps,
  type BottomSheetBackdropProps,
  useBottomSheetInternal,
} from "@gorhom/bottom-sheet";
import { runOnJS, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type ElementRef,
  type ReactNode,
} from "react";
import { systemBackPress } from "./back-press";
import {
  type BottomSheetController,
  createBottomSheetVisibilityTracker,
} from "./visibility-tracker";
import { useDismissibleOverlay } from "@/components/ui/overlay-dismissal";

type GorhomBottomSheetModalMethods = ElementRef<typeof GorhomBottomSheetModal>;

/**
 * Gorhom renders sheet content in a portal outside the caller's React tree, so context
 * providers above the sheet are lost. A bridge re-wraps the content in the providers it needs.
 */
export type ContextBridge = (children: ReactNode) => ReactNode;

type IsolatedBottomSheetModalProps = Omit<
  BottomSheetModalProps,
  "enableDismissOnClose" | "stackBehavior" | "children"
> & {
  /**
   * Whether closing (drag, backdrop, Back) also dismisses, which unmounts the content. Default
   * true: the owner hears `onDismiss` and drops its state. Pass `false` for a sheet whose close the
   * owner may veto: it parks at index -1 with its content mounted, the owner hears `onClosed`,
   * and either snaps it back or unmounts it, which dismisses it from the stack.
   */
  enableDismissOnClose?: boolean;
  backdropOpacity?: number;
  children?: ReactNode;
  presentation?: "push" | "replace";
  contextBridge?: ContextBridge | null;
  /**
   * Runs when a close animation settles at the closed detent, whoever started it.
   *
   * Gorhom reports that through `onChange(-1)`, but skips `onChange` when its index bookkeeping
   * already reads -1. An interrupted mount animation leaves it there, so the next close ends where
   * it began and the owner never hears about it. Watch this signal, not `onChange`, when a close
   * the owner may veto still has to reach the owner.
   */
  onClosed?: () => void;
};

export type IsolatedBottomSheetModalRef = GorhomBottomSheetModalMethods;

export const IsolatedBottomSheetModal = forwardRef<
  IsolatedBottomSheetModalRef,
  IsolatedBottomSheetModalProps
>(function IsolatedBottomSheetModal(props, ref) {
  const {
    children,
    presentation = "push",
    contextBridge,
    backdropOpacity,
    enableDismissOnClose = true,
    onClosed,
    waitFor,
    simultaneousHandlers,
    ...bottomSheetProps
  } = props;
  const modalRef = useRef<GorhomBottomSheetModalMethods>(null);
  useImperativeHandle(
    ref,
    () => ({
      present: (...args) => modalRef.current?.present(...args),
      dismiss: (...args) => modalRef.current?.dismiss(...args),
      snapToIndex: (...args) => modalRef.current?.snapToIndex(...args),
      snapToPosition: (...args) => modalRef.current?.snapToPosition(...args),
      expand: (...args) => modalRef.current?.expand(...args),
      collapse: (...args) => modalRef.current?.collapse(...args),
      close: (...args) => modalRef.current?.close(...args),
      forceClose: (...args) => modalRef.current?.forceClose(...args),
    }),
    [],
  );
  const [contentDragGesture, setContentDragGesture] = useState<SheetContentDragGesture>();
  const attachContentDrag = useCallback<AttachSheetContentDrag>((gesture) => {
    setContentDragGesture(gesture);
    return () => setContentDragGesture((current) => (current === gesture ? undefined : current));
  }, []);
  // RNGH Android's shouldBeCancelledByActiveHandler treats a waiting ancestor's raw ACTIVE
  // state as ownership and cancels its child at activation. Simultaneity lets the child activate;
  // waitFor still keeps the sheet stationary until the child fails.
  const contentDragHandlers = useMemo(() => {
    if (!contentDragGesture) return { waitFor, simultaneousHandlers };
    return {
      waitFor: [...(waitFor ? [waitFor].flat() : []), contentDragGesture],
      simultaneousHandlers: [
        ...(simultaneousHandlers ? [simultaneousHandlers].flat() : []),
        contentDragGesture,
      ],
    };
  }, [contentDragGesture, waitFor, simultaneousHandlers]);

  const renderBackdrop = useCallback(
    (backdropProps: BottomSheetBackdropProps) => (
      <SheetBackdrop
        {...backdropProps}
        opacity={backdropOpacity}
        pressBehavior={enableDismissOnClose ? "dismiss" : "close"}
      />
    ),
    [backdropOpacity, enableDismissOnClose],
  );
  const modal = (
    <GorhomBottomSheetModal
      {...bottomSheetProps}
      ref={modalRef}
      backdropComponent={
        backdropOpacity === undefined ? bottomSheetProps.backdropComponent : renderBackdrop
      }
      enableDismissOnClose={enableDismissOnClose}
      stackBehavior={presentation}
      waitFor={contentDragHandlers.waitFor}
      simultaneousHandlers={contentDragHandlers.simultaneousHandlers}
    >
      <BottomSheetScope attachContentDrag={attachContentDrag}>
        {onClosed ? <SheetCloseSignal onClosed={onClosed} /> : null}
        {contextBridge ? contextBridge(children) : children}
      </BottomSheetScope>
    </GorhomBottomSheetModal>
  );

  return modal;
});

/**
 * Reports a close animation that settles at the closed detent — the signal Gorhom only routes
 * through `onChange(-1)`, which it drops when the sheet's current index already reads -1.
 *
 * `animatedAnimationState.nextIndex` is -1 for the whole close animation and undefined once it
 * completes. The settled position then tells a real close from a spring back and an interruption.
 */
function SheetCloseSignal({ onClosed }: { onClosed: () => void }) {
  const { animatedAnimationState, animatedDetentsState, animatedPosition } =
    useBottomSheetInternal();
  const closing = useSharedValue(false);
  useAnimatedReaction(
    () => {
      const { nextIndex } = animatedAnimationState.get();
      if (nextIndex === -1) return -1;
      return nextIndex === undefined ? 0 : 1;
    },
    (phase, previousPhase) => {
      if (phase === -1) {
        closing.value = true;
        return;
      }
      if (phase === 1) {
        closing.value = false;
        return;
      }
      if (previousPhase !== -1 || !closing.value) return;
      closing.value = false;
      const closedPosition = animatedDetentsState.get().closedDetentPosition;
      if (closedPosition === undefined) return;
      if (Math.abs(animatedPosition.value - closedPosition) < 1) runOnJS(onClosed)();
    },
    [animatedAnimationState, animatedDetentsState, animatedPosition, onClosed],
  );
  return null;
}

export function useIsolatedBottomSheetVisibility({
  visible,
  isEnabled,
  onClose,
  onBack,
}: {
  visible: boolean;
  isEnabled?: boolean;
  onClose: () => void;
  onBack?: () => boolean;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const tracker = useMemo(
    () =>
      createBottomSheetVisibilityTracker({
        onClose: () => onCloseRef.current(),
        backPress: systemBackPress,
        onBack: () => onBackRef.current?.() ?? false,
      }),
    [],
  );

  const setSheetRef = useCallback(
    (instance: IsolatedBottomSheetModalRef | null) => {
      tracker.attachController(instance as BottomSheetController | null);
    },
    [tracker],
  );

  const handleSheetChange = useCallback(
    (index: number) => tracker.handleSheetIndexChange(index),
    [tracker],
  );

  const handleSheetDismiss = useCallback(() => tracker.handleSheetDismiss(), [tracker]);

  useEffect(() => {
    tracker.syncDesired({ visible, isEnabled });
  }, [isEnabled, tracker, visible]);
  useDismissibleOverlay(visible && isEnabled !== false, onClose);

  return {
    sheetRef: setSheetRef,
    handleSheetChange,
    handleSheetDismiss,
  };
}

export { systemBackPress } from "./back-press";
