//go:build !windows

package shell

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestBackgroundJobOutputAndExit(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "s1", Command: "echo out; echo err 1>&2; exit 3"}); werr != nil {
		t.Fatal(werr)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := m.Wait(ctx, "s1"); err != nil {
		t.Fatal(err)
	}
	r, werr := m.Read("s1", 0, 1<<20)
	if werr != nil || !strings.Contains(string(r.Data), "out") || !strings.Contains(string(r.Data), "err") {
		t.Fatalf("%q %v", r.Data, werr)
	}
	if r.Running || r.ExitCode == nil || *r.ExitCode != 3 {
		t.Fatalf("%+v", r)
	}
	if l := m.List(); len(l) != 1 || l[0].Running {
		t.Fatalf("%+v", l)
	}
}

func TestRetainedWindowAndKill(t *testing.T) {
	m := NewManager()
	m.retained = 1000
	if _, werr := m.Start(StartOptions{ShellID: "s", Command: "head -c 5000 /dev/zero; sleep 30"}); werr != nil {
		t.Fatal(werr)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		r, _ := m.Read("s", 0, 10)
		if r.TotalBytes == 5000 {
			if r.FirstRetained != 4000 || r.Offset != 4000 {
				t.Fatalf("%+v", r)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("no output")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if werr := m.Kill("s", "SIGTERM"); werr != nil {
		t.Fatal(werr)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := m.Wait(ctx, "s"); err != nil {
		t.Fatal("sleep child kept the job alive:", err)
	}
}

func TestPTY(t *testing.T) {
	m := NewManager()
	if _, werr := m.Start(StartOptions{ShellID: "p", Command: "read x; echo got:$x", PTY: &struct{ Cols, Rows int }{80, 24}}); werr != nil {
		t.Fatal(werr)
	}
	_ = m.Input("p", "hello\n")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = m.Wait(ctx, "p")
	r, _ := m.Read("p", 0, 1<<20)
	if !strings.Contains(string(r.Data), "got:hello") {
		t.Fatalf("%q", r.Data)
	}
}
