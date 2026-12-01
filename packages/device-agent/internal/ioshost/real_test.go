//go:build darwin || linux

package ioshost

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestRealIPhoneControl runs the host against a real iphone-control (CI skips
// it): JAGENTDESK_REAL_IPHONE_CONTROL=/abs/path/to/iphone-control. Everything
// lives in a temp dir with its own HOME. It never sends a command to a phone:
// it starts the daemon, connects `mcp --local`, checks tools/list, reads the
// daemon state and stops. With no device attached it expects no children; an
// attached phone is listed with its state.
func TestRealIPhoneControl(t *testing.T) {
	bin := os.Getenv("JAGENTDESK_REAL_IPHONE_CONTROL")
	if bin == "" {
		t.Skip("set JAGENTDESK_REAL_IPHONE_CONTROL to a real iphone-control " + PinnedVersion)
	}
	dir, err := os.MkdirTemp("/tmp", "jadreal") // unix socket paths are short
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	home := filepath.Join(dir, "home")
	for k, v := range map[string]string{"HOME": home, "XDG_CONFIG_HOME": filepath.Join(home, ".config"),
		"XDG_DATA_HOME": filepath.Join(home, ".local", "share"), "XDG_STATE_HOME": filepath.Join(home, ".local", "state"),
		"XDG_RUNTIME_DIR": filepath.Join(dir, "xdg-run"), "IPHONE_CONTROL_INSTANCE": "jagentdesk"} {
		t.Setenv(k, v)
	}
	h := New(Config{Home: filepath.Join(dir, "agent"), Binary: bin, Poll: 500 * time.Millisecond})
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() { h.Run(ctx); close(done) }()
	deadline := time.Now().Add(60 * time.Second)
	for !strings.HasPrefix(h.Status(), "Running") {
		if s := h.Status(); s != "" && !strings.HasPrefix(s, "Running") {
			t.Fatalf("host failed: %s", s)
		}
		if time.Now().After(deadline) {
			t.Fatalf("not running: %q", h.Status())
		}
		time.Sleep(100 * time.Millisecond)
	}
	info, err := h.daemonInfo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if info.Version != PinnedVersion {
		t.Fatalf("daemon %s, pinned %s", info.Version, PinnedVersion)
	}
	// The daemon finds an attached phone a moment after it starts; let a few polls run.
	time.Sleep(3 * time.Second)
	if info, err = h.daemonInfo(ctx); err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Second) // one poll after that read
	kids := h.Children()
	t.Logf("status %q, daemon state %q, %d children", h.Status(), info.State.State, len(kids))
	for _, c := range kids {
		t.Logf("child %s %s %s iOS %s state %s/%s", c.ChildID, c.Name, c.Model, c.OSVersion, c.State, c.StateDetail)
		if c.Platform != "ios" || !strings.HasPrefix(c.ChildID, "ios-") || c.OSVersion == "" {
			t.Fatalf("%+v", c)
		}
	}
	if len(info.Devices) == 0 && len(kids) != 0 {
		t.Fatalf("children without devices: %+v", kids)
	}
	cancel()
	<-done
	// Stopped means the daemon let go of its socket.
	sctx, scancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer scancel()
	if _, err := h.daemonInfo(sctx); err == nil {
		t.Fatal("daemon still answers after stop")
	}
}
