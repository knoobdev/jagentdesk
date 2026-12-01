package owner

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/conn"
	"jagentdesk/device-agent/internal/state"
)

func TestOwnerAPIGuardsAndConsent(t *testing.T) {
	dir := t.TempDir()
	store, _ := state.Open(dir)
	pr := NewPrompter(nil)
	ag, err := agent.New(store, audit.Open(dir), pr, nil, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	srv := &Server{Agent: ag, Client: &conn.Client{Store: store, Agent: ag}, Prompter: pr, Store: store, Version: "test"}
	if err := srv.Listen(); err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	fi, err := os.Stat(filepath.Join(dir, ControlFile))
	if err != nil || fi.Mode().Perm() != filePerm(0o600) {
		t.Fatalf("control.json %v %v", fi, err)
	}
	var ctl Control
	b, _ := os.ReadFile(filepath.Join(dir, ControlFile))
	_ = json.Unmarshal(b, &ctl)
	get := func(host, token string) int {
		req, _ := http.NewRequest("GET", fmt.Sprintf("http://127.0.0.1:%d/api/status", ctl.Port), nil)
		if host != "" {
			req.Host = host
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if c := get("", ""); c != 401 {
		t.Fatalf("no token: %d", c)
	}
	if c := get("", "wrong"); c != 401 {
		t.Fatalf("wrong token: %d", c)
	}
	if c := get(fmt.Sprintf("evil.example:%d", ctl.Port), ctl.Token); c != 403 {
		t.Fatalf("rebinding host: %d", c)
	}
	if c := get("", ctl.Token); c != 200 {
		t.Fatalf("owner: %d", c)
	}
	// A pending consent is answered through the API (the CLI's "consent allow").
	res := make(chan bool, 1)
	go func() {
		ok, _, _ := pr.Ask(context.Background(), agent.ConsentRequest{SessionID: "s1", Host: "h", Scopes: []string{"screen"}, Timeout: time.Minute})
		res <- ok
	}()
	for i := 0; i < 100 && len(pr.List()) == 0; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	if err := Call(dir, "POST", "/api/consents/s1", map[string]bool{"allow": true}, nil); err != nil {
		t.Fatal(err)
	}
	if !<-res {
		t.Fatal("consent not granted")
	}
	if err := Call(dir, "POST", "/api/consents/nope", map[string]bool{"allow": true}, nil); err == nil {
		t.Fatal("unknown consent accepted")
	}
	// Settings validation: relative folders refused.
	if err := Call(dir, "POST", "/api/settings", map[string]any{"deviceName": "x", "fileRoots": []string{"rel/path"}}, nil); err == nil {
		t.Fatal("relative folder accepted")
	}
}

// filePerm is the mode the file must have. Windows has no Unix modes: Go
// reports 0666 for any file that is not read-only, and the state directory
// (%LOCALAPPDATA%) keeps other users out through its inherited ACL.
func filePerm(unix os.FileMode) os.FileMode {
	if runtime.GOOS == "windows" {
		return 0o666
	}
	return unix
}
