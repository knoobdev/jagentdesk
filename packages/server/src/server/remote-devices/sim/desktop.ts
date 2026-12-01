/**
 * Monitors of the simulated device (ADR-0082): one SimScreen per display, placed on a virtual
 * desktop like a real multi-monitor computer. `display: "all"` is every monitor stitched at its
 * x/y from the union's top-left; its points reach the monitor under them. Typing and keys go to
 * the monitor that last got a press (the OS focus), whatever display the request names.
 */
import type {
  DeviceDisplay,
  DeviceInputAction,
  DeviceUiNode,
} from "@jagentdesk/protocol/remote-devices/wire";
import { encodeGrayJpeg } from "./jpeg.js";
import type { SimScreen } from "./screen.js";

export const SIM_ALL_DISPLAYS = "all";

export interface SimDisplaySpec {
  width: number;
  height: number;
  /** Position on the virtual desktop; the first display is the primary one. */
  x: number;
  y: number;
  name?: string;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SimMonitor {
  id: string;
  spec: SimDisplaySpec;
  screen: SimScreen;
}

export interface SimShot {
  jpeg: Uint8Array;
  width: number;
  height: number;
  /** Area covered, in pixels of the display (or of the union for "all"). */
  region: Rect;
}

export class SimDesktop {
  /** Index into `monitors` of the one with OS focus. */
  focus = 0;

  constructor(readonly monitors: SimMonitor[]) {}

  get multi(): boolean {
    return this.monitors.length > 1;
  }

  displays(): DeviceDisplay[] {
    return this.monitors.map((monitor, index) => ({
      id: monitor.id,
      ...(monitor.spec.name ? { name: monitor.spec.name } : {}),
      x: monitor.spec.x,
      y: monitor.spec.y,
      width: monitor.spec.width,
      height: monitor.spec.height,
      scale: 1,
      primary: index === 0,
    }));
  }

  union(): Rect {
    const specs = this.monitors.map((monitor) => monitor.spec);
    const x0 = Math.min(...specs.map((s) => s.x));
    const y0 = Math.min(...specs.map((s) => s.y));
    const x1 = Math.max(...specs.map((s) => s.x + s.width));
    const y1 = Math.max(...specs.map((s) => s.y + s.height));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  /** The monitor a request names; undefined/unknown → throws for unknown ids, primary for none. */
  monitor(display: string | undefined): SimMonitor {
    if (!display) return this.monitors[0]!;
    const found = this.monitors.find((monitor) => monitor.id === display);
    if (!found)
      throw Object.assign(new Error(`display "${display}" not found`), {
        wireCode: "screen_unavailable",
      });
    return found;
  }

  /** Changes on any monitor shown by `display`. */
  version(display: string | undefined): number {
    if (display !== SIM_ALL_DISPLAYS) return this.monitor(display).screen.version;
    return this.monitors.reduce((sum, monitor) => sum + monitor.screen.version, 0);
  }

  size(display: string | undefined): { width: number; height: number } {
    if (display === SIM_ALL_DISPLAYS) return this.union();
    const { screen } = this.monitor(display);
    return { width: screen.width, height: screen.height };
  }

  screenshot(
    display: string | undefined,
    params: { maxEdge: number; quality: number; region?: Rect },
  ): SimShot {
    if (display !== SIM_ALL_DISPLAYS) return this.monitor(display).screen.screenshot(params);
    const union = this.union();
    const region = clampRect(params.region, union.width, union.height);
    const scale = Math.min(1, params.maxEdge / Math.max(region.width, region.height));
    const width = Math.max(1, Math.round(region.width * scale));
    const height = Math.max(1, Math.round(region.height * scale));
    const sources = this.monitors.map((monitor) => ({
      left: monitor.spec.x - union.x,
      top: monitor.spec.y - union.y,
      screen: monitor.screen,
      pixels: monitor.screen.grayPixels(),
    }));
    // Gaps between monitors that do not touch are black.
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const uy = region.y + Math.min(region.height - 1, Math.floor(y / scale));
      for (let x = 0; x < width; x++) {
        const ux = region.x + Math.min(region.width - 1, Math.floor(x / scale));
        for (const source of sources) {
          const sx = ux - source.left;
          const sy = uy - source.top;
          if (sx < 0 || sy < 0 || sx >= source.screen.width || sy >= source.screen.height) continue;
          pixels[y * width + x] = source.pixels[sy * source.screen.width + sx]!;
          break;
        }
      }
    }
    const jpeg = encodeGrayJpeg({ pixels, width, height, quality: params.quality });
    return { jpeg, width, height, region };
  }

  /**
   * Applies one input action in pixels of `display`. Points of "all" go to the monitor under
   * them (a drag stays on the monitor it started on); text and keys go to the focused monitor.
   * Throws for a point between monitors.
   */
  apply(display: string | undefined, action: DeviceInputAction): SimMonitor {
    if (action.kind === "type" || action.kind === "key") {
      const focused = this.monitors[this.focus]!;
      focused.screen.apply(action);
      return focused;
    }
    const at = "x" in action ? { x: action.x, y: action.y } : action.from;
    const { monitor, dx, dy } = this.locate(display, at);
    const local = shiftAction(action, dx, dy);
    if (["click", "button_down", "tap", "long_press", "drag", "swipe"].includes(action.kind))
      this.focus = this.monitors.indexOf(monitor);
    monitor.screen.apply(local);
    return monitor;
  }

  uiTree(
    display: string | undefined,
    filter: string | undefined,
    maxNodes: number,
  ): { nodes: DeviceUiNode[]; truncated: boolean } {
    if (display !== SIM_ALL_DISPLAYS) return this.monitor(display).screen.uiTree(filter, maxNodes);
    const union = this.union();
    const nodes: DeviceUiNode[] = [];
    for (const monitor of this.monitors) {
      const left = monitor.spec.x - union.x;
      const top = monitor.spec.y - union.y;
      for (const node of monitor.screen.uiTree(filter, maxNodes).nodes) {
        // Ids stay unique across monitors; bounds move into the stitched picture.
        node.id = `${monitor.id}:${node.id}`;
        if (node.parentId !== null) node.parentId = `${monitor.id}:${node.parentId}`;
        node.bounds = { ...node.bounds, x: node.bounds.x + left, y: node.bounds.y + top };
        nodes.push(node);
      }
    }
    return { nodes: nodes.slice(0, maxNodes), truncated: nodes.length > maxNodes };
  }

  /** The monitor of a point of `display`, and the shift into that monitor's pixels. */
  private locate(
    display: string | undefined,
    point: { x: number; y: number },
  ): { monitor: SimMonitor; dx: number; dy: number } {
    if (display !== SIM_ALL_DISPLAYS) return { monitor: this.monitor(display), dx: 0, dy: 0 };
    const union = this.union();
    for (const monitor of this.monitors) {
      const left = monitor.spec.x - union.x;
      const top = monitor.spec.y - union.y;
      if (
        point.x >= left &&
        point.y >= top &&
        point.x < left + monitor.spec.width &&
        point.y < top + monitor.spec.height
      )
        return { monitor, dx: -left, dy: -top };
    }
    throw Object.assign(new Error(`point ${point.x},${point.y} is between displays`), {
      wireCode: "bad_request",
    });
  }
}

function clampRect(region: Rect | undefined, width: number, height: number): Rect {
  if (!region) return { x: 0, y: 0, width, height };
  const x = Math.max(0, Math.min(width - 1, Math.round(region.x)));
  const y = Math.max(0, Math.min(height - 1, Math.round(region.y)));
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(region.width))),
    height: Math.max(1, Math.min(height - y, Math.round(region.height))),
  };
}

function shiftAction(action: DeviceInputAction, dx: number, dy: number): DeviceInputAction {
  if (dx === 0 && dy === 0) return action;
  const move = (point: { x: number; y: number }) => ({ x: point.x + dx, y: point.y + dy });
  switch (action.kind) {
    case "drag":
    case "swipe":
      return { ...action, from: move(action.from), to: move(action.to) };
    case "type":
    case "key":
      return action;
    default:
      return { ...action, ...move(action) };
  }
}
