// H.264 Annex-B helpers for the live view's video path (ADR-0076). A device sends one access unit
// per packet: start-code separated NAL units, SPS/PPS in-band before every IDR. WebCodecs decodes
// Annex-B as long as `VideoDecoderConfig.description` is absent; it needs the codec string
// ("avc1.PPCCLL") from the SPS, which is read here so the device does not have to send it.

export const NAL_SLICE = 1;
export const NAL_IDR = 5;
export const NAL_SPS = 7;
export const NAL_PPS = 8;

/** NAL unit payloads (without start codes) of one Annex-B buffer. */
export function splitAnnexB(bytes: Uint8Array): Uint8Array[] {
  const units: Uint8Array[] = [];
  let start = -1;
  let i = 0;
  while (i + 2 < bytes.length) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      if (start >= 0) units.push(trimTrailingZeros(bytes.subarray(start, i)));
      i += 3;
      start = i;
      continue;
    }
    i++;
  }
  if (start >= 0 && start < bytes.length) units.push(bytes.subarray(start));
  return units.filter((unit) => unit.length > 0);
}

/** A 4-byte start code leaves its leading zero on the previous unit. */
function trimTrailingZeros(unit: Uint8Array): Uint8Array {
  let end = unit.length;
  while (end > 0 && unit[end - 1] === 0) end--;
  return unit.subarray(0, end);
}

export function nalType(unit: Uint8Array): number {
  return (unit[0] ?? 0) & 0x1f;
}

/** True when the access unit holds an IDR slice (a decoder can start here). */
export function isKeyframeUnit(bytes: Uint8Array): boolean {
  return splitAnnexB(bytes).some((unit) => nalType(unit) === NAL_IDR);
}

/**
 * WebCodecs codec string of the first SPS in `bytes` ("avc1." + profile_idc, constraint flags and
 * level_idc as hex), or null when there is no SPS.
 */
export function avcCodecString(bytes: Uint8Array): string | null {
  const sps = splitAnnexB(bytes).find((unit) => nalType(unit) === NAL_SPS);
  if (!sps || sps.length < 4) return null;
  const hex = (value: number) => value.toString(16).padStart(2, "0").toUpperCase();
  return `avc1.${hex(sps[1]!)}${hex(sps[2]!)}${hex(sps[3]!)}`;
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
