/**
 * Synthetic screen of the simulated device: a desktop with a "Notes" editor window (text area,
 * Save button, a sensitive "Pay now" button) and a status line. Input changes the model; the
 * model renders to grayscale pixels and to a UI tree with real bounds.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { DeviceInputAction, DeviceUiNode } from "@jagentdesk/protocol/remote-devices/wire";
import { charWidth, glyph, lineHeight } from "./font.js";
import { encodeGrayJpeg } from "./jpeg.js";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function inside(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
}

export interface SimScreenOptions {
  width: number;
  height: number;
  name: string;
  /** Folder the editor saves `notes.txt` into. */
  saveDir: string;
}

export class SimScreen {
  readonly width: number;
  readonly height: number;
  /** Bumps on every visible change; caches key on it. */
  version = 1;
  text = "";
  focused = false;
  paid = 0;
  status = "Ready";
  private readonly frame: Uint8Array;
  private renderedVersion = 0;
  private readonly jpegCache = new Map<
    string,
    { version: number; jpeg: Uint8Array; width: number; height: number }
  >();
  readonly window: Rect;
  readonly titleBar: Rect;
  readonly saveButton: Rect;
  readonly payButton: Rect;
  readonly textArea: Rect;
  readonly statusLine: Rect;

  constructor(private readonly options: SimScreenOptions) {
    this.width = options.width;
    this.height = options.height;
    this.frame = new Uint8Array(this.width * this.height);
    const w = Math.round(this.width * 0.7);
    const h = Math.round(this.height * 0.72);
    this.window = {
      x: Math.round(this.width * 0.1),
      y: Math.round(this.height * 0.08),
      width: w,
      height: h,
    };
    this.titleBar = { x: this.window.x, y: this.window.y, width: w, height: 36 };
    this.saveButton = { x: this.window.x + w - 140, y: this.window.y + 48, width: 120, height: 40 };
    this.payButton = { x: this.window.x + w - 290, y: this.window.y + 48, width: 130, height: 40 };
    this.textArea = {
      x: this.window.x + 20,
      y: this.window.y + 100,
      width: w - 40,
      height: h - 150,
    };
    this.statusLine = {
      x: this.window.x + 20,
      y: this.window.y + h - 40,
      width: w - 40,
      height: 28,
    };
  }

  get savePath(): string {
    return path.join(this.options.saveDir, "notes.txt");
  }

  /** Applies one input action in device pixels. */
  apply(action: DeviceInputAction): void {
    switch (action.kind) {
      case "click":
      case "tap":
      case "long_press":
        this.press(action.x, action.y);
        break;
      case "type":
        if (this.focused) this.text += action.text;
        break;
      case "key":
        for (const chord of action.keys) this.key(chord.toLowerCase());
        break;
      default:
        break;
    }
    this.version++;
  }

  open(what: { app?: string; url?: string }): void {
    this.status = what.url ? `Opened ${what.url}` : `Opened ${what.app}`;
    if (what.app?.toLowerCase().includes("notes")) this.focused = true;
    this.version++;
  }

  button(name: string): void {
    if (name === "home" || name === "back") this.focused = false;
    this.status = `Button ${name}`;
    this.version++;
  }

  private press(x: number, y: number): void {
    if (inside(this.saveButton, x, y)) this.save();
    else if (inside(this.payButton, x, y)) {
      this.paid++;
      this.status = `Paid ${this.paid}`;
    } else this.focused = inside(this.textArea, x, y);
  }

  private key(chord: string): void {
    if (chord === "ctrl+s" || chord === "cmd+s") {
      this.save();
      return;
    }
    if (!this.focused) return;
    if (chord === "enter") this.text += "\n";
    else if (chord === "backspace") this.text = this.text.slice(0, -1);
    else if (chord === "tab") this.text += "  ";
  }

  save(): void {
    writeFileSync(this.savePath, this.text);
    this.status = "Saved notes.txt";
  }

  uiTree(filter?: string, maxNodes = 5000): { nodes: DeviceUiNode[]; truncated: boolean } {
    const nodes: DeviceUiNode[] = [
      {
        id: "win",
        parentId: null,
        depth: 0,
        role: "window",
        label: "Notes - notes.txt",
        bounds: this.window,
        enabled: true,
      },
      {
        id: "title",
        parentId: "win",
        depth: 1,
        role: "text",
        text: "Notes - notes.txt",
        bounds: this.titleBar,
      },
      {
        id: "pay",
        parentId: "win",
        depth: 1,
        role: "button",
        text: "Pay now",
        bounds: this.payButton,
        clickable: true,
        enabled: true,
      },
      {
        id: "save",
        parentId: "win",
        depth: 1,
        role: "button",
        text: "Save",
        bounds: this.saveButton,
        clickable: true,
        enabled: true,
      },
      {
        id: "editor",
        parentId: "win",
        depth: 1,
        role: "text_field",
        label: "Note text",
        value: this.text.slice(0, 2000),
        bounds: this.textArea,
        clickable: true,
        enabled: true,
        focused: this.focused,
      },
      {
        id: "status",
        parentId: "win",
        depth: 1,
        role: "text",
        text: this.status,
        bounds: this.statusLine,
      },
    ];
    const wanted = filter?.toLowerCase();
    const kept = wanted
      ? nodes.filter((node) =>
          [node.text, node.label, node.value].some((value) =>
            value?.toLowerCase().includes(wanted),
          ),
        )
      : nodes;
    return { nodes: kept.slice(0, maxNodes), truncated: kept.length > maxNodes };
  }

  /** JPEG of `region` (device pixels, default whole screen) scaled so its longest edge ≤ maxEdge. */
  screenshot(params: { maxEdge: number; quality: number; region?: Rect }) {
    const region = this.clampRegion(params.region);
    const scale = Math.min(1, params.maxEdge / Math.max(region.width, region.height));
    const width = Math.max(1, Math.round(region.width * scale));
    const height = Math.max(1, Math.round(region.height * scale));
    const cacheKey = `${region.x},${region.y},${region.width},${region.height},${width},${params.quality}`;
    const cached = this.jpegCache.get(cacheKey);
    if (cached && cached.version === this.version) return { ...cached, region };
    this.render();
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const sy = region.y + Math.min(region.height - 1, Math.floor(y / scale));
      for (let x = 0; x < width; x++) {
        const sx = region.x + Math.min(region.width - 1, Math.floor(x / scale));
        pixels[y * width + x] = this.frame[sy * this.width + sx]!;
      }
    }
    const jpeg = encodeGrayJpeg({ pixels, width, height, quality: params.quality });
    this.jpegCache.set(cacheKey, { version: this.version, jpeg, width, height });
    if (this.jpegCache.size > 8) this.jpegCache.delete(this.jpegCache.keys().next().value!);
    return { jpeg, width, height, region };
  }

  private clampRegion(region?: Rect): Rect {
    if (!region) return { x: 0, y: 0, width: this.width, height: this.height };
    const x = Math.max(0, Math.min(this.width - 1, Math.round(region.x)));
    const y = Math.max(0, Math.min(this.height - 1, Math.round(region.y)));
    return {
      x,
      y,
      width: Math.max(1, Math.min(this.width - x, Math.round(region.width))),
      height: Math.max(1, Math.min(this.height - y, Math.round(region.height))),
    };
  }

  private fill(rect: Rect, value: number): void {
    for (let y = Math.max(0, rect.y); y < Math.min(this.height, rect.y + rect.height); y++)
      this.frame.fill(
        value,
        y * this.width + Math.max(0, rect.x),
        y * this.width + Math.min(this.width, rect.x + rect.width),
      );
  }

  private drawText(
    text: string,
    x: number,
    y: number,
    value: number,
    scale: number,
    maxWidth: number,
  ): void {
    let cx = x;
    for (const char of text) {
      if (cx + charWidth(scale) > x + maxWidth) break;
      const rows = glyph(char);
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if (rows[row]![col])
            this.fill(
              { x: cx + col * scale, y: y + row * scale, width: scale, height: scale },
              value,
            );
      cx += charWidth(scale);
    }
  }

  private render(): void {
    if (this.renderedVersion === this.version) return;
    this.renderedVersion = this.version;
    this.frame.fill(170);
    this.fill({ x: 0, y: this.height - 40, width: this.width, height: 40 }, 50);
    this.drawText(
      `SIM DESKTOP ${this.options.name}`,
      16,
      this.height - 30,
      230,
      2,
      this.width - 32,
    );
    this.fill(this.window, 235);
    this.fill(this.titleBar, 70);
    this.drawText(
      "NOTES - NOTES.TXT",
      this.titleBar.x + 12,
      this.titleBar.y + 11,
      250,
      2,
      this.titleBar.width - 24,
    );
    this.fill(this.payButton, 110);
    this.drawText(
      "PAY NOW",
      this.payButton.x + 18,
      this.payButton.y + 13,
      255,
      2,
      this.payButton.width,
    );
    this.fill(this.saveButton, 90);
    this.drawText(
      "SAVE",
      this.saveButton.x + 36,
      this.saveButton.y + 13,
      255,
      2,
      this.saveButton.width,
    );
    this.fill(this.textArea, this.focused ? 255 : 245);
    const lines = this.text.split("\n");
    const visible = Math.floor(this.textArea.height / lineHeight(2)) - 1;
    lines.slice(-visible).forEach((line, index) => {
      this.drawText(
        line,
        this.textArea.x + 10,
        this.textArea.y + 10 + index * lineHeight(2),
        20,
        2,
        this.textArea.width - 20,
      );
    });
    this.drawText(
      this.status,
      this.statusLine.x,
      this.statusLine.y + 6,
      40,
      2,
      this.statusLine.width,
    );
  }
}
