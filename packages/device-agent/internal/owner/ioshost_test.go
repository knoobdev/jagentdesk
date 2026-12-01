//go:build darwin || linux

package owner

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/conn"
	"jagentdesk/device-agent/internal/ioshost"
	"jagentdesk/device-agent/internal/state"
)

// settings.iosHost from the API turns host mode on and off at run time, the
// page's Save (no iosHost in the body) keeps it, and /api/status shows it.
func TestOwnerAPIIOSHostSetting(t *testing.T) {
	dir := t.TempDir()
	store, _ := state.Open(dir)
	pr := NewPrompter(nil)
	ag, err := agent.New(store, audit.Open(dir), pr, nil, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// No sidecar binary and no download: the host reports why it cannot start.
	m := ioshost.NewManager(ctx, ioshost.Config{Home: dir, Binary: filepath.Join(dir, "missing", "iphone-control")})
	ag.OnPolicyChange(func() { m.SetEnabled(ag.Settings().IOSHost) })
	srv := &Server{Agent: ag, Client: &conn.Client{Store: store, Agent: ag}, Prompter: pr, Store: store, Version: "test", IOSHost: m}
	if err := srv.Listen(); err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	type ios struct {
		On     bool   `json:"on"`
		Status string `json:"status"`
	}
	status := func() ios {
		var st struct {
			IOSHost *ios `json:"iosHost"`
		}
		if err := Call(dir, "GET", "/api/status", nil, &st); err != nil || st.IOSHost == nil {
			t.Fatal(err, st)
		}
		return *st.IOSHost
	}
	if s := status(); s.On || s.Status != "Off" {
		t.Fatalf("%+v", s)
	}
	if err := Call(dir, "POST", "/api/settings", map[string]any{"iosHost": true}, nil); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for !strings.Contains(status().Status, "iphone-control is not installed") {
		if time.Now().After(deadline) {
			t.Fatalf("%+v", status())
		}
		time.Sleep(50 * time.Millisecond)
	}
	if err := Call(dir, "POST", "/api/settings", map[string]any{"deviceName": "x"}, nil); err != nil || !status().On {
		t.Fatal("page Save turned host mode off", err)
	}
	if st, _ := store.Settings(); !st.IOSHost {
		t.Fatal("not persisted")
	}
	if err := Call(dir, "POST", "/api/settings", map[string]any{"iosHost": false}, nil); err != nil {
		t.Fatal(err)
	}
	for m.Running() || status().On {
		if time.Now().After(deadline) {
			t.Fatal("still on")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
