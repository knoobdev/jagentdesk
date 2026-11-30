import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { View } from "react-native";
import { clientToDevice, TOUCH_LONG_PRESS_MS, TOUCH_SLOP, wheelPixels } from "./pointer";
import type { LiveStageInput, LiveStageInputState } from "./live-input";

export type { LiveStageInput, LiveStageInputState, PictureBox } from "./live-input";

// Remote-desktop input on Electron and browsers (ADR-0076 §2). On web a React Native View ref is
// its DOM element. Mouse and pen: press/release go out as `button_down`/`button_up` when the device
// takes them (so the device sees a held button while the pointer moves: drag-select, window drags,
// and its own double-click timing), otherwise as one click or drag on release. Every move over the
// picture goes out coalesced (the device pointer follows; the app draws its pointer locally at
// once). The wheel scrolls; the right and middle buttons reach the device instead of the browser
// menu. Pointer lock turns mouse motion into relative moves of a virtual pointer. Touch on a phone
// browser: tap = click, hold = right click (long press on phones), one-finger drag = drag (swipe
// on phones), two fingers = scroll, pinch = zoom the view.

const BUTTONS = ["left", "middle", "right"] as const;
type Button = (typeof BUTTONS)[number];

interface TouchState {
  startX: number;
  startY: number;
  startMs: number;
  moved: boolean;
  /** A computer target got `button_down` for a one-finger drag. */
  dragging: boolean;
  longPressed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

// oxlint-disable-next-line max-lines-per-function -- one DOM event table for the stage
export function useLiveStageInput(
  ref: RefObject<View | null>,
  input: LiveStageInput,
): LiveStageInputState {
  const latest = useRef(input);
  latest.current = input;
  const locked = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const element = ref.current as unknown as HTMLElement | null;
    if (!element) return undefined;
    const held = new Map<number, { button: Button; startX: number; startY: number; t: number }>();
    const touches = new Map<number, { x: number; y: number }>();
    let touch: TouchState | null = null;
    let twoFinger: { x: number; y: number; distance: number } | null = null;

    const map = (x: number, y: number, clamp = false) => {
      const picture = latest.current.picture();
      if (!picture) return null;
      if (locked.current) return locked.current;
      return clientToDevice({ x, y }, picture.box, picture.source, clamp);
    };

    // ── Mouse and pen ───────────────────────────────────────────────
    const onMouseDown = (event: MouseEvent) => {
      // Keep focus where it is; the hidden field takes it on release (keyboard-sink).
      if (latest.current.enabled && latest.current.holdFocus) event.preventDefault();
    };
    const onPointerDown = (event: PointerEvent) => {
      const current = latest.current;
      if (!current.enabled) return;
      if (event.pointerType === "touch") return onTouchDown(event);
      const at = map(event.clientX, event.clientY);
      if (!at) return;
      const button = BUTTONS[event.button] ?? "left";
      held.set(event.pointerId, {
        button,
        startX: event.clientX,
        startY: event.clientY,
        t: Date.now(),
      });
      element.setPointerCapture?.(event.pointerId);
      if (current.pointerButtons && !current.touchTarget)
        current.send({ kind: "button_down", ...at, button });
    };
    const onPointerMove = (event: PointerEvent) => {
      const current = latest.current;
      if (!current.enabled) return;
      if (event.pointerType === "touch") return onTouchMove(event);
      if (locked.current) {
        const picture = current.picture();
        if (!picture) return;
        const scale = picture.source.width / Math.max(picture.box.width, 1);
        locked.current = {
          x: Math.min(
            picture.source.width - 1,
            Math.max(0, locked.current.x + event.movementX * scale),
          ),
          y: Math.min(
            picture.source.height - 1,
            Math.max(0, locked.current.y + event.movementY * scale),
          ),
        };
      }
      const dragging = held.has(event.pointerId);
      const at = map(event.clientX, event.clientY, dragging);
      current.pointer(at);
      // A phone target gets its swipe on release; a computer's pointer follows every move.
      if (at && !current.touchTarget) current.move(at);
    };
    const onPointerUp = (event: PointerEvent) => {
      const current = latest.current;
      if (event.pointerType === "touch") return onTouchUp(event);
      const press = held.get(event.pointerId);
      held.delete(event.pointerId);
      element.releasePointerCapture?.(event.pointerId);
      if (!press || !current.enabled) return;
      current.pressed();
      const at = map(event.clientX, event.clientY, true);
      if (!at) return;
      if (current.pointerButtons && !current.touchTarget) {
        current.send({ kind: "button_up", ...at, button: press.button });
        return;
      }
      const start = map(press.startX, press.startY, true) ?? at;
      const moved = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      const durationMs = Math.max(50, Math.min(10_000, Date.now() - press.t));
      if (current.touchTarget) {
        current.send(
          moved < TOUCH_SLOP
            ? { kind: "tap", ...at }
            : { kind: "swipe", from: start, to: at, durationMs },
        );
        return;
      }
      current.send(
        moved < TOUCH_SLOP
          ? {
              kind: "click",
              ...at,
              button: press.button,
              count: Math.min(3, Math.max(1, event.detail || 1)),
            }
          : { kind: "drag", from: start, to: at, button: press.button, durationMs },
      );
    };
    const onPointerLeave = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && !locked.current) latest.current.pointer(null);
    };
    const onContextMenu = (event: MouseEvent) => {
      if (latest.current.enabled) event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      const current = latest.current;
      if (!current.enabled) return;
      event.preventDefault();
      if (event.ctrlKey) {
        // Trackpad pinch (and Ctrl+wheel) zooms the view, as in a remote desktop client.
        current.pinch(Math.exp(-event.deltaY / 200));
        return;
      }
      const at = map(event.clientX, event.clientY);
      if (!at) return;
      const page = element.clientHeight || 600;
      current.scroll(
        at,
        wheelPixels(event.deltaX, event.deltaMode, page),
        wheelPixels(event.deltaY, event.deltaMode, page),
      );
    };

    // ── Touch (phone browsers) ──────────────────────────────────────
    const onTouchDown = (event: PointerEvent) => {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      element.setPointerCapture?.(event.pointerId);
      if (touches.size === 2) {
        cancelTouch();
        const [a, b] = [...touches.values()];
        twoFinger = {
          x: (a!.x + b!.x) / 2,
          y: (a!.y + b!.y) / 2,
          distance: Math.hypot(a!.x - b!.x, a!.y - b!.y),
        };
        return;
      }
      if (touches.size > 2) return;
      const state: TouchState = {
        startX: event.clientX,
        startY: event.clientY,
        startMs: Date.now(),
        moved: false,
        dragging: false,
        longPressed: false,
        timer: null,
      };
      state.timer = setTimeout(() => {
        state.timer = null;
        if (touch !== state || state.moved) return;
        state.longPressed = true;
        const at = map(state.startX, state.startY);
        if (!at) return;
        const current = latest.current;
        current.send(
          current.touchTarget
            ? { kind: "long_press", ...at, durationMs: TOUCH_LONG_PRESS_MS }
            : { kind: "click", ...at, button: "right", count: 1 },
        );
      }, TOUCH_LONG_PRESS_MS);
      touch = state;
    };
    const cancelTouch = () => {
      if (touch?.timer) clearTimeout(touch.timer);
      if (touch?.dragging) {
        const at = map(touch.startX, touch.startY, true);
        if (at) latest.current.send({ kind: "button_up", ...at, button: "left" });
      }
      touch = null;
    };
    const onTouchMove = (event: PointerEvent) => {
      if (!touches.has(event.pointerId)) return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const current = latest.current;
      if (twoFinger && touches.size === 2) {
        const [a, b] = [...touches.values()];
        const x = (a!.x + b!.x) / 2;
        const y = (a!.y + b!.y) / 2;
        const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        const at = map(x, y, true);
        // Natural scrolling: fingers moving up move the content up.
        if (at) current.scroll(at, twoFinger.x - x, twoFinger.y - y);
        if (twoFinger.distance > 0 && Math.abs(distance / twoFinger.distance - 1) > 0.02) {
          current.pinch(distance / twoFinger.distance);
          twoFinger.distance = distance;
        }
        twoFinger.x = x;
        twoFinger.y = y;
        return;
      }
      if (!touch || touch.longPressed) return;
      if (
        !touch.moved &&
        Math.hypot(event.clientX - touch.startX, event.clientY - touch.startY) < TOUCH_SLOP
      )
        return;
      if (!touch.moved) {
        touch.moved = true;
        if (touch.timer) clearTimeout(touch.timer);
        touch.timer = null;
        const start = map(touch.startX, touch.startY);
        if (start && current.pointerButtons && !current.touchTarget) {
          touch.dragging = true;
          current.send({ kind: "button_down", ...start, button: "left" });
        }
      }
      if (touch.dragging) {
        const at = map(event.clientX, event.clientY, true);
        if (at) current.move(at);
      }
    };
    const onTouchUp = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      const current = latest.current;
      if (twoFinger) {
        if (touches.size < 2) twoFinger = null;
        return;
      }
      const state = touch;
      touch = null;
      if (!state || !current.enabled) return;
      if (state.timer) clearTimeout(state.timer);
      current.pressed();
      if (state.longPressed) return;
      const at = map(event.clientX, event.clientY, true);
      const start = map(state.startX, state.startY, true);
      if (!at || !start) return;
      if (state.dragging) {
        current.send({ kind: "button_up", ...at, button: "left" });
        return;
      }
      const durationMs = Math.max(50, Math.min(10_000, Date.now() - state.startMs));
      if (!state.moved)
        current.send(
          current.touchTarget
            ? { kind: "tap", ...start }
            : { kind: "click", ...start, button: "left", count: 1 },
        );
      else
        current.send(
          current.touchTarget
            ? { kind: "swipe", from: start, to: at, durationMs }
            : { kind: "drag", from: start, to: at, button: "left", durationMs },
        );
    };
    const onTouchCancel = (event: PointerEvent) => {
      if (event.pointerType !== "touch") {
        held.delete(event.pointerId);
        return;
      }
      touches.delete(event.pointerId);
      if (touches.size < 2) twoFinger = null;
      cancelTouch();
    };
    const onLockChange = () => {
      if (document.pointerLockElement !== element) locked.current = null;
    };

    // Touch gestures are ours, not the browser's (no page scroll or zoom over the view).
    element.style.touchAction = "none";
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("pointermove", onPointerMove);
    element.addEventListener("pointerup", onPointerUp);
    element.addEventListener("pointercancel", onTouchCancel);
    element.addEventListener("pointerleave", onPointerLeave);
    element.addEventListener("contextmenu", onContextMenu);
    element.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("pointerlockchange", onLockChange);
    return () => {
      cancelTouch();
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerup", onPointerUp);
      element.removeEventListener("pointercancel", onTouchCancel);
      element.removeEventListener("pointerleave", onPointerLeave);
      element.removeEventListener("contextmenu", onContextMenu);
      element.removeEventListener("wheel", onWheel);
      document.removeEventListener("pointerlockchange", onLockChange);
    };
  }, [ref]);

  const lockPointer = useCallback(() => {
    const element = ref.current as unknown as HTMLElement | null;
    const picture = latest.current.picture();
    if (!element || !picture || typeof element.requestPointerLock !== "function") return;
    locked.current = {
      x: Math.round(picture.source.width / 2),
      y: Math.round(picture.source.height / 2),
    };
    latest.current.pointer(locked.current);
    void Promise.resolve(element.requestPointerLock()).catch(() => {
      locked.current = null;
    });
  }, [ref]);

  return useMemo(
    () => ({
      handlesPointer: true,
      lockPointer:
        typeof document !== "undefined" && "pointerLockElement" in document ? lockPointer : null,
    }),
    [lockPointer],
  );
}
