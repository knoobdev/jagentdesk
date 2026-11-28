/**
 * ADR-0068 §1: command lines shown in the activity tree hide secret-looking values before they
 * leave the daemon. The rules are deliberately wide: hiding a harmless value costs nothing,
 * showing a token does.
 */

import { homedir } from "node:os";

export const MASK = "••••";
/** ADR-0068 §1: the most of a command line sent per process. */
export const COMMAND_MAX_CHARS = 200;

/** Words that make an option or variable name secret: `--token`, `GITHUB_TOKEN=`, `--api-key`. */
const SECRET_NAME =
  /(?:token|secret|passw(?:or)?d|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|auth|credential|cookie|session[-_]?id|bearer|signature|client[-_]?secret|\bpwd\b|\bpass\b|\bkey\b)/i;

/** `--token=abc`, `--password:abc`. */
const OPTION_WITH_VALUE = /(^|\s)(--?[A-Za-z][\w.-]*)([=:])("[^"]*"|'[^']*'|\S+)/g;
/** `--token abc` (the value is the next word). */
const OPTION_THEN_VALUE = /(^|\s)(--?[A-Za-z][\w.-]*)(\s+)("[^"]*"|'[^']*'|[^\s-]\S*)/g;
/** `GITHUB_TOKEN=abc`, `export NPM_AUTH=abc`. */
const ASSIGNMENT = /(^|[\s;&|(])([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g;
/** `https://user:pass@host`. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi;
/** `Authorization: Bearer abc`, `-H "X-Api-Key: abc"`. */
const HEADER =
  /\b((?:authorization|proxy-authorization|x-[\w-]*(?:token|key|secret)[\w-]*)\s*:\s*)(?:(bearer|basic|token)\s+)?([^\s"']+)/gi;
/** Tokens that are secrets by their shape wherever they appear. */
const TOKEN_SHAPES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

/** Replaces every secret-looking value in `command` with {@link MASK}. */
export function maskSecrets(command: string): string {
  let masked = command.replace(URL_CREDENTIALS, (_match, scheme: string, user: string) => {
    return `${scheme}${user}:${MASK}@`;
  });
  masked = masked.replace(HEADER, (_match, name: string, scheme: string | undefined) => {
    return `${name}${scheme ? `${scheme} ` : ""}${MASK}`;
  });
  masked = masked.replace(OPTION_WITH_VALUE, (match, lead: string, name: string, sep: string) => {
    return SECRET_NAME.test(name) ? `${lead}${name}${sep}${MASK}` : match;
  });
  masked = masked.replace(OPTION_THEN_VALUE, (match, lead: string, name: string, gap: string) => {
    return SECRET_NAME.test(name) && !name.includes("=") ? `${lead}${name}${gap}${MASK}` : match;
  });
  masked = masked.replace(ASSIGNMENT, (match, lead: string, name: string) => {
    return SECRET_NAME.test(name) ? `${lead}${name}=${MASK}` : match;
  });
  for (const shape of TOKEN_SHAPES) masked = masked.replace(shape, MASK);
  return masked;
}

/**
 * Masks, writes the home folder as `~`, collapses whitespace and cuts to
 * {@link COMMAND_MAX_CHARS} with "…".
 */
export function shortCommand(command: string, home: string = homedir()): string {
  let flat = maskSecrets(command).replace(/\s+/g, " ").trim();
  if (home.length > 1) flat = flat.split(home).join("~");
  return flat.length > COMMAND_MAX_CHARS ? `${flat.slice(0, COMMAND_MAX_CHARS - 1)}…` : flat;
}
