// Coordinates the model sees are pixels of the last screenshot it got (longest edge ≤ 1280,
// optionally a region). The device works in its own screen pixels (ADR-0072 §4).
import {
  DEVICE_SCREENSHOT_MAX_EDGE,
  type DeviceScreen,
} from "@jagentdesk/protocol/remote-devices/wire";

export interface ScreenshotMapping {
  /** JPEG size. */
  width: number;
  height: number;
  /** Device pixels the JPEG covers. */
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
}

/** The mapping of a full-screen screenshot, for calls made before any screenshot. */
export function fullScreenMapping(
  screen: DeviceScreen,
  maxEdge = DEVICE_SCREENSHOT_MAX_EDGE,
): ScreenshotMapping {
  const scale = Math.min(1, maxEdge / Math.max(screen.width, screen.height));
  return {
    width: Math.max(1, Math.round(screen.width * scale)),
    height: Math.max(1, Math.round(screen.height * scale)),
    sourceX: 0,
    sourceY: 0,
    sourceWidth: screen.width,
    sourceHeight: screen.height,
  };
}

/** Image pixel → device pixel (rounded, clamped into the covered area). */
export function toDevicePoint(
  mapping: ScreenshotMapping,
  x: number,
  y: number,
): { x: number; y: number } {
  const dx = mapping.sourceX + (x * mapping.sourceWidth) / mapping.width;
  const dy = mapping.sourceY + (y * mapping.sourceHeight) / mapping.height;
  return {
    x: Math.round(
      Math.min(Math.max(dx, mapping.sourceX), mapping.sourceX + mapping.sourceWidth - 1),
    ),
    y: Math.round(
      Math.min(Math.max(dy, mapping.sourceY), mapping.sourceY + mapping.sourceHeight - 1),
    ),
  };
}

/** Device pixel → image pixel (for UI-tree bounds shown to the model). */
export function toImagePoint(
  mapping: ScreenshotMapping,
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: Math.round(((x - mapping.sourceX) * mapping.width) / mapping.sourceWidth),
    y: Math.round(((y - mapping.sourceY) * mapping.height) / mapping.sourceHeight),
  };
}
