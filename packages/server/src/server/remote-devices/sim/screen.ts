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

function capital(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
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
  /** Device pointer (input coordinates); moves do not redraw the picture (ADR-0076 cursor). */
  pointer = { x: 0, y: 0 };
  /** Selected range of `text` (drag-select, double-click, Ctrl+A). */
  selection: { start: number; end: number } | null = null;
  /** The device clipboard (text only). */
  clipboard = "";
  /** Called when Ctrl/Cmd+C puts text on the clipboard. */
  onClipboard: ((text: string) => void) | null = null;
  /** Frames of the moving block (`tick`), for a screen that changes all the time. */
  animationFrame = 0;
  private held: { button: string; anchor: number | null } | null = null;
  private lastPress: { x: number; y: number; atMs: number } | null = null;
  private scrolled = 0;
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
  // oxlint-disable-next-line complexity -- one case per input kind
  apply(action: DeviceInputAction): void {
    if ("x" in action) this.pointer = { x: action.x, y: action.y };
    switch (action.kind) {
      case "move":
        if (!this.held || this.held.anchor === null) return;
        this.extendSelection(this.held.anchor, action.x, action.y);
        break;
      case "button_down": {
        // Like a desktop OS: a second press close in time and place is a double click.
        const now = Date.now();
        const last = this.lastPress;
        const double =
          action.button === "left" &&
          last !== null &&
          now - last.atMs < 500 &&
          Math.hypot(action.x - last.x, action.y - last.y) < 6;
        this.lastPress = action.button === "left" ? { x: action.x, y: action.y, atMs: now } : null;
        this.held = {
          button: action.button,
          anchor: action.button === "left" && !double ? this.indexAt(action.x, action.y) : null,
        };
        if (action.button === "left") {
          this.press(action.x, action.y);
          if (double) this.selectWordAt(action.x, action.y);
          else this.selection = null;
        }
        break;
      }
      case "button_up":
        if (this.held?.anchor != null) this.extendSelection(this.held.anchor, action.x, action.y);
        this.held = null;
        if (action.button !== "left") this.status = `${capital(action.button)} click`;
        break;
      case "click":
        if (action.button !== "left") {
          this.status = `${capital(action.button)} click at ${Math.round(action.x)},${Math.round(action.y)}`;
          break;
        }
        this.press(action.x, action.y);
        if (action.count >= 2) this.selectWordAt(action.x, action.y);
        else this.selection = null;
        break;
      case "drag": {
        const anchor = this.indexAt(action.from.x, action.from.y);
        this.press(action.from.x, action.from.y);
        if (anchor !== null) this.extendSelection(anchor, action.to.x, action.to.y);
        break;
      }
      case "scroll":
        this.scrolled += action.dy;
        this.status = `Scrolled ${Math.round(this.scrolled * 10) / 10}`;
        break;
      case "tap":
      case "long_press":
        this.press(action.x, action.y);
        break;
      case "type":
        if (this.focused) this.insert(action.text);
        break;
      case "key":
        for (const chord of action.keys) this.key(chord.toLowerCase());
        break;
      default:
        break;
    }
    this.version++;
  }

  /** Puts text on the clipboard as the host's clipboard sync does (no `onClipboard` echo). */
  setClipboard(text: string): void {
    this.clipboard = text;
  }

  /** One step of the moving block. */
  tick(): void {
    this.animationFrame++;
    this.version++;
  }

  private insert(text: string): void {
    if (this.selection && this.selection.end > this.selection.start) {
      this.text =
        this.text.slice(0, this.selection.start) + text + this.text.slice(this.selection.end);
      this.selection = null;
    } else this.text += text;
  }

  private lineLayout(): { lines: string[]; first: number; starts: number[] } {
    const lines = this.text.split("\n");
    const visible = Math.floor(this.textArea.height / lineHeight(2)) - 1;
    const first = Math.max(0, lines.length - visible);
    const starts: number[] = [];
    let offset = 0;
    for (const line of lines) {
      starts.push(offset);
      offset += line.length + 1;
    }
    return { lines, first, starts };
  }

  /** Character index of `text` under a point of the editor, or null outside it. */
  indexAt(x: number, y: number): number | null {
    if (!inside(this.textArea, x, y)) return null;
    const { lines, first, starts } = this.lineLayout();
    const row = Math.floor((y - this.textArea.y - 10) / lineHeight(2));
    const line = Math.min(lines.length - 1, Math.max(0, first + row));
    const col = Math.max(0, Math.round((x - this.textArea.x - 10) / charWidth(2)));
    return starts[line]! + Math.min(col, lines[line]!.length);
  }

  private extendSelection(anchor: number, x: number, y: number): void {
    const clamped = {
      x: Math.min(Math.max(x, this.textArea.x), this.textArea.x + this.textArea.width - 1),
      y: Math.min(Math.max(y, this.textArea.y), this.textArea.y + this.textArea.height - 1),
    };
    const head = this.indexAt(clamped.x, clamped.y) ?? anchor;
    this.selection = { start: Math.min(anchor, head), end: Math.max(anchor, head) };
  }

  private selectWordAt(x: number, y: number): void {
    const index = this.indexAt(x, y);
    if (index === null) return;
    let start = index;
    let end = index;
    while (start > 0 && /\S/.test(this.text[start - 1]!)) start--;
    while (end < this.text.length && /\S/.test(this.text[end]!)) end++;
    this.selection = { start, end };
  }

  get selectedText(): string {
    return this.selection ? this.text.slice(this.selection.start, this.selection.end) : "";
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

  // oxlint-disable-next-line complexity -- one branch per shortcut
  private key(chord: string): void {
    if (chord === "ctrl+s" || chord === "cmd+s") {
      this.save();
      return;
    }
    if (chord === "ctrl+c" || chord === "cmd+c") {
      const copied = this.selectedText;
      if (!copied) return;
      this.clipboard = copied;
      this.status = `Copied ${copied.length} chars`;
      this.onClipboard?.(copied);
      return;
    }
    if (!this.focused) return;
    if (chord === "ctrl+v" || chord === "cmd+v") {
      this.insert(this.clipboard);
      return;
    }
    if (chord === "ctrl+a" || chord === "cmd+a") {
      this.selection = { start: 0, end: this.text.length };
      return;
    }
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

  /** The whole screen at full size, 8-bit gray, row-major (stitched "all displays" pictures). */
  grayPixels(): Uint8Array {
    this.render();
    return this.frame;
  }

  /**
   * The whole screen as 8-bit gray pixels scaled so its longest edge ≤ maxEdge, both sides even
   * (H.264 4:2:0 needs even sizes). The video encoder's input.
   */
  grayFrame(maxEdge: number): { pixels: Uint8Array; width: number; height: number } {
    this.render();
    const scale = Math.min(1, maxEdge / Math.max(this.width, this.height));
    const width = Math.max(2, Math.floor((this.width * scale) / 2) * 2);
    const height = Math.max(2, Math.floor((this.height * scale) / 2) * 2);
    const pixels = new Uint8Array(width * height);
    const sx = this.width / width;
    const sy = this.height / height;
    for (let y = 0; y < height; y++) {
      const row = Math.min(this.height - 1, Math.floor(y * sy)) * this.width;
      for (let x = 0; x < width; x++)
        pixels[y * width + x] = this.frame[row + Math.min(this.width - 1, Math.floor(x * sx))]!;
    }
    return { pixels, width, height };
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
    if (this.animationFrame > 0) {
      // A block sweeping the desktop strip under the window, and a frame counter: every frame differs.
      const strip = { y: this.window.y + this.window.height + 16, height: 48 };
      const travel = Math.max(1, this.width - 96);
      const step = (this.animationFrame * 12) % (2 * travel);
      const x = step < travel ? step : 2 * travel - step;
      // A band of moving texture: hard to compress, so the encoder's bitrate actually matters.
      const band = { y: 0, height: Math.min(160, this.window.y) };
      let seed = this.animationFrame * 2654435761;
      for (let y = band.y; y < band.y + band.height; y++) {
        const row = y * this.width;
        for (let col = 0; col < this.width; col += 4) {
          seed = (seed * 1103515245 + 12345) >>> 0;
          this.frame.fill(64 + (seed >>> 25), row + col, row + Math.min(this.width, col + 4));
        }
      }
      this.fill({ x: Math.round(x), y: strip.y, width: 96, height: strip.height }, 20);
      this.drawText(`FRAME ${this.animationFrame}`, 16, strip.y + strip.height + 8, 30, 2, 400);
    }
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
    const layout = this.lineLayout();
    const lines = layout.lines;
    const visible = Math.floor(this.textArea.height / lineHeight(2)) - 1;
    if (this.selection && this.selection.end > this.selection.start) {
      for (let row = 0; row < Math.min(visible, lines.length - layout.first); row++) {
        const line = layout.first + row;
        const from = Math.max(this.selection.start - layout.starts[line]!, 0);
        const to = Math.min(this.selection.end - layout.starts[line]!, lines[line]!.length);
        if (to <= from) continue;
        this.fill(
          {
            x: this.textArea.x + 10 + from * charWidth(2),
            y: this.textArea.y + 8 + row * lineHeight(2),
            width: (to - from) * charWidth(2),
            height: lineHeight(2),
          },
          190,
        );
      }
    }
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
