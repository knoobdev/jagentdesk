// Live device screen frames (spec 27.5, 27.7, ADR-0033). One binary WebSocket frame per JPEG:
//
//   u8  opcode (0x20)
//   u8  subscriptionId byte length (1..255)
//   …   subscriptionId (UTF-8)
//   u32 seq            (big endian, per subscription, starts at 1)
//   u16 width, u16 height (pixels of this JPEG)
//   f64 timestamp_ms   (Unix UTC milliseconds the daemon captured the frame)
//   …   JPEG bytes
//
// Only sent to clients that advertise CLIENT_CAPS.binaryScreenFrames.

export const ScreenFrameOpcode = 0x20;

export interface ScreenFrame {
  subscriptionId: string;
  seq: number;
  width: number;
  height: number;
  timestamp_ms: number;
  jpeg: Uint8Array;
}

const FIXED_AFTER_ID = 4 + 2 + 2 + 8;

export function encodeScreenFrame(frame: ScreenFrame): Uint8Array {
  const id = new TextEncoder().encode(frame.subscriptionId);
  if (id.byteLength === 0 || id.byteLength > 0xff) {
    throw new RangeError("Screen frame subscriptionId must be 1..255 bytes");
  }
  const headerLength = 2 + id.byteLength + FIXED_AFTER_ID;
  const bytes = new Uint8Array(headerLength + frame.jpeg.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  bytes[0] = ScreenFrameOpcode;
  bytes[1] = id.byteLength;
  bytes.set(id, 2);
  let offset = 2 + id.byteLength;
  view.setUint32(offset, frame.seq >>> 0);
  offset += 4;
  view.setUint16(offset, frame.width);
  offset += 2;
  view.setUint16(offset, frame.height);
  offset += 2;
  view.setFloat64(offset, frame.timestamp_ms);
  offset += 8;
  bytes.set(frame.jpeg, offset);
  return bytes;
}

export function decodeScreenFrame(bytes: Uint8Array): ScreenFrame | null {
  if (bytes.byteLength < 2 || bytes[0] !== ScreenFrameOpcode) {
    return null;
  }
  const idLength = bytes[1];
  const headerLength = 2 + idLength + FIXED_AFTER_ID;
  if (idLength === 0 || bytes.byteLength < headerLength) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const subscriptionId = new TextDecoder().decode(bytes.subarray(2, 2 + idLength));
  let offset = 2 + idLength;
  const seq = view.getUint32(offset);
  offset += 4;
  const width = view.getUint16(offset);
  offset += 2;
  const height = view.getUint16(offset);
  offset += 2;
  const timestamp_ms = view.getFloat64(offset);
  offset += 8;
  return { subscriptionId, seq, width, height, timestamp_ms, jpeg: bytes.subarray(offset) };
}

// H.264 live video for one screen subscription (ADR-0080; the packet shape of the Remote devices
// viewer, ADR-0076). One binary WebSocket frame per access unit:
//
//   u8  opcode (0x21)
//   u8  subscriptionId byte length (1..255)
//   …   subscriptionId (UTF-8)
//   u32 seq            (big endian, per subscription, shared with 0x20 frames)
//   u16 width, u16 height (coded picture size)
//   f64 timestamp_ms   (Unix UTC milliseconds the daemon received the packet)
//   f64 pts_us         (presentation timestamp from the encoder, microseconds)
//   u8  flags          (bit 0: keyframe — an IDR with its SPS/PPS in front)
//   …   Annex-B H.264 bytes
//
// Only sent to subscriptions whose `codecs` list "h264".

export const ScreenVideoOpcode = 0x21;

export interface ScreenVideoFrame {
  subscriptionId: string;
  seq: number;
  width: number;
  height: number;
  timestamp_ms: number;
  pts_us: number;
  keyframe: boolean;
  data: Uint8Array;
}

const VIDEO_FIXED_AFTER_ID = 4 + 2 + 2 + 8 + 8 + 1;
const VIDEO_FLAG_KEYFRAME = 0x01;

export function encodeScreenVideoFrame(frame: ScreenVideoFrame): Uint8Array {
  const id = new TextEncoder().encode(frame.subscriptionId);
  if (id.byteLength === 0 || id.byteLength > 0xff) {
    throw new RangeError("Screen video subscriptionId must be 1..255 bytes");
  }
  const headerLength = 2 + id.byteLength + VIDEO_FIXED_AFTER_ID;
  const bytes = new Uint8Array(headerLength + frame.data.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  bytes[0] = ScreenVideoOpcode;
  bytes[1] = id.byteLength;
  bytes.set(id, 2);
  let offset = 2 + id.byteLength;
  view.setUint32(offset, frame.seq >>> 0);
  offset += 4;
  view.setUint16(offset, frame.width);
  offset += 2;
  view.setUint16(offset, frame.height);
  offset += 2;
  view.setFloat64(offset, frame.timestamp_ms);
  offset += 8;
  view.setFloat64(offset, frame.pts_us);
  offset += 8;
  bytes[offset] = frame.keyframe ? VIDEO_FLAG_KEYFRAME : 0;
  offset += 1;
  bytes.set(frame.data, offset);
  return bytes;
}

export function decodeScreenVideoFrame(bytes: Uint8Array): ScreenVideoFrame | null {
  if (bytes.byteLength < 2 || bytes[0] !== ScreenVideoOpcode) {
    return null;
  }
  const idLength = bytes[1];
  const headerLength = 2 + idLength + VIDEO_FIXED_AFTER_ID;
  if (idLength === 0 || bytes.byteLength < headerLength) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const subscriptionId = new TextDecoder().decode(bytes.subarray(2, 2 + idLength));
  let offset = 2 + idLength;
  const seq = view.getUint32(offset);
  offset += 4;
  const width = view.getUint16(offset);
  offset += 2;
  const height = view.getUint16(offset);
  offset += 2;
  const timestamp_ms = view.getFloat64(offset);
  offset += 8;
  const pts_us = view.getFloat64(offset);
  offset += 8;
  const keyframe = (bytes[offset] & VIDEO_FLAG_KEYFRAME) !== 0;
  offset += 1;
  return {
    subscriptionId,
    seq,
    width,
    height,
    timestamp_ms,
    pts_us,
    keyframe,
    data: bytes.subarray(offset),
  };
}
