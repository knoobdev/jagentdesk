//go:build windows

package shell

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// These open a real ConPTY (Windows 10 1809+; the CI runner is Server 2022).

func ptySize(cols, rows int) *struct{ Cols, Rows int } { return &struct{ Cols, Rows int }{cols, rows} }

// waitOutput polls the retained output until it contains want.
func waitOutput(t *testing.T, m *Manager, id, want string) string {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for {
		r, werr := m.Read(id, 0, 1<<20)
		if werr != nil {
			t.Fatal(werr)
		}
		if strings.Contains(string(r.Data), want) {
			return string(r.Data)
		}
		if time.Now().After(deadline) {
			t.Fatalf("no %q in %q", want, r.Data)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func waitExit(t *testing.T, m *Manager, id string) *ReadResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := m.Wait(ctx, id); err != nil {
		r, _ := m.Read(id, 0, 1<<20)
		t.Fatalf("%s did not exit: %v; output %q", id, err, r.Data)
	}
	r, _ := m.Read(id, 0, 1<<20)
	return r
}

func TestConPTYCommandUTF8AndExit(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "c", Command: "echo jad-ok & echo Tiếng Việt ┌─┐ & exit 3", PTY: ptySize(80, 24)}); werr != nil {
		t.Fatal(werr)
	}
	r := waitExit(t, m, "c")
	for _, want := range []string{"jad-ok", "Tiếng Việt", "┌─┐"} {
		if !strings.Contains(string(r.Data), want) {
			t.Errorf("no %q in %q", want, r.Data)
		}
	}
	if r.Running || r.ExitCode == nil || *r.ExitCode != 3 {
		t.Fatalf("%+v", r)
	}
}

func TestConPTYInteractiveShell(t *testing.T) {
	m := NewManager()
	// The daemon's Shell tab request.
	if _, werr := m.Start(StartOptions{ShellID: "i", Command: "powershell.exe -NoLogo", PTY: ptySize(80, 24)}); werr != nil {
		t.Fatal(werr)
	}
	// The echo of the typed line has quotes around the pieces; only the
	// output has them joined.
	if werr := m.Input("i", "Write-Output ('jad'+'-ok')\r"); werr != nil {
		t.Fatal(werr)
	}
	waitOutput(t, m, "i", "jad-ok")
	if werr := m.Input("i", "Write-Output ('vi:'+[char]0x1EBF)\r"); werr != nil {
		t.Fatal(werr)
	}
	waitOutput(t, m, "i", "vi:ế")
	if werr := m.Resize("i", 120, 40); werr != nil {
		t.Fatal(werr)
	}
	if werr := m.Input("i", "Write-Output ('w='+$Host.UI.RawUI.WindowSize.Width)\r"); werr != nil {
		t.Fatal(werr)
	}
	waitOutput(t, m, "i", "w=120")
	if werr := m.Input("i", "exit 0\r"); werr != nil {
		t.Fatal(werr)
	}
	if r := waitExit(t, m, "i"); r.ExitCode == nil || *r.ExitCode != 0 {
		t.Fatalf("%+v", r)
	}
	if werr := m.Resize("i", 100, 30); werr == nil {
		t.Fatal("resize after exit should fail")
	}
}

func TestConPTYCtrlCKeepsShell(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "c", Command: "", PTY: ptySize(80, 24)}); werr != nil {
		t.Fatal(werr)
	}
	defer m.KillAll()
	if werr := m.Input("c", "ping -n 600 127.0.0.1\r"); werr != nil {
		t.Fatal(werr)
	}
	waitOutput(t, m, "c", "TTL=")
	if werr := m.Kill("c", "SIGINT"); werr != nil {
		t.Fatal(werr)
	}
	// Runs only once ping is interrupted (it would take 10 minutes otherwise).
	if werr := m.Input("c", "Write-Output ('after'+'-int')\r"); werr != nil {
		t.Fatal(werr)
	}
	waitOutput(t, m, "c", "after-int")
}

func TestConPTYKillEndsTree(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "k", Command: "", PTY: ptySize(80, 24)}); werr != nil {
		t.Fatal(werr)
	}
	// A child in the same console that would outlive the shell if only the
	// shell were killed.
	if werr := m.Input("k", "$p = Start-Process -NoNewWindow -PassThru ping -ArgumentList '-n','600','127.0.0.1'; Write-Output ('child='+$p.Id)\r"); werr != nil {
		t.Fatal(werr)
	}
	out := waitOutput(t, m, "k", "TTL=")
	match := regexp.MustCompile(`child=(\d+)`).FindStringSubmatch(out)
	if match == nil {
		t.Fatalf("no child pid in %q", out)
	}
	pid, _ := strconv.Atoi(match[1])
	child, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(child)
	if werr := m.Kill("k", "SIGTERM"); werr != nil {
		t.Fatal(werr)
	}
	waitExit(t, m, "k")
	if ev, _ := windows.WaitForSingleObject(child, 15000); ev != windows.WAIT_OBJECT_0 {
		t.Fatal("ping outlived the killed terminal")
	}
	if l := m.List(); len(l) != 1 || l[0].Running {
		t.Fatalf("%+v", l)
	}
}

func TestConPTYKillAllDoesNotDeadlock(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "a", Command: "", PTY: ptySize(80, 24)}); werr != nil {
		t.Fatal(werr)
	}
	done := make(chan struct{})
	go func() { m.KillAll(); close(done) }()
	select {
	case <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("KillAll blocked")
	}
	waitExit(t, m, "a")
}
