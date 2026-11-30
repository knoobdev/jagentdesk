import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/**
 * ADR-0073 §6: which processes carry `JAGENTDESK_AGENT_ID`, and its value. This is the only
 * variable ever looked at. Other variables are never kept, logged or sent:
 *
 * - macOS: a small perl helper (perl ships with macOS) calls `sysctl(KERN_PROCARGS2)` per pid and
 *   walks the buffer itself, so only `pid<TAB>value` lines for that one variable leave it. Node
 *   has no sysctl binding, and `ps -E` would hand the daemon every variable of every process.
 * - Linux: `/proc/<pid>/environ`, of which only the one entry is extracted.
 * - Windows: not available.
 *
 * The kernel only answers for the current user's own processes. macOS also hides the
 * environment of Apple's platform binaries (`/bin/zsh`, `/bin/sleep`) from everyone, so there only
 * processes like `node`, `claude` or `codex` show the variable; `hiddenEnv` names the pids whose
 * environment the kernel withheld, so the caller can still climb from a coder to its launcher.
 */
export const AGENT_ID_ENV_KEY = "JAGENTDESK_AGENT_ID";

/** Agent ids are uuid-like; any other value is not ours and is dropped. */
const AGENT_ID_VALUE = /^[A-Za-z0-9._:-]{1,128}$/;

export interface AgentEnvReadout {
  /** Pids whose environment has the variable, with its value. */
  values: Map<number, string>;
  /** Pids whose environment the kernel did not hand out at all (macOS platform binaries). */
  hiddenEnv: Set<number>;
}

export type AgentEnvReader =
  | { available: true; read(pids: readonly number[]): Promise<AgentEnvReadout> }
  | { available: false; reason: string };

export function createAgentEnvReader(platform: NodeJS.Platform = process.platform): AgentEnvReader {
  if (platform === "win32") return { available: false, reason: "Not available on Windows" };
  if (platform === "darwin") return { available: true, read: readDarwin };
  if (platform === "linux") return { available: true, read: readLinux };
  return { available: false, reason: `Not available on ${platform}` };
}

/** The value of `key` in a NUL-separated environment block, or null. Nothing else is returned. */
export function extractEnvValue(environ: Buffer, key: string = AGENT_ID_ENV_KEY): string | null {
  const prefix = Buffer.from(`${key}=`);
  let start = 0;
  while (start < environ.length) {
    let end = environ.indexOf(0, start);
    if (end < 0) end = environ.length;
    if (
      end - start > prefix.length &&
      environ.subarray(start, start + prefix.length).equals(prefix)
    ) {
      const value = environ.subarray(start + prefix.length, end).toString("utf8");
      return AGENT_ID_VALUE.test(value) ? value : null;
    }
    start = end + 1;
  }
  return null;
}

async function readLinux(pids: readonly number[]): Promise<AgentEnvReadout> {
  const values = new Map<number, string>();
  for (const pid of pids) {
    const environ = await readFile(`/proc/${pid}/environ`).catch(() => null);
    if (!environ) continue;
    const value = extractEnvValue(environ);
    environ.fill(0);
    if (value) values.set(pid, value);
  }
  return { values, hiddenEnv: new Set() };
}

const PERL = "/usr/bin/perl";
const HELPER_TIMEOUT_MS = 5000;
const HELPER_MAX_BUFFER = 1024 * 1024;

/**
 * Reads pids on stdin, one per line; prints `pid\tvalue` for each whose environment has the key
 * given as the only argument. KERN_PROCARGS2 is `int argc; exec_path\0; padding\0…; argv[0..argc)
 * each \0-ended; env strings each \0-ended; an empty string; apple strings`. Only the env part
 * is searched, so an argument that looks like `KEY=x` never matches. A pid with no env strings at
 * all (withheld by the kernel) prints `pid\t` with nothing after. SYS___sysctl is 202 and
 * CTL_KERN.KERN_PROCARGS2 is {1, 49} on every macOS.
 */
export const DARWIN_ENV_HELPER = String.raw`
use strict;
my $key = shift @ARGV;
my $prefix = "$key=";
my $plen = length $prefix;
$| = 0;
while (my $pid = <STDIN>) {
  chomp $pid;
  next unless $pid =~ /^\d+$/;
  my $mib = pack("i3", 1, 49, $pid);
  my $len = pack("Q", 0);
  next if syscall(202, $mib, 3, 0, $len, 0, 0) != 0;
  my $n = unpack("Q", $len);
  next if $n < 8 || $n > 4194304;
  my $buf = "\0" x $n;
  next if syscall(202, $mib, 3, $buf, $len, 0, 0) != 0;
  $n = unpack("Q", $len);
  my $argc = unpack("i", substr($buf, 0, 4));
  my $pos = index($buf, "\0", 4);
  next if $pos < 0 || $pos >= $n;
  $pos++ while $pos < $n && substr($buf, $pos, 1) eq "\0";
  for (my $i = 0; $i < $argc && $pos < $n; $i++) {
    my $end = index($buf, "\0", $pos);
    $pos = $end < 0 ? $n : $end + 1;
  }
  if ($pos >= $n || substr($buf, $pos, 1) eq "\0") {
    print $pid, "\t\n";
    next;
  }
  while ($pos < $n) {
    my $end = index($buf, "\0", $pos);
    $end = $n if $end < 0 || $end > $n;
    last if $end == $pos;
    if ($end - $pos > $plen && substr($buf, $pos, $plen) eq $prefix) {
      print $pid, "\t", substr($buf, $pos + $plen, $end - $pos - $plen), "\n";
      last;
    }
    $pos = $end + 1;
  }
  $buf = "";
}
`;

/** The helper's raw output for `pids`; exported for the test that proves nothing else leaves. */
export function runDarwinEnvHelper(
  pids: readonly number[],
  key: string = AGENT_ID_ENV_KEY,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      PERL,
      ["-e", DARWIN_ENV_HELPER, key],
      // A bare environment: no PERL5OPT/PERL5LIB from the daemon's, and nothing to leak.
      { env: { PATH: "/usr/bin:/bin" }, timeout: HELPER_TIMEOUT_MS, maxBuffer: HELPER_MAX_BUFFER },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
    child.stdin?.end(pids.map((pid) => `${pid}\n`).join(""));
  });
}

async function readDarwin(pids: readonly number[]): Promise<AgentEnvReadout> {
  const readout: AgentEnvReadout = { values: new Map(), hiddenEnv: new Set() };
  if (pids.length === 0) return readout;
  const stdout = await runDarwinEnvHelper(pids);
  for (const line of stdout.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab <= 0) continue;
    const pid = Number(line.slice(0, tab));
    if (!Number.isInteger(pid)) continue;
    const value = line.slice(tab + 1);
    if (value === "") readout.hiddenEnv.add(pid);
    else if (AGENT_ID_VALUE.test(value)) readout.values.set(pid, value);
  }
  return readout;
}
