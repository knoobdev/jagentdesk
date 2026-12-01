package shell

import (
	"errors"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestInteractiveShellRequest(t *testing.T) {
	for _, c := range []string{"", "  ", "powershell.exe -NoLogo", "PowerShell.exe   -nologo", "pwsh", "powershell"} {
		if !isInteractiveShellRequest(c) {
			t.Errorf("%q should open the shell", c)
		}
	}
	for _, c := range []string{"echo jad-ok", "powershell.exe -NoLogo -Command dir", "cmd.exe /c dir"} {
		if isInteractiveShellRequest(c) {
			t.Errorf("%q is a command", c)
		}
	}
}

func TestPickWindowsShell(t *testing.T) {
	env := map[string]string{"ProgramFiles": `C:\Program Files`, "SystemRoot": `C:\Windows`, "ComSpec": `C:\Windows\system32\cmd.exe`}
	getenv := func(k string) string { return env[k] }
	notOnPath := func(string) (string, error) { return "", errors.New("not found") }
	onPath := func(names ...string) func(string) (string, error) {
		return func(n string) (string, error) {
			for _, x := range names {
				if x == n {
					return `D:\bin\` + n, nil
				}
			}
			return "", errors.New("not found")
		}
	}
	files := func(paths ...string) func(string) bool {
		return func(p string) bool {
			for _, x := range paths {
				if x == p {
					return true
				}
			}
			return false
		}
	}

	sh := pickWindowsShell(onPath("pwsh.exe", "powershell.exe"), getenv, files())
	if sh.Path != `D:\bin\pwsh.exe` || strings.Join(sh.Args[1:], " ") != "-NoLogo -NoExit -Command "+psUTF8 {
		t.Fatalf("pwsh on PATH: %+v", sh)
	}
	// A service's PATH may miss PowerShell 7; its default install dir still counts.
	sh = pickWindowsShell(notOnPath, getenv, files(`C:\Program Files\PowerShell\7\pwsh.exe`, `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`))
	if sh.Path != `C:\Program Files\PowerShell\7\pwsh.exe` {
		t.Fatalf("pwsh in Program Files: %+v", sh)
	}
	sh = pickWindowsShell(notOnPath, getenv, files(`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`))
	if sh.Path != `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` || sh.Args[len(sh.Args)-1] != psUTF8 {
		t.Fatalf("Windows PowerShell: %+v", sh)
	}
	sh = pickWindowsShell(notOnPath, getenv, files(`C:\Windows\system32\cmd.exe`))
	if sh.Path != `C:\Windows\system32\cmd.exe` || strings.Join(sh.Args[1:], " ") != "/d /k chcp 65001>nul" {
		t.Fatalf("cmd fallback: %+v", sh)
	}
	if strings.ContainsAny(psUTF8, " \t\"") {
		t.Fatal("the UTF-8 preamble must stay one unquoted argument")
	}
}

func TestCommandLines(t *testing.T) {
	got := composeCommandLine([]string{`C:\Program Files\PowerShell\7\pwsh.exe`, "-NoLogo", "", `a"b`, `x\`, `dir\ "y z"`})
	want := `"C:\Program Files\PowerShell\7\pwsh.exe" -NoLogo "" "a\"b" x\ "dir\ \"y z\""`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	if got := quoteArg(`C:\dir with space\`); got != `"C:\dir with space\\"` {
		t.Fatal(got)
	}
	if got := cmdJobLine(`C:\Windows\system32\cmd.exe`, `echo "Tiếng Việt" && dir`); got != `C:\Windows\system32\cmd.exe /d /s /c "chcp 65001>nul & echo "Tiếng Việt" && dir"` {
		t.Fatal(got)
	}
}

func TestEnvBlock(t *testing.T) {
	if envBlock(nil) != nil {
		t.Fatal("nil env inherits")
	}
	b := envBlock([]string{"Path=C:\\a", "=C:=C:\\work", "LANG=vi", "PATH=C:\\b", "bad", "X=Tiếng"})
	if b[len(b)-1] != 0 || b[len(b)-2] != 0 {
		t.Fatal("block must end in two NULs")
	}
	entries := strings.Split(string(utf16.Decode(b[:len(b)-2])), "\x00")
	if got := strings.Join(entries, "|"); got != `=C:=C:\work|LANG=vi|PATH=C:\b|X=Tiếng` {
		t.Fatal(got)
	}
	if b := envBlock([]string{}); len(b) != 2 {
		t.Fatalf("empty env: %v", b)
	}
}

func TestConsoleSize(t *testing.T) {
	for _, c := range []struct{ cols, rows, wc, wr int }{{0, 0, 80, 24}, {-1, 50, 80, 50}, {120, 40, 120, 40}, {100000, 100000, 32767, 32767}} {
		gc, gr := consoleSize(c.cols, c.rows)
		if int(gc) != c.wc || int(gr) != c.wr {
			t.Errorf("%d×%d → %d×%d", c.cols, c.rows, gc, gr)
		}
	}
}
