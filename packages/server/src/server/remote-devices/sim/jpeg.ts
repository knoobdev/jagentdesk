/**
 * Minimal baseline JPEG encoder for 8-bit grayscale images (JFIF, one component, standard
 * luminance tables). The simulated device uses it so screenshots and live frames are real JPEGs
 * without an image dependency.
 */

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

const LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

interface HuffmanTable {
  codes: Int32Array;
  lengths: Int32Array;
}

function buildHuffman(bits: number[], values: number[]): HuffmanTable {
  const codes = new Int32Array(256);
  const lengths = new Int32Array(256);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < bits[length - 1]!; i++) {
      const symbol = values[k++]!;
      codes[symbol] = code;
      lengths[symbol] = length;
      code++;
    }
    code <<= 1;
  }
  return { codes, lengths };
}

const DC_TABLE = buildHuffman(DC_BITS, DC_VALUES);
const AC_TABLE = buildHuffman(AC_BITS, AC_VALUES);

/** cos table: COS[u * 8 + x] = C(u)/2 · cos((2x+1)uπ/16). */
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] =
      ((u === 0 ? Math.SQRT1_2 : 1) / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

class BitWriter {
  private bytes: number[] = [];
  private buffer = 0;
  private count = 0;

  write(code: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.buffer = (this.buffer << 1) | ((code >> i) & 1);
      this.count++;
      if (this.count === 8) {
        this.bytes.push(this.buffer);
        if (this.buffer === 0xff) this.bytes.push(0);
        this.buffer = 0;
        this.count = 0;
      }
    }
  }

  flush(): number[] {
    if (this.count > 0) this.write((1 << (8 - this.count)) - 1, 8 - this.count);
    return this.bytes;
  }
}

function category(value: number): number {
  let abs = Math.abs(value);
  let bits = 0;
  while (abs > 0) {
    bits++;
    abs >>= 1;
  }
  return bits;
}

function encodeValue(writer: BitWriter, value: number, bits: number): void {
  if (bits === 0) return;
  writer.write(value > 0 ? value : value + (1 << bits) - 1, bits);
}

function quantTable(quality: number): Int32Array {
  const q = Math.min(Math.max(Math.round(quality), 1), 100);
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = new Int32Array(64);
  for (let i = 0; i < 64; i++)
    table[i] = Math.min(Math.max(Math.floor((LUMA_QUANT[i]! * scale + 50) / 100), 1), 255);
  return table;
}

function loadBlock(params: {
  pixels: Uint8Array;
  width: number;
  height: number;
  bx: number;
  by: number;
  block: Float64Array;
}): number | null {
  const { pixels, width, height, bx, by, block } = params;
  let flat = true;
  for (let y = 0; y < 8; y++) {
    const sy = Math.min(by + y, height - 1) * width;
    for (let x = 0; x < 8; x++) block[y * 8 + x] = pixels[sy + Math.min(bx + x, width - 1)]! - 128;
  }
  for (let i = 1; i < 64 && flat; i++) flat = block[i] === block[0];
  return flat ? block[0]! : null;
}

function dctCoefficients(block: Float64Array, temp: Float64Array, quant: Int32Array): Int32Array {
  forwardDct(block, temp);
  return quantize(block, quant);
}

function flatBlock(level: number, quant: Int32Array): Int32Array {
  const coefficients = new Int32Array(64);
  coefficients[0] = Math.round((8 * level) / quant[0]!);
  return coefficients;
}

/** Separable 8×8 DCT in place: rows then columns. */
function forwardDct(block: Float64Array, temp: Float64Array): void {
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += COS[u * 8 + x]! * block[y * 8 + x]!;
      temp[y * 8 + u] = sum;
    }
  for (let u = 0; u < 8; u++)
    for (let v = 0; v < 8; v++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += COS[v * 8 + y]! * temp[y * 8 + u]!;
      block[v * 8 + u] = sum;
    }
}

/** Quantized coefficients in zigzag order. */
function quantize(block: Float64Array, quant: Int32Array): Int32Array {
  const coefficients = new Int32Array(64);
  for (let k = 0; k < 64; k++) {
    const natural = ZIGZAG[k]!;
    coefficients[k] = Math.round(block[natural]! / quant[natural]!);
  }
  return coefficients;
}

/** Huffman-codes one block; returns its DC value for the next block's difference. */
function encodeBlock(writer: BitWriter, coefficients: Int32Array, previousDc: number): number {
  const dcDiff = coefficients[0]! - previousDc;
  const dcBits = category(dcDiff);
  writer.write(DC_TABLE.codes[dcBits]!, DC_TABLE.lengths[dcBits]!);
  encodeValue(writer, dcDiff, dcBits);
  let run = 0;
  for (let k = 1; k < 64; k++) {
    const value = coefficients[k]!;
    if (value === 0) {
      run++;
      continue;
    }
    while (run > 15) {
      writer.write(AC_TABLE.codes[0xf0]!, AC_TABLE.lengths[0xf0]!);
      run -= 16;
    }
    const bits = category(value);
    const symbol = (run << 4) | bits;
    writer.write(AC_TABLE.codes[symbol]!, AC_TABLE.lengths[symbol]!);
    encodeValue(writer, value, bits);
    run = 0;
  }
  if (run > 0) writer.write(AC_TABLE.codes[0]!, AC_TABLE.lengths[0]!);
  return coefficients[0]!;
}

/** Encodes `pixels` (row-major, one byte per pixel) as a baseline grayscale JPEG. */
export function encodeGrayJpeg(params: {
  pixels: Uint8Array;
  width: number;
  height: number;
  quality: number;
}): Uint8Array {
  const { pixels, width, height } = params;
  const quant = quantTable(params.quality);
  const writer = new BitWriter();
  const block = new Float64Array(64);
  const temp = new Float64Array(64);
  let previousDc = 0;
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      const flat = loadBlock({ pixels, width, height, bx, by, block });
      // A flat block has only a DC term: F(0,0) = 8 · (value − 128).
      const coefficients =
        flat === null ? dctCoefficients(block, temp, quant) : flatBlock(flat, quant);
      previousDc = encodeBlock(writer, coefficients, previousDc);
    }
  }
  const scan = writer.flush();
  const out: number[] = [];
  const word = (value: number) => out.push((value >> 8) & 0xff, value & 0xff);
  out.push(0xff, 0xd8); // SOI
  out.push(0xff, 0xe0); // APP0 JFIF
  word(16);
  out.push(0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0);
  word(1);
  word(1);
  out.push(0, 0);
  out.push(0xff, 0xdb); // DQT
  word(67);
  out.push(0);
  for (let k = 0; k < 64; k++) out.push(quant[ZIGZAG[k]!]!);
  out.push(0xff, 0xc0); // SOF0
  word(11);
  out.push(8);
  word(height);
  word(width);
  out.push(1, 1, 0x11, 0);
  out.push(0xff, 0xc4); // DHT
  word(2 + 1 + 16 + DC_VALUES.length + 1 + 16 + AC_VALUES.length);
  out.push(0x00, ...DC_BITS, ...DC_VALUES);
  out.push(0x10, ...AC_BITS, ...AC_VALUES);
  out.push(0xff, 0xda); // SOS
  word(8);
  out.push(1, 1, 0x00, 0, 63, 0);
  const result = new Uint8Array(out.length + scan.length + 2);
  result.set(out, 0);
  result.set(scan, out.length);
  result[result.length - 2] = 0xff;
  result[result.length - 1] = 0xd9; // EOI
  return result;
}
