/**
 * `--no-memory-pool` for a daemon worker whose V8 knows the flag (14.6+, Electron 41), nothing
 * otherwise: an unknown V8 flag on the command line stops Node from starting, and Node 22 and 24
 * (V8 12.4 and 13.6) run the dev and CLI daemons. See WORKER_V8_ARGS in supervisor-entrypoint.ts.
 */
export function memoryPoolArgs(v8Version: string): string[] {
  const [major = 0, minor = 0] = v8Version.split(".").map((part) => Number.parseInt(part, 10));
  return major > 14 || (major === 14 && minor >= 6) ? ["--no-memory-pool"] : [];
}
