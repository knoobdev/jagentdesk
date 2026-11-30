import {
  APP_LAUNCH_REFUSED_MESSAGE,
  NO_BROWSER_HOST_MESSAGE,
  OPENED_IN_APP_PREFIX,
  SHIM_ENDPOINT_FILE,
  SHIM_MARKER_FILE,
} from "./shim-script.js";

/**
 * The macOS/Linux agent shim (spec 04 §27b item 3b, ADR-0075 §1), installed as `open`, `xdg-open`
 * and `jagentdesk-browser.js`. It is a plain /bin/sh program, so it runs without the daemon's
 * runtime. The packaged daemon runs on the Electron binary inside JAgentDesk.app; a shim that
 * executed that binary started whatever build sat at that path, so an agent's `open <url>` after
 * the user replaced the app ran the new, not yet approved build and macOS asked for permissions.
 *
 * - Web targets go to the daemon's loopback route with /usr/bin/curl (part of macOS). Without curl
 *   the daemon's own Node is used, and only when that Node is not Electron. No daemon: a short
 *   error, nothing else runs.
 * - Anything that would start JAgentDesk itself (`-a JAgentDesk`, `-b …jagentdesk…`, a
 *   `JAgentDesk.app` path, a `jagentdesk:` link) is refused.
 * - Everything else runs the real system command with the same arguments.
 *
 * The file is also valid CommonJS: Vite, Create React App and webpack-dev-server run a `.js`
 * BROWSER with their own Node, which hands the arguments to /bin/sh. The shell part sits in a
 * block comment, so it must not contain the comment terminator.
 */
export function renderPosixAgentBrowserShim(input: { nodePath: string | null }): string {
  const header = [
    "#!/bin/sh",
    '":" /*',
    "# JAgentDesk agent browser shim. Written by the JAgentDesk daemon at startup; edits are lost.",
    "set -f",
    `NO_BROWSER=${shellQuote(NO_BROWSER_HOST_MESSAGE)}`,
    `OPENED=${shellQuote(OPENED_IN_APP_PREFIX)}`,
    `REFUSED=${shellQuote(APP_LAUNCH_REFUSED_MESSAGE)}`,
    `MARKER=${shellQuote(SHIM_MARKER_FILE)}`,
    `ENDPOINT_FILE=${shellQuote(SHIM_ENDPOINT_FILE)}`,
    `NODE=${shellQuote(input.nodePath ?? "")}`,
  ].join("\n");
  if (POSIX_SHIM_SHELL.includes("*/")) {
    throw new Error("The shell part of the agent shim must not close the JavaScript comment");
  }
  return `${header}\n${POSIX_SHIM_SHELL}*/\n${POSIX_SHIM_NODE}`;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

// No `${` below: this is a template literal. Keep the shell POSIX (dash on Linux).
const POSIX_SHIM_SHELL = String.raw`TAB=$(printf '\t')
CR=$(printf '\r')
SHIM_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NODE_POST='const fs=require("fs");fetch(process.argv[1],{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+process.env.JAGENTDESK_SHIM_TOKEN},body:fs.readFileSync(process.argv[2]),signal:AbortSignal.timeout(120000)}).then(async(r)=>{process.stdout.write((await r.text())+"\n"+r.status)}).catch(()=>process.exit(7))'

lower() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]'
}

quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

json_str() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e "s/$TAB/\\\\t/g" -e "s/$CR/\\\\r/g" |
    awk 'NR > 1 { printf "%s", "\\n" } { printf "%s", $0 }'
}

refuse() {
  echo "$REFUSED $1" >&2
  exit 1
}

# An application name or path given to open -a.
names_jagentdesk() {
  _b=$(basename -- "$(lower "$1" | sed 's:/*$::')")
  case "$_b" in
    jagentdesk | jagentdesk.app | "jagentdesk "* | jagentdesk*.app | jagentdesk*.appimage) return 0 ;;
  esac
  return 1
}

# An operand that would start JAgentDesk: its URL scheme, the app bundle or the Linux binary.
launches_app() {
  _l=$(lower "$1")
  case "$_l" in
    jagentdesk:*) return 0 ;;
  esac
  _l=$(printf '%s' "$_l" | sed -e 's:/*$::' -e 's:\.app/contents.*$:.app:')
  _b=$(basename -- "$_l")
  case "$_b" in
    jagentdesk*.app | jagentdesk*.appimage) return 0 ;;
    jagentdesk | "jagentdesk "*) [ -f "$1" ] && return 0 ;;
  esac
  return 1
}

has_web_ext() {
  case "$1" in
    *.[Hh][Tt][Mm][Ll] | *.[Hh][Tt][Mm] | *.[Ss][Vv][Gg] | *.[Pp][Dd][Ff]) return 0 ;;
  esac
  return 1
}

# Sets TARGET_KIND (url, fileUrl or path) and TARGET_VALUE when the argument is a web target.
web_target() {
  TARGET_KIND=''
  TARGET_VALUE=''
  case "$1" in
    [Hh][Tt][Tt][Pp]://* | [Hh][Tt][Tt][Pp][Ss]://*)
      TARGET_KIND=url
      TARGET_VALUE=$1
      return 0
      ;;
  esac
  has_web_ext "$1" || return 1
  case "$1" in
    [Ff][Ii][Ll][Ee]://*)
      TARGET_KIND=fileUrl
      TARGET_VALUE=$1
      return 0
      ;;
  esac
  if printf '%s\n' "$1" | grep -Eq '^[A-Za-z][A-Za-z0-9+.-]*:'; then
    return 1
  fi
  case "$1" in
    /*) _p=$1 ;;
    *) _p="$(pwd)/$(printf '%s' "$1" | sed 's:^\(\./\)*::')" ;;
  esac
  [ -f "$_p" ] || return 1
  TARGET_KIND=path
  TARGET_VALUE=$_p
  return 0
}

find_real() {
  _saved_ifs=$IFS
  IFS=:
  for _dir in $PATH; do
    [ -n "$_dir" ] || continue
    [ -e "$_dir/$MARKER" ] && continue
    if [ -f "$_dir/$1" ] && [ -x "$_dir/$1" ]; then
      IFS=$_saved_ifs
      REAL="$_dir/$1"
      return 0
    fi
  done
  IFS=$_saved_ifs
  return 1
}

pass_through() {
  _name=$1
  shift
  if ! find_real "$_name"; then
    echo "$_name: command not found" >&2
    return 127
  fi
  "$REAL" "$@"
}

read_endpoint() {
  EP_URL=''
  EP_TOKEN=''
  [ -r "$SHIM_DIR/$ENDPOINT_FILE" ] || return 0
  _ep=$(cat "$SHIM_DIR/$ENDPOINT_FILE")
  EP_URL=$(printf '%s' "$_ep" | sed -n 's#.*"url":"\([^"]*\)".*#\1#p')
  EP_TOKEN=$(printf '%s' "$_ep" | sed -n 's#.*"token":"\([^"]*\)".*#\1#p')
}

# Prints the response body, a newline and the HTTP status. The token goes through stdin or the
# environment, never argv.
http_post() {
  _tmpdir=$TMPDIR
  [ -n "$_tmpdir" ] || _tmpdir=/tmp
  _tmp=$(mktemp "$_tmpdir/jagentdesk-shim.XXXXXX") || return 1
  printf '%s' "$3" >"$_tmp"
  if command -v curl >/dev/null 2>&1; then
    printf 'header = "authorization: Bearer %s"\n' "$2" |
      curl -sS -m 120 -K - -X POST -H 'content-type: application/json' --data-binary "@$_tmp" \
        -w '\n%{http_code}' "$1" 2>/dev/null
    _rc=$?
  elif [ -n "$NODE" ] && [ -x "$NODE" ]; then
    JAGENTDESK_SHIM_TOKEN=$2 "$NODE" -e "$NODE_POST" "$1" "$_tmp"
    _rc=$?
  else
    echo "JAgentDesk needs curl to open web pages from an agent." >&2
    _rc=1
  fi
  rm -f "$_tmp"
  return $_rc
}

unreachable() {
  echo "Could not reach JAgentDesk to open $TARGET_VALUE. $NO_BROWSER." >&2
}

open_in_app() {
  read_endpoint
  if [ -z "$JAGENTDESK_AGENT_ID" ] || [ -z "$EP_URL" ]; then
    unreachable
    return 1
  fi
  _body="{\"agentId\":\"$(json_str "$JAGENTDESK_AGENT_ID")\",\"target\":{\"$TARGET_KIND\":\"$(json_str "$TARGET_VALUE")\"}}"
  if ! _resp=$(http_post "$EP_URL" "$EP_TOKEN" "$_body"); then
    unreachable
    return 1
  fi
  _code=$(printf '%s\n' "$_resp" | tail -n 1)
  _json=$(printf '%s\n' "$_resp" | sed '$d')
  if [ "$_code" = 200 ] && printf '%s' "$_json" | grep -q '"ok":true'; then
    _url=$(printf '%s' "$_json" | sed -n 's#.*"url":"\([^"]*\)".*#\1#p')
    if [ "$TARGET_KIND" = url ]; then
      echo "$OPENED $_url"
    else
      echo "$OPENED $_url ($TARGET_VALUE)"
    fi
    return 0
  fi
  _message=$(printf '%s' "$_json" | sed -nE 's#.*"message":"(([^"\\]|\\.)*)".*#\1#p' |
    sed -e 's/\\"/"/g' -e 's/\\\\/\\/g')
  [ -n "$_message" ] || _message=$NO_BROWSER
  echo "$_message" >&2
  return 1
}

# open(1). Flags that only change how a URL is shown are dropped when it opens in the app; any
# other flag means the caller chose an application, so the call passes through unchanged.
run_open() {
  _all=''
  _ops=''
  _flags=''
  _next=''
  _choose=0
  _after_args=0
  for _arg in "$@"; do
    _all="$_all $(quote "$_arg")"
    [ "$_after_args" = 1 ] && continue
    _operand=''
    case "$_next" in
      a)
        _next=''
        names_jagentdesk "$_arg" && refuse "$_arg"
        continue
        ;;
      b)
        _next=''
        case "$(lower "$_arg")" in
          *jagentdesk*) refuse "$_arg" ;;
        esac
        continue
        ;;
      u)
        _next=''
        _operand=$_arg
        ;;
      *)
        case "$_arg" in
          -a) _next=a; _choose=1; continue ;;
          -b) _next=b; _choose=1; continue ;;
          -u) _next=u; continue ;;
          --args) _after_args=1; _choose=1; continue ;;
          -g | -n | -F | -W | -j | --background | --new | --fresh | --wait-apps | --hide)
            _flags="$_flags $(quote "$_arg")"
            continue
            ;;
          -*) _choose=1; continue ;;
        esac
        _operand=$_arg
        ;;
    esac
    launches_app "$_operand" && refuse "$_operand"
    _ops="$_ops $(quote "$_operand")"
  done
  if [ "$_choose" = 1 ] || [ -z "$_ops" ]; then
    eval "set -- $_all"
    pass_through open "$@"
    return $?
  fi
  eval "set -- $_ops"
  _status=0
  _web=0
  _rest=''
  for _op in "$@"; do
    if web_target "$_op"; then
      _web=1
      open_in_app || _status=1
    else
      _rest="$_rest $(quote "$_op")"
    fi
  done
  if [ "$_web" = 0 ]; then
    eval "set -- $_all"
    pass_through open "$@"
    return $?
  fi
  if [ -n "$_rest" ]; then
    eval "set -- $_flags $_rest"
    pass_through open "$@" || _status=$?
  fi
  return $_status
}

run_xdg_open() {
  _name=$1
  shift
  if [ $# -ne 1 ]; then
    pass_through "$_name" "$@"
    return $?
  fi
  case "$1" in
    -*)
      pass_through "$_name" "$@"
      return $?
      ;;
  esac
  launches_app "$1" && refuse "$1"
  if web_target "$1"; then
    open_in_app
    return $?
  fi
  pass_through "$_name" "$@"
}

# BROWSER: tools put their own arguments first and the URL last.
run_browser() {
  if [ $# -eq 0 ]; then
    echo "Usage: jagentdesk-browser <url>" >&2
    return 2
  fi
  for _arg in "$@"; do :; done
  if ! web_target "$_arg"; then
    if printf '%s\n' "$_arg" | grep -Eq '^[A-Za-z0-9_.-]+:[0-9]+(/|$)'; then
      TARGET_KIND=url
      TARGET_VALUE="http://$_arg"
    else
      echo "JAgentDesk opens only http(s) URLs and .html, .htm, .svg or .pdf files in its browser: $_arg" >&2
      return 2
    fi
  fi
  open_in_app
}

case "$(basename -- "$0" | sed -e 's/\.[Cc]\{0,1\}[Jj][Ss]$//' | tr '[:upper:]' '[:lower:]')" in
  open) run_open "$@" ;;
  xdg-open) run_xdg_open xdg-open "$@" ;;
  *) run_browser "$@" ;;
esac
exit $?
`;

const POSIX_SHIM_NODE = `// Run by Node (a dev server's BROWSER): hand the arguments to the shell program above.
const { spawnSync } = require("node:child_process");
const result = spawnSync("/bin/sh", [__filename, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status === null ? 1 : result.status);
`;
