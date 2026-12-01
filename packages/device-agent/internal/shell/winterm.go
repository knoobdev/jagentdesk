package shell

// Platform-independent parts of the Windows terminal (ConPTY): which shell the
// Shell tab gets, its command line, the environment block and the console
// size. They live outside the windows build so the tests run on every OS.

import (
	"sort"
	"strings"
	"unicode/utf16"
)

// psUTF8 switches the console code pages and PowerShell's pipe encoding to
// UTF-8 (no BOM), so native commands and PowerShell output keep Vietnamese
// text and box drawing. No spaces or quotes: it is one argument as is.
const psUTF8 = "[Console]::InputEncoding=[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding"

// isInteractiveShellRequest reports whether a pty start asks for "a shell"
// rather than a specific command. Daemons up to v0.12.8 send
// "powershell.exe -NoLogo" for the Shell tab on Windows; the agent picks the
// best shell itself (pwsh first).
func isInteractiveShellRequest(command string) bool {
	switch strings.ToLower(strings.Join(strings.Fields(command), " ")) {
	case "", "powershell.exe -nologo", "powershell -nologo", "powershell.exe", "powershell", "pwsh.exe", "pwsh":
		return true
	}
	return false
}

type winShell struct {
	Path string
	Args []string // Args[0] is Path
}

// pickWindowsShell returns pwsh (PowerShell 7) when installed, else Windows
// PowerShell, else cmd.exe, each started so the console speaks UTF-8.
// lookPath is exec.LookPath; getenv is os.Getenv; exists reports a regular file.
func pickWindowsShell(lookPath func(string) (string, error), getenv func(string) string, exists func(string) bool) winShell {
	find := func(name string, fallbacks ...string) string {
		if p, err := lookPath(name); err == nil {
			return p
		}
		for _, f := range fallbacks {
			if f != "" && exists(f) {
				return f
			}
		}
		return ""
	}
	under := func(env, rel string) string {
		if root := getenv(env); root != "" {
			return strings.TrimRight(root, `\`) + `\` + rel
		}
		return ""
	}
	if p := find("pwsh.exe", under("ProgramFiles", `PowerShell\7\pwsh.exe`)); p != "" {
		return winShell{Path: p, Args: []string{p, "-NoLogo", "-NoExit", "-Command", psUTF8}}
	}
	if p := find("powershell.exe", under("SystemRoot", `System32\WindowsPowerShell\v1.0\powershell.exe`)); p != "" {
		return winShell{Path: p, Args: []string{p, "-NoLogo", "-NoExit", "-Command", psUTF8}}
	}
	p := find("cmd.exe", getenv("ComSpec"), under("SystemRoot", `System32\cmd.exe`))
	if p == "" {
		p = "cmd.exe"
	}
	return winShell{Path: p, Args: []string{p, "/d", "/k", "chcp 65001>nul"}}
}

// cmdJobLine is the raw command line that runs one command through cmd.exe in
// a UTF-8 console. cmd /s strips exactly the outer quotes, so the command keeps
// its own quoting (os/exec's backslash escaping means nothing to cmd).
func cmdJobLine(cmdPath, command string) string {
	return quoteArg(cmdPath) + ` /d /s /c "chcp 65001>nul & ` + command + `"`
}

// composeCommandLine joins argv with the CommandLineToArgvW quoting rules
// (the same as syscall.EscapeArg).
func composeCommandLine(args []string) string {
	q := make([]string, len(args))
	for i, a := range args {
		q[i] = quoteArg(a)
	}
	return strings.Join(q, " ")
}

func quoteArg(s string) string {
	if s == "" {
		return `""`
	}
	if !strings.ContainsAny(s, " \t\"") {
		return s
	}
	var b strings.Builder
	b.WriteByte('"')
	slashes := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '\\':
			slashes++
		case '"':
			b.WriteString(strings.Repeat(`\`, slashes+1))
			slashes = 0
		default:
			slashes = 0
		}
		b.WriteByte(c)
	}
	b.WriteString(strings.Repeat(`\`, slashes))
	b.WriteByte('"')
	return b.String()
}

// envBlock builds a CREATE_UNICODE_ENVIRONMENT block: the last value of a
// name wins (names compare case-insensitively, as Windows does), entries are
// sorted, each ends in NUL and the block in another NUL. Nil env means
// inherit, so it returns nil.
func envBlock(env []string) []uint16 {
	if env == nil {
		return nil
	}
	byName := map[string]string{}
	for _, kv := range env {
		// The name ends at the first '=' after the first character, so the
		// per-drive "=C:=C:\dir" entries keep their name.
		i := strings.IndexByte(kv, '=')
		if i == 0 {
			if j := strings.IndexByte(kv[1:], '='); j >= 0 {
				i = j + 1
			} else {
				i = -1
			}
		}
		if i <= 0 || strings.ContainsRune(kv, 0) {
			continue
		}
		byName[strings.ToUpper(kv[:i])] = kv
	}
	keys := make([]string, 0, len(byName))
	for k := range byName {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var out []uint16
	for _, k := range keys {
		out = append(out, utf16.Encode([]rune(byName[k]))...)
		out = append(out, 0)
	}
	if len(out) == 0 {
		out = append(out, 0)
	}
	return append(out, 0)
}

// consoleSize clamps a requested terminal size to what a console accepts.
func consoleSize(cols, rows int) (int16, int16) {
	clamp := func(v, def int) int16 {
		if v <= 0 {
			return int16(def)
		}
		return int16(min(v, 32767))
	}
	return clamp(cols, 80), clamp(rows, 24)
}
