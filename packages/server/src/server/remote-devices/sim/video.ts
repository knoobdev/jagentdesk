/**
 * H.264 for the simulated device (ADR-0076), for tests and the UI proof only: the sim pipes its
 * grayscale screen into an `ffmpeg` child (OpenH264, constrained baseline, no B-frames) and cuts
 * the Annex-B output into access units. Real agents use the OS encoder (packages/device-agent).
 * `ffmpeg` must be on PATH; without it the sim does not announce an encoder and streams JPEG.
 *
 * ffmpeg cannot be told "IDR now" through a pipe, so a keyframe request restarts the encoder
 * (its first frame is an IDR); a bitrate change does the same.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

let ffmpegAvailable: boolean | null = null;

/** True when `ffmpeg` with libopenh264 runs here (checked once). */
export function simH264Available(): boolean {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" });
  ffmpegAvailable = probe.status === 0 && probe.stdout.includes("libopenh264");
  return ffmpegAvailable;
}

const NAL_IDR = 5;
const NAL_SPS = 7;

export interface SimAccessUnit {
  data: Uint8Array;
  keyframe: boolean;
  codecString?: string;
}

/** NAL unit types in an Annex-B buffer, with the byte offset of each start code. */
function nalStarts(bytes: Uint8Array): Array<{ offset: number; type: number; firstMb: boolean }> {
  const out: Array<{ offset: number; type: number; firstMb: boolean }> = [];
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0) continue;
    let header = -1;
    if (bytes[i + 2] === 1) header = i + 3;
    else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) header = i + 4;
    if (header < 0 || header >= bytes.length) continue;
    const type = bytes[header]! & 0x1f;
    // first_mb_in_slice is ue(v); 0 encodes as a single 1 bit, the top bit of the next byte.
    const firstMb = header + 1 < bytes.length && (bytes[header + 1]! & 0x80) !== 0;
    out.push({ offset: i, type, firstMb });
    i = header;
  }
  return out;
}

/**
 * Cuts an Annex-B byte stream into access units. A unit starts at an SPS, or at a slice whose
 * first macroblock is 0 when the unit so far already holds a slice. The last unit is cut when the
 * encoder goes quiet (`flush`), so a frame leaves as soon as ffmpeg wrote it.
 */
export class AnnexBSplitter {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array): SimAccessUnit[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
    const units: SimAccessUnit[] = [];
    const starts = nalStarts(this.buffer);
    let unitStart = starts[0]?.offset ?? 0;
    let hasSlice = false;
    for (const nal of starts) {
      const isSlice = nal.type === 1 || nal.type === NAL_IDR;
      const begins = (nal.type === NAL_SPS || (isSlice && nal.firstMb)) && hasSlice;
      if (begins) {
        units.push(toUnit(this.buffer.subarray(unitStart, nal.offset)));
        unitStart = nal.offset;
        hasSlice = false;
      }
      if (isSlice) hasSlice = true;
    }
    this.buffer = this.buffer.slice(unitStart);
    return units;
  }

  /** The bytes held so far form one complete unit (the encoder paused after writing it). */
  flush(): SimAccessUnit | null {
    if (!nalStarts(this.buffer).some((nal) => nal.type === 1 || nal.type === NAL_IDR)) return null;
    const unit = toUnit(this.buffer);
    this.buffer = new Uint8Array(0);
    return unit;
  }
}

function toUnit(bytes: Uint8Array): SimAccessUnit {
  const data = bytes.slice();
  const nals = nalStarts(data);
  const keyframe = nals.some((nal) => nal.type === NAL_IDR);
  const sps = nals.find((nal) => nal.type === NAL_SPS);
  let codecString: string | undefined;
  if (sps) {
    const header = data[sps.offset + 2] === 1 ? sps.offset + 3 : sps.offset + 4;
    const hex = (value: number) => value.toString(16).padStart(2, "0").toUpperCase();
    codecString = `avc1.${hex(data[header + 1]!)}${hex(data[header + 2]!)}${hex(data[header + 3]!)}`;
  }
  return { data, keyframe, ...(codecString ? { codecString } : {}) };
}

export interface SimEncoderOptions {
  width: number;
  height: number;
  fps: number;
  kbps: number;
  onUnit: (unit: SimAccessUnit, inputIndex: number) => void;
  onExit?: (error: string | null) => void;
}

/** One ffmpeg encoder process; write grayscale frames of `width × height`. */
export class SimH264Encoder {
  private readonly child: ChildProcess;
  private readonly splitter = new AnnexBSplitter();
  private quiet: ReturnType<typeof setTimeout> | null = null;
  private written = 0;
  private emitted = 0;
  private closed = false;

  constructor(private readonly options: SimEncoderOptions) {
    const { width, height, fps, kbps } = options;
    this.child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-s",
        `${width}x${height}`,
        "-r",
        String(Math.round(fps)),
        "-i",
        "pipe:0",
        "-c:v",
        "libopenh264",
        "-profile:v",
        "constrained_baseline",
        "-b:v",
        `${Math.round(kbps)}k`,
        "-maxrate",
        `${Math.round(kbps)}k`,
        "-g",
        String(Math.round(fps * 4)),
        "-bf",
        "0",
        "-pix_fmt",
        "yuv420p",
        "-flush_packets",
        "1",
        "-f",
        "h264",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stderr = "";
    this.child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2000);
    });
    this.child.stdout?.on("data", (chunk: Buffer) => this.receive(new Uint8Array(chunk)));
    this.child.on("exit", () => {
      this.closed = true;
      options.onExit?.(stderr.trim() || null);
    });
    this.child.stdin?.on("error", () => {});
  }

  get pending(): number {
    return this.written - this.emitted;
  }

  /** Writes one frame; false when the encoder is still busy with earlier frames. */
  write(pixels: Uint8Array): boolean {
    if (this.closed || !this.child.stdin?.writable) return false;
    if (this.pending > 2) return false;
    this.written++;
    this.child.stdin.write(pixels);
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.quiet) clearTimeout(this.quiet);
    this.child.stdin?.end();
    this.child.kill("SIGTERM");
  }

  private receive(chunk: Uint8Array): void {
    for (const unit of this.splitter.push(chunk)) this.emit(unit);
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      this.quiet = null;
      const unit = this.splitter.flush();
      if (unit) this.emit(unit);
    }, 4);
  }

  private emit(unit: SimAccessUnit): void {
    this.emitted++;
    this.options.onUnit(unit, this.emitted - 1);
  }
}
