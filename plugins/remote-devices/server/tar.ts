// A ustar writer for `remote_run` code snapshots: the daemon sends one archive and the device
// unpacks it with `tar -xf` (macOS, Linux, Windows 10+ all ship tar).
import { createReadStream, createWriteStream } from "node:fs";
import { readlink } from "node:fs/promises";
import { once } from "node:events";
import type { DeviceExecFile } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

const BLOCK = 512;

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

/** ustar splits long paths into prefix (≤155) / name (≤100) at a "/". */
function splitPath(relativePath: string): { name: string; prefix: string } | null {
  const bytes = Buffer.byteLength(relativePath);
  if (bytes <= 100) return { name: relativePath, prefix: "" };
  for (let i = relativePath.length - 1; i > 0; i--) {
    if (relativePath[i] !== "/") continue;
    const prefix = relativePath.slice(0, i);
    const name = relativePath.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name.length > 0)
      return { name, prefix };
  }
  return null;
}

function header(params: {
  name: string;
  prefix: string;
  mode: number;
  size: number;
  type: "0" | "2";
  linkname: string;
}): Buffer {
  const block = Buffer.alloc(BLOCK, 0);
  block.write(params.name, 0, 100, "utf8");
  block.write(octal(params.mode, 8), 100, 8, "ascii");
  block.write(octal(0, 8), 108, 8, "ascii");
  block.write(octal(0, 8), 116, 8, "ascii");
  block.write(octal(params.size, 12), 124, 12, "ascii");
  block.write(octal(Math.floor(Date.now() / 1000), 12), 136, 12, "ascii");
  block.write("        ", 148, 8, "ascii");
  block.write(params.type, 156, 1, "ascii");
  block.write(params.linkname, 157, 100, "utf8");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  block.write(params.prefix, 345, 155, "utf8");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return block;
}

/** Writes `files` to `archivePath`; returns the paths left out (too long for ustar). */
export async function writeTar(
  archivePath: string,
  files: DeviceExecFile[],
): Promise<{ bytes: number; skipped: string[] }> {
  const out = createWriteStream(archivePath, { mode: 0o600 });
  const skipped: string[] = [];
  let bytes = 0;
  const write = async (chunk: Buffer) => {
    bytes += chunk.length;
    if (!out.write(chunk)) await once(out, "drain");
  };
  for (const file of files) {
    const split = splitPath(file.relativePath);
    if (!split) {
      skipped.push(file.relativePath);
      continue;
    }
    if (file.symlink) {
      const target = await readlink(file.absolutePath);
      if (Buffer.byteLength(target) > 100) {
        skipped.push(file.relativePath);
        continue;
      }
      await write(header({ ...split, mode: 0o777, size: 0, type: "2", linkname: target }));
      continue;
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(file.absolutePath)) {
      chunks.push(chunk as Buffer);
      size += (chunk as Buffer).length;
    }
    await write(
      header({ ...split, mode: file.executable ? 0o755 : 0o644, size, type: "0", linkname: "" }),
    );
    for (const chunk of chunks) await write(chunk);
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (pad > 0) await write(Buffer.alloc(pad, 0));
  }
  await write(Buffer.alloc(BLOCK * 2, 0));
  out.end();
  await once(out, "finish");
  return { bytes, skipped };
}
