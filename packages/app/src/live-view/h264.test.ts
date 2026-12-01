import { describe, expect, it } from "vitest";
import {
  avcCodecString,
  base64ToBytes,
  isKeyframeUnit,
  NAL_IDR,
  NAL_PPS,
  NAL_SLICE,
  NAL_SPS,
  nalType,
  splitAnnexB,
} from "./h264";

// The head of an OpenH264 constrained-baseline IDR access unit (ffmpeg -c:v libopenh264):
// SPS (4-byte start code), PPS, IDR slice.
const IDR_HEAD = Uint8Array.from([
  0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x0d, 0x8c, 0x68, 0x14, 0x19, 0x79, 0xf0, 0x10, 0x1e, 0x11, 0x08,
  0xd4, 0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80, 0, 0, 0, 1, 0x65, 0xb8, 0x00, 0x04, 0x08, 0xf8,
]);
const P_SLICE = Uint8Array.from([0, 0, 1, 0x41, 0x9a, 0x24, 0x6c]);

describe("splitAnnexB", () => {
  it("splits 3- and 4-byte start codes without leaving their zeros on the previous unit", () => {
    const units = splitAnnexB(IDR_HEAD);
    expect(units.map(nalType)).toEqual([NAL_SPS, NAL_PPS, NAL_IDR]);
    expect(units[0]![units[0]!.length - 1]).toBe(0xd4);
    expect(units[1]).toEqual(Uint8Array.from([0x68, 0xce, 0x3c, 0x80]));
  });

  it("returns nothing for bytes without a start code", () => {
    expect(splitAnnexB(Uint8Array.from([1, 2, 3, 4]))).toEqual([]);
  });
});

describe("keyframes and codec string", () => {
  it("finds the IDR and reads avc1.PPCCLL from the SPS", () => {
    expect(isKeyframeUnit(IDR_HEAD)).toBe(true);
    expect(avcCodecString(IDR_HEAD)).toBe("avc1.42C00D");
  });

  it("a P slice is no keyframe and has no codec string", () => {
    expect(nalType(splitAnnexB(P_SLICE)[0]!)).toBe(NAL_SLICE);
    expect(isKeyframeUnit(P_SLICE)).toBe(false);
    expect(avcCodecString(P_SLICE)).toBeNull();
  });

  it("decodes base64 payloads", () => {
    expect(base64ToBytes("AAAAAWdC")).toEqual(Uint8Array.from([0, 0, 0, 1, 0x67, 0x42]));
  });
});
