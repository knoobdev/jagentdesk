// Spec 04 §27f: pure helpers for the phone view of desktop browser tabs.

/**
 * The tab's file relative to the workspace root when it lies inside the project, else null. A
 * project file opens in this client's file viewer; anything else is a web page.
 */
export function projectFilePath(
  filePath: string | undefined,
  workspaceRoot: string | null | undefined,
): string | null {
  if (!filePath || !workspaceRoot) return null;
  const root = workspaceRoot.replace(/[\\/]+$/, "");
  if (!filePath.startsWith(`${root}/`)) return null;
  const relative = filePath.slice(root.length + 1);
  return relative.split("/").includes("..") ? null : relative;
}

export interface FrameBox {
  /** Displayed image rectangle inside the view, in view points. */
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where a `contain`-fitted frame sits inside a view of the given size. */
export function containedFrameBox(input: {
  viewWidth: number;
  viewHeight: number;
  frameWidth: number;
  frameHeight: number;
}): FrameBox {
  const { viewWidth, viewHeight, frameWidth, frameHeight } = input;
  if (viewWidth <= 0 || viewHeight <= 0 || frameWidth <= 0 || frameHeight <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  const scale = Math.min(viewWidth / frameWidth, viewHeight / frameHeight);
  const width = frameWidth * scale;
  const height = frameHeight * scale;
  return { left: (viewWidth - width) / 2, top: (viewHeight - height) / 2, width, height };
}

/** A point in the view as a fraction of the frame, or null outside it. */
export function framePoint(
  box: FrameBox,
  point: { x: number; y: number },
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const x = (point.x - box.left) / box.width;
  const y = (point.y - box.top) / box.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

/** Movement below this many points is a tap, not a swipe. */
export const TAP_SLOP = 8;

export type ViewGesture =
  | { kind: "tap"; x: number; y: number }
  | { kind: "scroll"; x: number; y: number; deltaX: number; deltaY: number };

/**
 * A finished touch on the frame: a tap where it landed, or a scroll the opposite way of the swipe
 * (content follows the finger), as fractions of the frame.
 */
export function gestureFromTouch(input: {
  box: FrameBox;
  start: { x: number; y: number };
  end: { x: number; y: number };
}): ViewGesture | null {
  const { box, start, end } = input;
  const origin = framePoint(box, start);
  if (!origin) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.hypot(dx, dy) < TAP_SLOP) return { kind: "tap", x: origin.x, y: origin.y };
  return {
    kind: "scroll",
    x: origin.x,
    y: origin.y,
    deltaX: clamp(-dx / box.width, -10, 10),
    deltaY: clamp(-dy / box.height, -10, 10),
  };
}

function clamp(value: number, min: number, max: number): number {
  // `|| 0` turns -0 (no movement on an axis) into 0.
  return Math.min(max, Math.max(min, value)) || 0;
}
