import { basename, extname, isAbsolute, normalize, resolve } from "node:path";

/**
 * ADR-0073 §3: coder agents an agent starts from its own shell command (`claude -p … > a.log 2>&1
 * &`, `codex exec …`, `opencode run …`). The command comes from the agent's own tool calls or
 * background work; nothing here runs or reads anything.
 *
 * Unlike ADR-0064's redirect parser this reader tolerates command substitution, because coders are
 * usually started as `claude -p "$(cat brief.md)"`: a `$(…)` stays one opaque word, and only
 * literal paths are ever resolved.
 */

export interface CoderCommandInput {
  command: string;
  /** Folder the command starts in. */
  cwd: string | null;
  home: string | null;
}

export interface DetectedCoder {
  /** The CLI's name: "claude", "codex"… */
  cli: string;
  /** The simple command that starts it, as written. */
  segment: string;
  /** Absolute path of the file its stdout goes to. */
  logPath: string | null;
  /** Absolute folder it works in. */
  workdir: string | null;
  /** Absolute path of the prompt file it reads (`$(cat x.md)`, `< x.md`, `--prompt-file x`). */
  promptFile: string | null;
  /** The literal prompt, when the command has one. */
  prompt: string | null;
}

interface CoderSpec {
  /** Any of these flags marks a non-interactive run. */
  flags?: readonly string[];
  /** Or this subcommand as the first argument. */
  subcommands?: readonly string[];
  /** Flags that take the prompt as their value. */
  promptFlags?: readonly string[];
  /** Flags that set the working folder. */
  dirFlags?: readonly string[];
}

const CODER_CLIS: Record<string, CoderSpec> = {
  claude: { flags: ["-p", "--print"], promptFlags: ["-p", "--print"] },
  codex: { subcommands: ["exec", "e"], dirFlags: ["-C", "--cd"] },
  opencode: { subcommands: ["run"], dirFlags: ["--dir"] },
  gemini: { flags: ["-p", "--prompt"], promptFlags: ["-p", "--prompt"] },
  qwen: { flags: ["-p", "--prompt"], promptFlags: ["-p", "--prompt"] },
  "cursor-agent": { flags: ["-p", "--print"] },
  copilot: { flags: ["-p", "--prompt"], promptFlags: ["-p", "--prompt"] },
  pi: { flags: ["-p", "--print"] },
  omp: { flags: ["-p", "--print"] },
  amp: { flags: ["-x", "--execute"], promptFlags: ["-x", "--execute"] },
  aider: { flags: ["-m", "--message", "--message-file"], promptFlags: ["-m", "--message"] },
  crush: { subcommands: ["run"] },
  droid: { subcommands: ["exec"] },
  goose: { subcommands: ["run"] },
  kimi: { flags: ["-p", "--print", "-c", "--command"] },
};

/** `ccs <profile> -p …` runs Claude under a profile. */
const PROFILE_WRAPPERS = new Set(["ccs"]);
const PREFIX_COMMANDS = new Set(["nohup", "exec", "command", "time", "caffeinate", "stdbuf"]);
const PREFIX_WITH_VALUE: Record<string, ReadonlySet<string>> = {
  nice: new Set(["-n"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  env: new Set(["-u", "-C", "--unset", "--chdir"]),
};
const PROMPT_FILE_FLAGS = new Set(["--prompt-file", "--message-file", "--file", "-f"]);
const PROMPT_EXTENSIONS = new Set([".md", ".txt", ".prompt"]);

interface Word {
  /** Value with quotes removed; `$(…)` and backticks are kept as written. */
  value: string;
  /** No expansion anywhere outside single quotes. */
  literal: boolean;
  /** Inner text of every `$(…)` and backtick in the word. */
  substitutions: string[];
}

type Token = { kind: "word"; word: Word } | { kind: "op"; value: string };

interface Simple {
  words: Word[];
  /** `>`, `>>`, `&>`, `1>` targets; then `2>` ones. */
  stdout: Word[];
  stderr: Word[];
  stdin: Word[];
  /** The `| tee f` that follows, if any. */
  teeTargets: Word[];
  text: string;
  /** The operator that ends it: `&` runs its whole list in a subshell. */
  terminator: string | null;
  /** Source range of the command. */
  start: number;
  end: number;
}

export function detectCoders(input: CoderCommandInput): DetectedCoder[] {
  let tokens: { token: Token; start: number; end: number }[];
  try {
    tokens = tokenize(input.command);
  } catch {
    return [];
  }
  const commands = splitCommands(tokens, input.command);
  const coders: DetectedCoder[] = [];
  let cwd = input.cwd;
  // A folder change inside a list that ends with `&` happens in that list's subshell only.
  let listCwd = cwd;
  for (const simple of commands) {
    const head = commandHead(simple.words);
    const name = head ? basename(head.word.value) : null;
    if (head && (name === "cd" || name === "pushd")) {
      const target = head.rest[0];
      cwd = target ? resolveWord(target, cwd, input.home) : null;
    } else if (head && name) {
      const coder = readCoder(name, head.rest, simple, cwd, input.home);
      if (coder) coders.push(coder);
    }
    if (simple.terminator === "&") cwd = listCwd;
    else if (simple.terminator !== "&&" && simple.terminator !== "||" && simple.terminator !== "|")
      listCwd = cwd;
  }
  return coders;
}

interface PathContext {
  cwd: string | null;
  home: string | null;
}

function readCoder(
  name: string,
  rest: Word[],
  simple: Simple,
  cwd: string | null,
  home: string | null,
): DetectedCoder | null {
  const match = matchCli(name, rest);
  if (!match) return null;
  const paths = { cwd, home };
  const options = readOptions(match.spec, match.args, paths);
  const { prompt, promptFile } = readPrompt(options.positional, paths);
  const stdinFile = simple.stdin.map((word) => resolveWord(word, cwd, home)).find(Boolean);
  const logWord = simple.stdout[0] ?? simple.teeTargets[0] ?? simple.stderr[0] ?? null;
  return {
    cli: match.cli,
    segment: simple.text,
    logPath: logWord ? resolveWord(logWord, cwd, home) : null,
    workdir: options.workdir ?? cwd,
    promptFile: options.promptFile ?? promptFile ?? stdinFile ?? null,
    prompt,
  };
}

/** The coder CLI and its arguments, when the command runs one non-interactively. */
function matchCli(
  name: string,
  rest: Word[],
): { cli: string; spec: CoderSpec; args: Word[] } | null {
  const wrapped = PROFILE_WRAPPERS.has(name);
  const cli = wrapped ? "claude" : name;
  const spec = CODER_CLIS[cli];
  if (!spec) return null;
  const skipsProfile = wrapped && rest[0] !== undefined && !rest[0].value.startsWith("-");
  const args = skipsProfile ? rest.slice(1) : rest;
  const values = args.map((word) => word.value);
  if (spec.subcommands?.includes(values[0] ?? "")) return { cli, spec, args: args.slice(1) };
  const byFlag = spec.flags?.some((flag) => values.some((value) => matchesFlag(value, flag)));
  return byFlag ? { cli, spec, args } : null;
}

interface CoderOptions {
  workdir: string | null;
  promptFile: string | null;
  positional: Word[];
}

/** Folder and prompt-file options, and the words that are not options. */
function readOptions(spec: CoderSpec, args: Word[], paths: PathContext): CoderOptions {
  const options: CoderOptions = { workdir: null, promptFile: null, positional: [] };
  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    const equals = word.value.indexOf("=");
    const flag = equals >= 0 ? word.value.slice(0, equals) : word.value;
    const inline = equals >= 0 ? { ...word, value: word.value.slice(equals + 1) } : null;
    const valueWord = inline ?? args[index + 1];
    if (spec.dirFlags?.includes(flag) || PROMPT_FILE_FLAGS.has(flag)) {
      const path = valueWord ? resolveWord(valueWord, paths.cwd, paths.home) : null;
      if (spec.dirFlags?.includes(flag)) options.workdir = path ?? options.workdir;
      else options.promptFile = path ?? options.promptFile;
      if (!inline) index++;
    } else if (inline && spec.promptFlags?.includes(flag)) {
      options.positional.push(inline);
    } else if (!word.value.startsWith("-")) {
      options.positional.push(word);
    }
  }
  return options;
}

/** The prompt file (`"$(cat x.md)"`, `x.md`) or the literal prompt among the arguments. */
function readPrompt(
  positional: readonly Word[],
  paths: PathContext,
): { prompt: string | null; promptFile: string | null } {
  let prompt: string | null = null;
  let promptFile: string | null = null;
  for (const word of positional) {
    const file =
      promptFileOfSubstitutions(word.substitutions, paths.cwd, paths.home) ??
      (word.literal && PROMPT_EXTENSIONS.has(extname(word.value).toLowerCase())
        ? resolveWord(word, paths.cwd, paths.home)
        : null);
    if (file) promptFile ??= file;
    else if (word.literal && word.value.trim()) prompt ??= word.value;
  }
  return { prompt, promptFile };
}

function matchesFlag(value: string, flag: string): boolean {
  return value === flag || value.startsWith(`${flag}=`);
}

/** `$(cat x.md)` or `$(< x.md)` → x.md. */
function promptFileOfSubstitutions(
  substitutions: readonly string[],
  cwd: string | null,
  home: string | null,
): string | null {
  for (const inner of substitutions) {
    const match = /^\s*(?:cat\s+|<\s*)(\S+)\s*$/.exec(inner);
    if (!match) continue;
    const raw = match[1].replace(/^(["'])(.*)\1$/, "$2");
    if (/[$`*?[{]/.test(raw)) continue;
    return resolvePath(raw, cwd, home);
  }
  return null;
}

/** The command word after assignments and prefixes such as `nohup` or `nice -n 10`. */
function commandHead(words: Word[]): { word: Word; rest: Word[] } | null {
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word.value)) {
      index++;
      continue;
    }
    const name = basename(word.value);
    if (PREFIX_COMMANDS.has(name)) {
      index++;
      continue;
    }
    const valued = PREFIX_WITH_VALUE[name];
    if (valued) {
      index++;
      while (index < words.length) {
        const option = words[index].value;
        if (valued.has(option)) index += 2;
        else if (option.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(option)) index++;
        else if (name === "timeout" && /^\d/.test(option)) index++;
        else break;
      }
      continue;
    }
    if (!word.literal) return null;
    return { word, rest: words.slice(index + 1) };
  }
  return null;
}

function resolveWord(word: Word, cwd: string | null, home: string | null): string | null {
  if (!word.literal) return null;
  return resolvePath(word.value, cwd, home);
}

function resolvePath(value: string, cwd: string | null, home: string | null): string | null {
  if (!value || /[*?[{]/.test(value)) return null;
  let path = value;
  if (path === "~" || path.startsWith("~/")) {
    if (!home) return null;
    path = home + path.slice(1);
  }
  if (isAbsolute(path)) return normalize(path);
  return cwd ? resolve(cwd, path) : null;
}

const OPERATORS = ["&&", "||", ";;", "|&", "&>>", "&>", ">>", ">|", "<<<", "<<-", "<<", ">&"];

/** Splits a command into words and operators, keeping each token's source range. */
function tokenize(command: string): { token: Token; start: number; end: number }[] {
  const tokens: { token: Token; start: number; end: number }[] = [];
  let index = 0;
  const pendingHeredocs: Heredoc[] = [];
  while (index < command.length) {
    const char = command[index];
    if (char === "\n") {
      tokens.push({ token: { kind: "op", value: "\n" }, start: index, end: index + 1 });
      index++;
      if (pendingHeredocs.length > 0) index = skipHeredocs(command, index, pendingHeredocs);
      continue;
    }
    if (char === " " || char === "\t") {
      index++;
      continue;
    }
    if (char === "#") {
      while (index < command.length && command[index] !== "\n") index++;
      continue;
    }
    const operator = readOperator(command, index, pendingHeredocs);
    if (operator) {
      tokens.push({
        token: { kind: "op", value: operator.value },
        start: index,
        end: operator.end,
      });
      index = operator.end;
      continue;
    }
    const start = index;
    const word = readWord(command, index);
    index = word.end;
    tokens.push({ token: { kind: "word", word: word.word }, start, end: index });
  }
  return tokens;
}

interface Heredoc {
  delimiter: string;
  stripTabs: boolean;
}

/** The operator at `start` (`2>&1`, `&&`, a here-doc start…), or null at a word. */
function readOperator(
  command: string,
  start: number,
  pendingHeredocs: Heredoc[],
): { value: string; end: number } | null {
  const fd = /^\d+(?=[<>])/.exec(command.slice(start))?.[0] ?? "";
  const rest = command.slice(start + fd.length);
  const operator =
    OPERATORS.find((op) => rest.startsWith(op)) ?? /^[;&|<>()]/.exec(rest)?.[0] ?? null;
  if (!operator) return null;
  const end = start + fd.length + operator.length;
  // `2>&1`: the target is a descriptor, not a file.
  const descriptor = operator === ">&" ? /^\d+|^-/.exec(command.slice(end))?.[0] : undefined;
  if (descriptor) return { value: `${fd}>&${descriptor}`, end: end + descriptor.length };
  const heredoc =
    operator === "<<" || operator === "<<-" ? readHeredocDelimiter(command, end) : null;
  if (heredoc) {
    pendingHeredocs.push({ delimiter: heredoc.value, stripTabs: operator === "<<-" });
    return { value: "heredoc", end: heredoc.end };
  }
  return { value: fd + operator, end };
}

function readHeredocDelimiter(
  command: string,
  start: number,
): { value: string; end: number } | null {
  let index = start;
  while (command[index] === " " || command[index] === "\t") index++;
  const match = /^(['"]?)([A-Za-z0-9_.-]+)\1/.exec(command.slice(index));
  if (!match) return null;
  return { value: match[2], end: index + match[0].length };
}

function skipHeredocs(
  command: string,
  start: number,
  pending: { delimiter: string; stripTabs: boolean }[],
): number {
  let index = start;
  while (pending.length > 0 && index < command.length) {
    const { delimiter, stripTabs } = pending[0];
    const lineEnd = command.indexOf("\n", index);
    const end = lineEnd === -1 ? command.length : lineEnd;
    const line = command.slice(index, end);
    index = end + 1;
    if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) pending.shift();
  }
  pending.length = 0;
  return Math.min(index, command.length);
}

function readWord(command: string, start: number): { word: Word; end: number } {
  const word: Word = { value: "", literal: true, substitutions: [] };
  let index = start;
  while (index < command.length && !" \t\n;&|<>()".includes(command[index])) {
    const char = command[index];
    if (char === "\\") {
      word.value += command[index + 1] ?? "";
      index += 2;
    } else if (char === "'") {
      const close = command.indexOf("'", index + 1);
      if (close === -1) throw new Error("unterminated quote");
      word.value += command.slice(index + 1, close);
      index = close + 1;
    } else if (char === '"') {
      index = readDoubleQuoted(command, index + 1, word);
    } else if (char === "$" || char === "`") {
      index = appendExpansion(command, index, word);
    } else {
      word.value += char;
      index++;
    }
  }
  return { word, end: index };
}

/** Reads a double-quoted part starting after its quote; returns the index after the close. */
function readDoubleQuoted(command: string, start: number, word: Word): number {
  let index = start;
  while (index < command.length && command[index] !== '"') {
    const char = command[index];
    if (char === "\\" && index + 1 < command.length) {
      word.value += command[index + 1];
      index += 2;
    } else if (char === "$" || char === "`") {
      index = appendExpansion(command, index, word);
    } else {
      word.value += char;
      index++;
    }
  }
  if (index >= command.length) throw new Error("unterminated quote");
  return index + 1;
}

/** Keeps an expansion as written; the word is no longer literal. */
function appendExpansion(command: string, start: number, word: Word): number {
  const expansion = readExpansion(command, start);
  word.literal = false;
  word.value += command.slice(start, expansion.end);
  if (expansion.substitution !== null) word.substitutions.push(expansion.substitution);
  return expansion.end;
}

/** `$(…)`, `` `…` ``, `${…}` or `$NAME` starting at `start`. */
function readExpansion(
  command: string,
  start: number,
): { end: number; substitution: string | null } {
  if (command[start] === "`") {
    const close = command.indexOf("`", start + 1);
    if (close === -1) throw new Error("unterminated backtick");
    return { end: close + 1, substitution: command.slice(start + 1, close) };
  }
  const next = command[start + 1];
  if (next === "(" || next === "{") {
    const close = closingIndex(command, start + 1);
    const inner = command.slice(start + 2, close);
    return { end: close + 1, substitution: next === "(" ? inner : null };
  }
  const name = /^[A-Za-z_][A-Za-z0-9_]*|^[0-9@*#?$!-]/.exec(command.slice(start + 1))?.[0] ?? "";
  return { end: start + 1 + name.length, substitution: null };
}

/** Index of the bracket that closes the one at `open`, skipping quoted text. */
function closingIndex(command: string, open: number): number {
  const opener = command[open];
  const closer = opener === "(" ? ")" : "}";
  let depth = 0;
  let quote: string | null = null;
  for (let index = open; index < command.length; index++) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (char === opener) depth++;
    else if (char === closer && --depth === 0) return index;
  }
  throw new Error("unterminated expansion");
}

const SEPARATORS = new Set(["\n", ";", "&", "&&", "||", "(", ")", ";;"]);
const STDOUT_REDIRECTS = new Set([">", ">>", ">|", "1>", "1>>", "&>", "&>>"]);
const STDERR_REDIRECTS = new Set(["2>", "2>>"]);

/** Simple commands in order; a pipeline's `| tee f` is attached to the command before it. */
function splitCommands(
  tokens: { token: Token; start: number; end: number }[],
  command: string,
): Simple[] {
  const commands: Simple[] = [];
  let current: Simple | null = null;
  let pipedFrom: Simple | null = null;
  for (let index = 0; index < tokens.length; index++) {
    const { token, start, end } = tokens[index];
    if (token.kind === "op" && isListOperator(token.value)) {
      if (current) commands.push(finishSimple(current, token.value, command));
      const piped = token.value === "|" || token.value === "|&";
      pipedFrom = piped ? (current ?? pipedFrom) : null;
      current = null;
      continue;
    }
    current ??= emptySimple(start);
    current.end = end;
    if (token.kind === "word") {
      addWord(current, token.word, pipedFrom);
      continue;
    }
    const target = tokens[index + 1];
    if (target?.token.kind === "word" && addRedirect(current, token.value, target.token.word)) {
      index++;
      current.end = target.end;
    }
  }
  if (current) commands.push(finishSimple(current, null, command));
  return commands.filter((simple) => simple.words.length > 0);
}

function isListOperator(value: string): boolean {
  return SEPARATORS.has(value) || value === "|" || value === "|&";
}

function emptySimple(start: number): Simple {
  return {
    words: [],
    stdout: [],
    stderr: [],
    stdin: [],
    teeTargets: [],
    text: "",
    terminator: null,
    start,
    end: start,
  };
}

function finishSimple(simple: Simple, terminator: string | null, command: string): Simple {
  simple.terminator = terminator === "|&" ? "|" : terminator;
  simple.text = command.slice(simple.start, simple.end).trim();
  return simple;
}

/** A word of the command; after `| tee`, a file the command before it writes to. */
function addWord(simple: Simple, word: Word, pipedFrom: Simple | null): void {
  simple.words.push(word);
  const teeFile =
    pipedFrom !== null &&
    simple.words.length > 1 &&
    basename(simple.words[0].value) === "tee" &&
    !word.value.startsWith("-");
  if (teeFile) pipedFrom.teeTargets.push(word);
}

/** Records a redirect's target; false when the operator takes no file. */
function addRedirect(simple: Simple, operator: string, target: Word): boolean {
  if (STDOUT_REDIRECTS.has(operator)) simple.stdout.push(target);
  else if (STDERR_REDIRECTS.has(operator)) simple.stderr.push(target);
  else if (operator === "<" || operator === "0<") simple.stdin.push(target);
  else if (!/^\d*<>?$|^\d*>>?$/.test(operator)) return false;
  return true;
}

/** Interpreters a CLI's entry script runs under: `node …/codex.js exec`, `bash ./claude -p`. */
const INTERPRETERS = new Set([
  "node",
  "bun",
  "deno",
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "python",
  "python3",
  "ruby",
  "perl",
]);
const ENTRY_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".sh", ".py", ".exe"]);

/**
 * ADR-0073 §7: the coder CLI a live process runs, from its command line as `ps` prints it
 * (quotes are gone, so this reads words only), or null. Interpreters and their options before
 * the entry script are skipped, and the script's extension is ignored.
 */
export function coderCliOfProcess(commandLine: string): string | null {
  const words = commandLine.trim().split(/\s+/).filter(Boolean);
  let index = 0;
  while (index < words.length) {
    const name = basename(words[index]);
    if (PREFIX_COMMANDS.has(name)) {
      index++;
      continue;
    }
    if (!INTERPRETERS.has(name.replace(/[\d.]+$/, ""))) break;
    index++;
    while (index < words.length && words[index].startsWith("-")) index++;
  }
  const program = words[index];
  if (!program) return null;
  const file = basename(program);
  const ext = extname(file);
  const name = ENTRY_EXTENSIONS.has(ext) ? file.slice(0, file.length - ext.length) : file;
  const rest: Word[] = words
    .slice(index + 1)
    .map((value) => ({ value, literal: true, substitutions: [] }));
  return matchCli(name, rest)?.cli ?? null;
}
