// Monitors of a multi-display device as agents name them (ADR-0082 §3). A `display` argument is
// the number device_list shows ("1" = the first listed), the device's own display id, or "all"
// for every monitor stitched at its `x`/`y`. The device sorts nothing: numbers follow the order
// of `displays` in its hello, which the app's "Display {{n}}" labels use too.
import type { DeviceDisplay, DeviceFeatures } from "@jagentdesk/protocol/remote-devices/wire";
import { DeviceToolError } from "./types.js";

export const ALL_DISPLAYS = "all";

/** One display (or "all") an agent call resolved to: the id the device takes and a label. */
export interface DisplayChoice {
  /** `DeviceDisplay.id`, or "all". */
  id: string;
  /** "display 2 (HDMI-1, 1280×1024)", "all displays (3200×1080)". */
  label: string;
  width: number;
  height: number;
}

/** The rectangle covering every display (desktop pixels; x/y negative left of/above the primary). */
export function displayUnion(displays: readonly DeviceDisplay[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const x0 = Math.min(...displays.map((d) => d.x));
  const y0 = Math.min(...displays.map((d) => d.y));
  const x1 = Math.max(...displays.map((d) => d.x + d.width));
  const y1 = Math.max(...displays.map((d) => d.y + d.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function describe(display: DeviceDisplay, index: number): string {
  const size = `${display.width}×${display.height}`;
  return `display ${index + 1} (${display.name ? `${display.name}, ` : ""}${size}${display.primary ? ", primary" : ""})`;
}

/**
 * Resolves an agent's `display` argument. Undefined = the device's default (its primary, the
 * hello's `screen`). Throws a message the agent can act on for an unknown display or a device
 * that cannot do it.
 */
export function resolveDisplayChoice(
  displays: readonly DeviceDisplay[] | undefined,
  features: DeviceFeatures | undefined,
  ref: string | undefined,
): DisplayChoice | undefined {
  if (ref === undefined || ref.trim() === "") return undefined;
  const wanted = ref.trim();
  const list = displays ?? [];
  if (list.length < 2 || features?.displays !== true) {
    // One screen: "1" and "all" both mean it.
    if (wanted === "1" || wanted.toLowerCase() === ALL_DISPLAYS) return undefined;
    throw new DeviceToolError("bad_display", "This device has one display; omit `display`.");
  }
  const numbers = list.map((_, i) => `"${i + 1}"`);
  if (wanted.toLowerCase() === ALL_DISPLAYS) {
    if (features.allDisplays !== true)
      throw new DeviceToolError(
        "not_supported",
        "This device agent cannot show all displays at once; update the device agent, or pass one display.",
      );
    const union = displayUnion(list);
    return {
      id: ALL_DISPLAYS,
      label: `all displays (${union.width}×${union.height})`,
      width: union.width,
      height: union.height,
    };
  }
  const index = /^\d+$/.test(wanted) ? Number(wanted) - 1 : -1;
  const byNumber = index >= 0 ? list[index] : undefined;
  const display = byNumber ?? list.find((d) => d.id === wanted);
  if (!display)
    throw new DeviceToolError(
      "bad_display",
      `No display "${wanted}" on this device. Use ${numbers.join(", ")}${features.allDisplays === true ? ' or "all"' : ""} (see device_list).`,
    );
  const at = list.indexOf(display);
  return {
    id: display.id,
    label: describe(display, at),
    width: display.width,
    height: display.height,
  };
}

/** The `displays` entry of device_list: what an agent passes and where each monitor sits. */
export function displaysForTools(
  displays: readonly DeviceDisplay[] | undefined,
): Array<Record<string, unknown>> | undefined {
  if (!displays || displays.length < 2) return undefined;
  return displays.map((d, i) => ({
    display: String(i + 1),
    ...(d.name ? { name: d.name } : {}),
    width: d.width,
    height: d.height,
    x: d.x,
    y: d.y,
    ...(d.primary ? { primary: true } : {}),
  }));
}
