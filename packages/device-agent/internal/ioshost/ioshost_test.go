//go:build darwin || linux

package ioshost

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

func buildFake(t *testing.T) string {
	t.Helper()
	// Unix socket paths are limited to ~104 bytes; keep the dir short.
	dir, err := os.MkdirTemp("/tmp", "jadios")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	bin := filepath.Join(dir, "iphone-control")
	out, err := exec.Command("go", "build", "-o", bin, "./testdata/fake-iphone-control").CombinedOutput()
	if err != nil {
		t.Fatalf("build fake: %v\n%s", err, out)
	}
	return bin
}

type sink struct {
	mu      sync.Mutex
	headers []map[string]any
	data    [][]byte
}

func (s *sink) SendJSON(v any) error { return nil }
func (s *sink) SendBinary(h any, p []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.headers = append(s.headers, h.(map[string]any))
	s.data = append(s.data, p)
	return nil
}

func readLog(t *testing.T, p string) []map[string]any {
	b, _ := os.ReadFile(p)
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		var m map[string]any
		if json.Unmarshal([]byte(line), &m) == nil {
			out = append(out, m)
		}
	}
	return out
}

// Contract test (A45.6 without a real iPhone): the host runs the sidecar the
// documented way, lists the iPhone as a child, and drives it with the
// documented tool names and arguments; tapping the Clock element from the UI
// tree opens Clock.
func TestIOSHostAgainstFakeSidecar(t *testing.T) {
	bin := buildFake(t)
	home := filepath.Dir(bin)
	logPath := filepath.Join(home, "calls.jsonl")
	t.Setenv("FAKE_IPHONE_LOG", logPath)
	h := New(Config{Home: home, Binary: bin, Poll: 200 * time.Millisecond})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	changed := make(chan struct{}, 4)
	h.OnChange(func() { changed <- struct{}{} })
	go h.Run(ctx)
	select {
	case <-changed:
	case <-ctx.Done():
		t.Fatal("no child appeared: ", h.Status())
	}
	kids := h.Children()
	if len(kids) != 1 || kids[0].Platform != "ios" || kids[0].State != "ready" || kids[0].OSVersion != "27.0" {
		t.Fatalf("%+v", kids)
	}
	target := h.Target(kids[0].ChildID)
	req := func(typ string, params map[string]any) (map[string]any, *wire.Error) {
		params["type"], params["requestId"], params["sessionId"] = typ, "r1", "s1"
		raw, _ := json.Marshal(params)
		return target.Handle(ctx, typ, raw, &sink{})
	}
	s := &sink{}
	raw, _ := json.Marshal(map[string]any{"type": "device.screenshot.request", "requestId": "r0", "sessionId": "s1", "maxEdge": 640, "quality": 60})
	if _, werr := target.Handle(ctx, "device.screenshot.request", raw, s); werr != nil {
		t.Fatal(werr)
	}
	p := s.headers[0]["payload"].(map[string]any)
	if p["sourceWidth"] != 393 || p["sourceHeight"] != 852 || p["height"] != 640 || len(s.data[0]) == 0 {
		t.Fatalf("screenshot %+v", p)
	}
	if kids := h.Children(); kids[0].Screen == nil || kids[0].Screen.Width != 393 {
		t.Fatalf("screen not learned: %+v", kids[0].Screen)
	}
	tree, werr := req("device.ui_tree.request", map[string]any{"filter": "Clock", "maxNodes": 50})
	if werr != nil {
		t.Fatal(werr)
	}
	nodes := tree["nodes"].([]wire.UINode)
	var clock *wire.UINode
	for i := range nodes {
		if nodes[i].Label == "Clock" {
			clock = &nodes[i]
		}
	}
	if clock == nil {
		t.Fatalf("no Clock in %+v", nodes)
	}
	// device_tap_element on the daemon = ui_tree + tap at the element's centre.
	if _, werr := req("device.input.request", map[string]any{"action": map[string]any{"kind": "tap", "x": clock.Bounds.X + clock.Bounds.Width/2, "y": clock.Bounds.Y + clock.Bounds.Height/2}}); werr != nil {
		t.Fatal(werr)
	}
	found, werr := req("device.wait_for.request", map[string]any{"text": "World Clock", "timeoutMs": 2000})
	if werr != nil || found["found"] != true {
		t.Fatalf("Clock did not open: %+v %v", found, werr)
	}
	for _, step := range []struct {
		typ    string
		params map[string]any
	}{
		{"device.button.request", map[string]any{"button": "home"}},
		{"device.open.request", map[string]any{"app": "Clock"}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "swipe", "from": map[string]any{"x": 200, "y": 700}, "to": map[string]any{"x": 200, "y": 200}, "durationMs": 300}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "long_press", "x": 50, "y": 60, "durationMs": 800}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "type", "text": "Xin chào"}}},
		{"device.open.request", map[string]any{"url": "https://example.org/"}},
	} {
		if _, werr := req(step.typ, step.params); werr != nil {
			t.Fatalf("%s: %v", step.typ, werr)
		}
	}
	if _, werr := req("device.shell.start.request", map[string]any{"shellId": "x", "command": "ls"}); werr == nil || werr.Code != wire.ErrNotSupported {
		t.Fatalf("shell on iPhone: %v", werr)
	}
	// Documented tool and argument names, in order.
	want := map[string][]string{
		"iphone_select_device": {"device"},
		"iphone_screenshot":    {},
		"iphone_list_elements": {"filter", "limit"},
		"iphone_tap":           {"x", "y", "count"},
		"iphone_wait_for":      {"text", "timeout"},
		"iphone_press_button":  {"button"},
		"iphone_launch_app":    {"app"},
		"iphone_swipe":         {"from_x", "from_y", "to_x", "to_y", "seconds"},
		"iphone_long_press":    {"x", "y", "seconds"},
		"iphone_type_text":     {"text"},
		"iphone_open_url":      {"url"},
	}
	seen := map[string]bool{}
	for _, c := range readLog(t, logPath) {
		tool := c["tool"].(string)
		seen[tool] = true
		args, _ := c["args"].(map[string]any)
		if keys, ok := want[tool]; ok {
			for _, k := range keys {
				if _, ok := args[k]; !ok {
					t.Fatalf("%s called without %s: %v", tool, k, args)
				}
			}
		}
	}
	for tool := range want {
		if !seen[tool] {
			t.Fatalf("%s never called", tool)
		}
	}
}

func TestInstallerVerifiesSignedManifest(t *testing.T) {
	target, err := Target()
	if err != nil {
		t.Skip(err)
	}
	bin := buildFake(t)
	binBytes, _ := os.ReadFile(bin)
	var tgz bytes.Buffer
	gz := gzip.NewWriter(&tgz)
	tw := tar.NewWriter(gz)
	_ = tw.WriteHeader(&tar.Header{Name: "iphone-control-v0.3.3/iphone-control", Mode: 0o755, Size: int64(len(binBytes)), Typeflag: tar.TypeReg})
	_, _ = tw.Write(binBytes)
	tw.Close()
	gz.Close()
	sum := sha256.Sum256(tgz.Bytes())
	asset := fmt.Sprintf("iphone-control-v%s-%s.tar.gz", PinnedVersion, target)
	man, _ := json.Marshal(map[string]any{"schema": 1, "publisher": Publisher, "version": PinnedVersion, "target": target, "asset": asset,
		"sha256": hex.EncodeToString(sum[:]), "size": tgz.Len(), "unattended": true})
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	sig := ed25519.Sign(priv, man)
	badSig := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, ".manifest.json"):
			w.Write(man)
		case strings.HasSuffix(r.URL.Path, ".manifest.json.sig"):
			if badSig {
				s := append([]byte(nil), sig...)
				s[0] ^= 1
				w.Write(s)
				return
			}
			w.Write(sig)
		case strings.HasSuffix(r.URL.Path, asset):
			w.Write(tgz.Bytes())
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	dir := t.TempDir()
	in := &Installer{Dir: dir, BaseURL: srv.URL, KeyHex: hex.EncodeToString(pub)}
	badSig = true
	if err := in.Install(context.Background()); err == nil {
		t.Fatal("bad signature accepted")
	}
	if _, err := os.Stat(in.BinPath()); err == nil {
		t.Fatal("binary installed despite bad signature")
	}
	badSig = false
	if err := in.Install(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(in.BinPath()); err != nil {
		t.Fatal(err)
	}
	// The real publisher key is pinned and well-formed.
	if b, err := hex.DecodeString(PublisherKeyHex); err != nil || len(b) != 32 {
		t.Fatal("pinned key malformed")
	}
}
