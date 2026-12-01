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
	"errors"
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

	"jagentdesk/device-agent/internal/mcpclient"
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
	t.Helper()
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

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// The fake fails on a named instance exactly like iphone-control 0.3.3, so the
// old `--instance jagentdesk` would have failed this test.
func TestFakeRejectsUnregisteredInstanceLikeTheRealOne(t *testing.T) {
	bin := buildFake(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	sock := filepath.Join(filepath.Dir(bin), "x.sock")
	out, err := exec.Command(bin, "--data-dir", t.TempDir(), "--socket", sock, "--instance", "jagentdesk", "daemon").CombinedOutput()
	var ee *exec.ExitError
	if !errors.As(err, &ee) || ee.ExitCode() != 1 {
		t.Fatalf("want exit 1, got %v\n%s", err, out)
	}
	want := "Error: 没有名叫 jagentdesk 的实例（登记目录 " + filepath.Join(home, ".config", "iphone-control", "instances") + "）；instance list 列出已有的"
	if strings.TrimSpace(string(out)) != want {
		t.Fatalf("got %q\nwant %q", out, want)
	}
	if out, err := exec.Command(bin, "--data-dir", t.TempDir(), "--socket", sock, "--bogus", "daemon").CombinedOutput(); err == nil {
		t.Fatalf("unknown option accepted: %s", out)
	}
	if out, err := exec.Command(bin, "--data-dir", t.TempDir(), "--socket", sock, "mcp", "--stdio").CombinedOutput(); err == nil {
		t.Fatalf("unknown mcp option accepted: %s", out)
	}
	h := New(Config{Home: t.TempDir(), Binary: bin})
	for _, a := range h.globalArgs() {
		if a == "--instance" {
			t.Fatal("the host passes --instance")
		}
	}
}

func readFixture(t *testing.T, name string, v any) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "fake-iphone-control", "contract", name))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		t.Fatal(name, err)
	}
}

// Shapes recorded from the real iphone-control 0.3.3 with an unsigned iPhone 13.
func TestRealContractFixtures(t *testing.T) {
	var sock struct {
		Response struct {
			Kind string `json:"kind"`
			Text string `json:"text"`
		} `json:"response"`
	}
	readFixture(t, "socket-daemon-needs-signing.json", &sock)
	info, err := parseDaemonInfo(sock.Response.Text)
	if err != nil || sock.Response.Kind != "text" {
		t.Fatal(err, sock.Response.Kind)
	}
	kids := childrenFromDaemon(info, time.Now())
	if len(kids) != 1 {
		t.Fatalf("%+v", kids)
	}
	c := kids[0].info
	if c.ChildID != "ios-00008110-000000000000001e" || kids[0].udid != "00008110-000000000000001E" || c.Name != "iPhone" ||
		c.Model != "iPhone14,5" || c.OSVersion != "18.5" || c.FormFactor != "phone" || c.Platform != "ios" ||
		c.State != "unavailable" || c.StateDetail != "signing_needed" || c.ResignDueInDays != nil {
		t.Fatalf("%+v", c)
	}
	if got := statusLine(info); !strings.Contains(got, "signing needed") {
		t.Fatal(got)
	}
	readFixture(t, "socket-daemon-absent.json", &sock)
	if info, err := parseDaemonInfo(sock.Response.Text); err != nil || len(childrenFromDaemon(info, time.Now())) != 0 || info.State.State != "absent" {
		t.Fatal(err, info)
	}
	var tl struct {
		Tools []mcpclient.Tool `json:"tools"`
	}
	readFixture(t, "tools-list.json", &tl)
	if err := checkToolList(tl.Tools); err != nil {
		t.Fatal(err)
	}
	for i := range tl.Tools {
		if tl.Tools[i].Name == "iphone_tap" {
			delete(tl.Tools[i].InputSchema.Properties, "count")
		}
	}
	if err := checkToolList(tl.Tools); err == nil || !strings.Contains(err.Error(), "iphone_tap has no count") {
		t.Fatalf("missing argument not caught: %v", err)
	}
	// iphone_list_devices is text only: the host must not depend on it for state.
	var ld struct {
		Result mcpclient.ToolResult `json:"result"`
	}
	readFixture(t, "mcp-list-devices.json", &ld)
	if len(ld.Result.StructuredContent) != 0 || !strings.Contains(ld.Result.Text(), "00008110-000000000000001E") {
		t.Fatalf("%+v", ld.Result)
	}
}

func TestChildStateMapping(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		state, ios   string
		native       bool
		expires      string
		want, detail string
		days         int // -1: none
	}{
		{"ready", "18.5", false, "", "ready", "", -1},
		{"needs_selection", "18.5", false, "", "ready", "", -1},
		{"needs_unlock", "18.5", false, "", "passcode_needed", "", -1},
		{"needs_signing", "18.5", false, "", "unavailable", "signing_needed", -1},
		{"needs_signing", "26.1", false, "", "unavailable", "signing_needed", -1},
		{"needs_signing", "27.0", false, "", "ready", "", -1},
		{"needs_signing", "18.5", true, "", "ready", "", -1},
		{"needs_trust", "18.5", false, "", "unavailable", "", -1},
		{"developer_mode_off", "18.5", false, "", "unavailable", "", -1},
		{"wda_starting", "18.5", false, "", "unavailable", "", -1},
		{"claimed_elsewhere", "18.5", false, "", "unavailable", "", -1},
		{"ready", "18.5", false, fmt.Sprint(now.Add(36 * time.Hour).Unix()), "resign_due", "", 1},
		{"ready", "18.5", false, fmt.Sprint(now.Add(36 * time.Hour).UnixMilli()), "resign_due", "", 1},
		{"ready", "18.5", false, `"` + now.Add(6*24*time.Hour+time.Hour).Format(time.RFC3339) + `"`, "ready", "", 6},
		{"ready", "18.5", false, fmt.Sprint(now.Add(-time.Hour).Unix()), "resign_due", "", 0},
		{"needs_unlock", "18.5", false, fmt.Sprint(now.Add(36 * time.Hour).Unix()), "passcode_needed", "", 1},
	} {
		dev := `{"udid":"00008110-000000000000001E","name":"P","product_type":"iPhone14,5","product_version":"` + tc.ios + `"}`
		exp := "null"
		if tc.expires != "" {
			exp = tc.expires
		}
		info, err := parseDaemonInfo(fmt.Sprintf(`{"state":{"state":%q},"device":%s,"devices":[%s],"native":%v,"persisted":{"profile_expires":%s}}`,
			tc.state, dev, dev, tc.native, exp))
		if err != nil {
			t.Fatal(err)
		}
		c := childrenFromDaemon(info, now)[0].info
		days := -1
		if c.ResignDueInDays != nil {
			days = *c.ResignDueInDays
		}
		if c.State != tc.want || c.StateDetail != tc.detail || days != tc.days {
			t.Errorf("%s ios %s native %v expires %s: got %s/%s/%d, want %s/%s/%d", tc.state, tc.ios, tc.native, tc.expires,
				c.State, c.StateDetail, days, tc.want, tc.detail, tc.days)
		}
	}
	// A second, not controlled iPad is listed and selected on demand.
	info, _ := parseDaemonInfo(`{"state":{"state":"needs_signing"},"device":{"udid":"A","name":"P","product_type":"iPhone14,5","product_version":"18.5"},
		"devices":[{"udid":"A","name":"P","product_type":"iPhone14,5","product_version":"18.5"},{"udid":"B","name":"Pad","product_type":"iPad13,4","product_version":"18.1"}]}`)
	kids := childrenFromDaemon(info, now)
	if len(kids) != 2 || kids[1].info.FormFactor != "tablet" || kids[1].info.State != "ready" || kids[0].info.StateDetail != "signing_needed" {
		t.Fatalf("%+v %+v", kids[0].info, kids[1].info)
	}
}

func TestSidecarEnvDropsInstanceAndRemoteSettings(t *testing.T) {
	for _, k := range sidecarEnvDrop {
		t.Setenv(k, "x")
	}
	t.Setenv("JAGENTDESK_KEEP_ME", "1")
	env := strings.Join(sidecarEnv(), "\n")
	for _, k := range sidecarEnvDrop {
		if strings.Contains(env, k+"=") {
			t.Fatalf("%s reaches the sidecar", k)
		}
	}
	if !strings.Contains(env, "JAGENTDESK_KEEP_ME=1") {
		t.Fatal("other env dropped")
	}
}

// Contract test (A45.6 without a real iPhone): the host runs the sidecar the
// way iphone-control 0.3.3 accepts, lists the iPhone as a child from the
// daemon's state, and drives it with tool and argument names the recorded
// tools/list has; tapping the Clock element from the UI tree opens Clock.
func TestIOSHostAgainstFakeSidecar(t *testing.T) {
	bin := buildFake(t)
	home := filepath.Dir(bin)
	t.Setenv("HOME", t.TempDir())
	logPath := filepath.Join(home, "calls.jsonl")
	stateFile := filepath.Join(home, "state")
	t.Setenv("FAKE_IPHONE_LOG", logPath)
	t.Setenv("FAKE_IPHONE_STATE_FILE", stateFile)
	h := New(Config{Home: home, Binary: bin, Poll: 100 * time.Millisecond})
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	go h.Run(ctx)
	waitFor(t, "a child", func() bool { return len(h.Children()) == 1 })
	kids := h.Children()
	if kids[0].Platform != "ios" || kids[0].State != "ready" || kids[0].OSVersion != "18.5" || kids[0].Model != "iPhone14,5" {
		t.Fatalf("%+v", kids)
	}
	if !strings.HasPrefix(h.Status(), "Running — Test iPhone: ready") {
		t.Fatal(h.Status())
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
	if p["sourceWidth"] != 390 || p["sourceHeight"] != 844 || p["height"] != 640 || len(s.data[0]) == 0 {
		t.Fatalf("screenshot %+v", p)
	}
	if kids := h.Children(); kids[0].Screen == nil || kids[0].Screen.Width != 390 {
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
	if clock == nil || clock.Bounds.Width != 64 || clock.Role != "Icon" {
		t.Fatalf("no Clock in %+v", nodes)
	}
	// device_tap_element on the daemon = ui_tree + tap at the element's centre.
	if _, werr := req("device.input.request", map[string]any{"action": map[string]any{"kind": "tap", "count": 20, "x": clock.Bounds.X + clock.Bounds.Width/2, "y": clock.Bounds.Y + clock.Bounds.Height/2}}); werr != nil {
		t.Fatal(werr)
	}
	found, werr := req("device.wait_for.request", map[string]any{"text": "World Clock", "timeoutMs": 2000})
	if werr != nil || found["found"] != true {
		t.Fatalf("Clock did not open: %+v %v", found, werr)
	}
	if found, werr := req("device.wait_for.request", map[string]any{"text": "Nope", "timeoutMs": 1000}); werr != nil || found["found"] != false {
		t.Fatalf("timeout: %+v %v", found, werr)
	}
	for _, step := range []struct {
		typ    string
		params map[string]any
	}{
		{"device.button.request", map[string]any{"button": "home"}},
		{"device.button.request", map[string]any{"button": "power"}},
		{"device.open.request", map[string]any{"app": "Clock"}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "swipe", "from": map[string]any{"x": 200, "y": 700}, "to": map[string]any{"x": 200, "y": 200}, "durationMs": 300}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "scroll", "x": 200, "y": 400, "dy": 1}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "long_press", "x": 50, "y": 60, "durationMs": 800}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "type", "text": "Xin chào"}}},
		{"device.input.request", map[string]any{"action": map[string]any{"kind": "key", "keys": []string{"enter"}}}},
		{"device.open.request", map[string]any{"url": "https://example.org/"}},
	} {
		if _, werr := req(step.typ, step.params); werr != nil {
			t.Fatalf("%s %v: %v", step.typ, step.params, werr)
		}
	}
	if _, werr := req("device.shell.start.request", map[string]any{"shellId": "x", "command": "ls"}); werr == nil || werr.Code != wire.ErrNotSupported {
		t.Fatalf("shell on iPhone: %v", werr)
	}
	// Every tool the host uses was called (the fake rejected unknown arguments).
	seen := map[string]bool{}
	for _, c := range readLog(t, logPath) {
		if c["kind"] == "tool" {
			seen[c["tool"].(string)] = true
			if c["tool"] == "iphone_tap" && c["args"].(map[string]any)["count"] != float64(10) {
				t.Fatalf("tap count not clamped: %v", c["args"])
			}
		}
	}
	for tool := range usedTools {
		if !seen[tool] {
			t.Fatalf("%s never called", tool)
		}
	}
	// WDA unsigned on iOS 18 → signing needed (unavailable + stateDetail).
	if err := os.WriteFile(stateFile, []byte("needs_signing"), 0o600); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "signing_needed", func() bool { k := h.Children(); return len(k) == 1 && k[0].StateDetail == "signing_needed" })
	if k := h.Children()[0]; k.State != "unavailable" {
		t.Fatalf("%+v", k)
	}
	if err := os.WriteFile(stateFile, []byte("needs_unlock"), 0o600); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "passcode_needed", func() bool {
		k := h.Children()
		return len(k) == 1 && k[0].State == "passcode_needed" && k[0].StateDetail == ""
	})
	if err := os.WriteFile(stateFile, []byte("absent"), 0o600); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "no children", func() bool { return len(h.Children()) == 0 })
}

// Host mode turns on and off at run time; off stops the daemon (SIGTERM) and
// on again starts a fresh one on the same socket.
func TestManagerTurnsHostOnAndOff(t *testing.T) {
	bin := buildFake(t)
	home := filepath.Dir(bin)
	t.Setenv("HOME", t.TempDir())
	logPath := filepath.Join(home, "calls.jsonl")
	t.Setenv("FAKE_IPHONE_LOG", logPath)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	m := NewManager(ctx, Config{Home: home, Binary: bin, Poll: 100 * time.Millisecond})
	var mu sync.Mutex
	changes := 0
	m.OnChange(func() { mu.Lock(); changes++; mu.Unlock() })
	if m.Enabled() || m.Running() || m.Children() != nil || m.Status() != "Off" || m.Target("ios-x") != nil {
		t.Fatal("on before SetEnabled")
	}
	for round := 1; round <= 2; round++ {
		m.SetEnabled(true)
		waitFor(t, "child", func() bool { return len(m.Children()) == 1 })
		if !m.Enabled() || !m.Running() || m.Target(m.Children()[0].ChildID) == nil {
			t.Fatal("not running")
		}
		m.SetEnabled(false)
		waitFor(t, "off", func() bool { return !m.Running() && m.Children() == nil })
		exits := 0
		for _, c := range readLog(t, logPath) {
			if c["cmd"] == "daemon-exit" {
				exits++
			}
		}
		if exits != round {
			t.Fatalf("round %d: daemon exited %d times (no SIGTERM?)", round, exits)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if changes < 4 {
		t.Fatalf("only %d change callbacks", changes)
	}
}

// "Sign in with Apple ID…" runs iphone-control login then sign with the
// agent's data dir and socket; nothing about the Apple ID passes through the agent.
func TestSignInScript(t *testing.T) {
	bin := buildFake(t)
	home := filepath.Join(filepath.Dir(bin), "it's home") // a quote and a space in the path
	logPath := filepath.Join(filepath.Dir(bin), "calls.jsonl")
	t.Setenv("FAKE_IPHONE_LOG", logPath)
	t.Setenv("IPHONE_CONTROL_INSTANCE", "jagentdesk")
	h := New(Config{Home: home, Binary: bin})
	p, err := h.WriteSignInScript()
	if err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(p); err != nil || fi.Mode().Perm() != 0o700 || filepath.Base(p) != SignInScriptName {
		t.Fatal(err, fi.Mode())
	}
	body, _ := os.ReadFile(p)
	if strings.Contains(string(body), "--instance") {
		t.Fatal("script passes --instance")
	}
	cmd := exec.Command("/bin/sh", p)
	cmd.Stdin = strings.NewReader("\n")
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "Done.") {
		t.Fatalf("%v\n%s", err, out)
	}
	var cmds []string
	for _, c := range readLog(t, logPath) {
		cmds = append(cmds, c["cmd"].(string))
		if c["dataDir"] != filepath.Join(home, "ios", "data") || c["socket"] != filepath.Join(home, "ios", "run", "ctl.sock") {
			t.Fatalf("wrong dirs: %v", c)
		}
	}
	if strings.Join(cmds, ",") != "login,sign" {
		t.Fatal(cmds)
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
