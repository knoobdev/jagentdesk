package conn

import (
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/files"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/shell"
	"jagentdesk/device-agent/internal/simdaemon"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/wire"
)

type scriptedPrompter struct {
	mu      sync.Mutex
	answer  bool
	asked   int
	blockCh chan struct{}
}

func (p *scriptedPrompter) Ask(ctx context.Context, req agent.ConsentRequest) (bool, []string, error) {
	p.mu.Lock()
	p.asked++
	ans, block := p.answer, p.blockCh
	p.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return false, nil, ctx.Err()
		}
	}
	return ans, req.Scopes, nil
}

type src struct {
	local *agent.Local
	fm    *files.Manager
}

func (s src) Info() wire.Info {
	return wire.Info{Name: "test", Platform: "linux", FormFactor: "desktop", OSVersion: "test", AgentVersion: "0.0.0-test"}
}
func (s src) Screen(ctx context.Context) *wire.Screen { sc, _ := s.local.Screen(ctx); return sc }
func (s src) Capabilities() []string                  { return s.local.Capabilities() }
func (s src) FileRoots() []wire.FileRoot              { return s.fm.Roots() }
func (s src) Children() []wire.Child                  { return nil }
func (s src) Status() *wire.Status                    { return nil }

type pairYes struct{ got string }

func (p *pairYes) Compare(_ context.Context, code, _ string) (bool, error) {
	p.got = code
	return true, nil
}

type rig struct {
	d      *simdaemon.Daemon
	client *Client
	ag     *agent.Agent
	fake   *platform.Fake
	prompt *scriptedPrompter
	root   string
	cancel context.CancelFunc
}

func newRig(t *testing.T, mode state.AccessMode) *rig {
	t.Helper()
	d, err := simdaemon.New()
	if err != nil {
		t.Fatal(err)
	}
	addr, err := d.Listen("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	dir := t.TempDir()
	store, _ := state.Open(dir)
	root := t.TempDir()
	st := state.DefaultSettings()
	st.AccessMode = mode
	st.AllowShell, st.AllowFileTransfer = true, true
	st.FileRoots = []string{root}
	_ = store.SaveSettings(st)
	fake := platform.NewFake(1920, 1080)
	ctl := control.New(fake.Backend())
	ctl.Sleep = func(context.Context, time.Duration) error { return nil }
	fm, _ := files.NewManager(files.RootsFromPaths(st.FileRoots), filepath.Join(dir, "transfers"))
	sm := shell.NewManager()
	local := agent.NewLocal(ctl, fm, sm)
	pr := &scriptedPrompter{answer: true}
	ag, err := agent.New(store, audit.Open(dir), pr, nil, local, fm, sm)
	if err != nil {
		t.Fatal(err)
	}
	c := &Client{Store: store, Agent: ag, Source: src{local, fm}}
	ag.OnPolicyChange(c.SendUpdate)
	offer, err := wire.ParsePairingLink(d.Offer(addr))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	ui := &pairYes{}
	if _, err := c.Pair(ctx, offer, ui); err != nil {
		t.Fatal("pair:", err)
	}
	if ui.got == "" || ui.got != d.LastSAS {
		t.Fatalf("device code %q, host code %q", ui.got, d.LastSAS)
	}
	go func() { _ = c.Run(ctx) }()
	return &rig{d: d, client: c, ag: ag, fake: fake, prompt: pr, root: root, cancel: cancel}
}

func (r *rig) conn(t *testing.T) *simdaemon.DeviceConn {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dc, err := r.d.WaitConn(ctx)
	if err != nil {
		t.Fatal("no admitted connection:", err)
	}
	return dc
}

func TestPairAdmitAndCommands(t *testing.T) {
	r := newRig(t, state.Unattended)
	dc := r.conn(t)
	if dc.Hello.Screen == nil || dc.Hello.Screen.Width != 1920 || dc.Hello.Policy.Mode != "unattended" {
		t.Fatalf("hello %+v", dc.Hello)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	sid, resp, err := dc.OpenSession(ctx, []string{"screen", "input", "files", "shell"}, time.Minute)
	if err != nil || !resp.Granted || len(resp.Scopes) != 4 {
		t.Fatalf("session %+v %v", resp, err)
	}
	shot, err := dc.Request(ctx, sid, "device.screenshot.request", map[string]any{"maxEdge": 1280, "quality": 70})
	if err != nil || shot.Error != nil || shot.Payload["width"].(float64) != 1280 || shot.Payload["height"].(float64) != 720 || len(shot.Binary) < 100 {
		t.Fatalf("screenshot %+v %v", shot.Payload, err)
	}
	click, _ := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": 100, "y": 200, "button": "left", "count": 2}})
	typ, _ := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "type", "text": "Xin chào"}})
	key, _ := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "key", "keys": []string{"ctrl+s"}}})
	if click.Error != nil || typ.Error != nil || key.Error != nil {
		t.Fatalf("%v %v %v", click.Error, typ.Error, key.Error)
	}
	log := strings.Join(r.fake.Log(), "|")
	if !strings.Contains(log, "move 100,200|left down|left up|left down|left up") || !strings.Contains(log, "type Xin chào") || !strings.Contains(log, "key ctrl down|key s down") {
		t.Fatal(log)
	}
	bad, _ := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": 5000, "y": 1, "button": "left", "count": 1}})
	if bad.Error == nil || bad.Error.Code != wire.ErrBadRequest {
		t.Fatalf("out of screen: %+v", bad)
	}

	// Pull a file written on the device.
	content := []byte("hello from the device\n")
	_ = os.WriteFile(filepath.Join(r.root, "note.txt"), content, 0o600)
	got, _, err := dc.Pull(ctx, sid, "tp1", filepath.Join(r.root, "note.txt"), nil)
	if err != nil || !bytes.Equal(got, content) {
		t.Fatalf("pull %q %v", got, err)
	}
	// Outside the root: the top of the drive the root is on ("/" is not an
	// absolute path on Windows).
	top := filepath.VolumeName(r.root) + string(filepath.Separator)
	out, _ := dc.Request(ctx, sid, "device.file.list.request", map[string]any{"path": top})
	if out.Error == nil || out.Error.Code != wire.ErrNotPermitted {
		t.Fatalf("list %s : %+v", top, out)
	}
	// Shell job.
	sh, _ := dc.Request(ctx, sid, "device.shell.start.request", map[string]any{"shellId": "sh1", "command": "echo shell-ok"})
	if sh.Error != nil {
		t.Fatal(sh.Error)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		rd, _ := dc.Request(ctx, sid, "device.shell.read.request", map[string]any{"shellId": "sh1", "offset": 0, "limit": 1000})
		if strings.Contains(string(rd.Binary), "shell-ok") && rd.Payload["running"] == false {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("shell read %+v %q", rd.Payload, rd.Binary)
		}
		time.Sleep(50 * time.Millisecond)
	}
	// Unknown session.
	ns, _ := dc.Request(ctx, "ses_nope", "device.screenshot.request", map[string]any{"maxEdge": 640, "quality": 50})
	if ns.Error == nil || ns.Error.Code != wire.ErrNoSession {
		t.Fatalf("%+v", ns)
	}
	// Audit has entries without typed text.
	entries, _ := r.ag.Audit.Tail(100)
	raw := fmt.Sprint(entries)
	if !strings.Contains(raw, "input") || strings.Contains(raw, "Xin chào") || strings.Contains(raw, "hello from the device") {
		t.Fatalf("audit: %s", raw)
	}
}

func TestAskDeclineAndStop(t *testing.T) {
	r := newRig(t, state.AskEachTime)
	dc := r.conn(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	r.prompt.mu.Lock()
	r.prompt.answer = false
	r.prompt.mu.Unlock()
	sid, resp, err := dc.OpenSession(ctx, []string{"screen", "input"}, time.Minute)
	if err != nil || resp.Granted || resp.Reason != "declined" {
		t.Fatalf("%+v %v", resp, err)
	}
	// Declined: no screenshot is produced.
	shot, _ := dc.Request(ctx, sid, "device.screenshot.request", map[string]any{"maxEdge": 640, "quality": 50})
	if shot.Error == nil || shot.Error.Code != wire.ErrNoSession || shot.Binary != nil {
		t.Fatalf("screenshot after decline: %+v", shot)
	}
	r.prompt.mu.Lock()
	r.prompt.answer = true
	r.prompt.mu.Unlock()
	sid, resp, err = dc.OpenSession(ctx, []string{"screen", "input"}, time.Minute)
	if err != nil || !resp.Granted {
		t.Fatalf("%+v %v", resp, err)
	}
	if ok, _ := dc.Request(ctx, sid, "device.screenshot.request", map[string]any{"maxEdge": 640, "quality": 50}); ok.Error != nil {
		t.Fatal(ok.Error)
	}
	r.ag.Stop("owner_stop")
	stopAt := time.Now()
	next, _ := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": 1, "y": 1, "button": "left", "count": 1}})
	if next.Error == nil || next.Error.Code != wire.ErrNoSession || time.Since(stopAt) > time.Second {
		t.Fatalf("after stop: %+v in %v", next, time.Since(stopAt))
	}
	var sawStopped bool
	for len(dc.Events) > 0 {
		ev := <-dc.Events
		if ev["type"] == "device.session.stopped" && ev["reason"] == "owner_stop" {
			sawStopped = true
		}
	}
	if !sawStopped {
		t.Fatal("no device.session.stopped push")
	}
	// Consent timeout.
	r.prompt.mu.Lock()
	r.prompt.blockCh = make(chan struct{})
	r.prompt.mu.Unlock()
	_, resp, err = dc.OpenSession(ctx, []string{"screen"}, 300*time.Millisecond)
	if err != nil || resp.Granted || resp.Reason != "timeout" {
		t.Fatalf("timeout: %+v %v", resp, err)
	}
	// Pause refuses sessions.
	r.ag.SetPaused(true)
	_, resp, _ = dc.OpenSession(ctx, []string{"screen"}, time.Minute)
	if resp.Granted || resp.Reason != "paused" {
		t.Fatalf("paused: %+v", resp)
	}
}

// A45.3 in miniature: a 24 MiB push with two cuts resumes and matches. The
// session survives the cuts, so "Ask me each time" asks only once.
func TestPushResumesAfterCuts(t *testing.T) {
	r := newRig(t, state.AskEachTime)
	data := make([]byte, 24<<20)
	_, _ = rand.Read(data)
	target := filepath.Join(r.root, "big.bin")
	cuts := 0
	var sent int64
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	sid := ""
	for attempt := 0; attempt < 10; attempt++ {
		dc := r.conn(t)
		if sid == "" {
			id, resp, err := dc.OpenSession(ctx, []string{"files"}, time.Minute)
			if err != nil || !resp.Granted {
				t.Fatalf("%+v %v", resp, err)
			}
			sid = id
		}
		cutAt := int64(-1)
		if cuts < 2 {
			cutAt = int64(len(data)) * int64(cuts+1) / 3
		}
		n, err := dc.Push(ctx, sid, "tx-big", target, data, func(acked int64) {
			if cutAt >= 0 && acked >= cutAt {
				cutAt = -1
				cuts++
				dc.Kill()
			}
		})
		sent += n
		if err == nil {
			break
		}
	}
	if cuts != 2 {
		t.Fatalf("cuts %d", cuts)
	}
	r.prompt.mu.Lock()
	asked := r.prompt.asked
	r.prompt.mu.Unlock()
	if asked != 1 {
		t.Fatalf("owner asked %d times across reconnects", asked)
	}
	got, err := os.ReadFile(target)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatal("pushed file differs", err)
	}
	// Resume means far less than 3× the bytes went over the wire.
	if sent > int64(len(data))*3/2 {
		t.Fatalf("sent %d bytes for %d", sent, len(data))
	}
}

func TestLiveFramesAndPolicyUpdate(t *testing.T) {
	r := newRig(t, state.Unattended)
	dc := r.conn(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	sid, resp, err := dc.OpenSession(ctx, []string{"screen"}, time.Minute)
	if err != nil || !resp.Granted {
		t.Fatal(resp, err)
	}
	if rep, _ := dc.Request(ctx, sid, "device.live.start.request", map[string]any{"streamId": "lv1", "maxFps": 4, "maxEdge": 640, "quality": 50}); rep.Error != nil {
		t.Fatal(rep.Error)
	}
	// An unchanged screen sends a frame every 2 s; without acks the device stops after 2.
	time.Sleep(4800 * time.Millisecond)
	if n := len(dc.Frames); n != 2 {
		t.Fatalf("%d unacked frames, want 2", n)
	}
	f := <-dc.Frames
	if f.Payload["width"].(float64) != 640 || f.Payload["streamId"] != "lv1" {
		t.Fatalf("%+v", f.Payload)
	}
	<-dc.Frames
	// The fake screen never changes: after acks the next frame comes on the 2 s keep-alive.
	_ = dc.Ack(ctx, "lv1", 1)
	select {
	case <-dc.Frames:
	case <-time.After(3 * time.Second):
		t.Fatal("no frame after ack")
	}
	r.ag.Stop("owner_stop")
	time.Sleep(300 * time.Millisecond) // frames sent before Stop may still be in transit
	for len(dc.Frames) > 0 {
		<-dc.Frames
	}
	_ = dc.Ack(ctx, "lv1", 10)
	time.Sleep(2500 * time.Millisecond)
	if len(dc.Frames) != 0 {
		t.Fatal("frames after Stop")
	}
	// Owner turns shell off → device.update with the new policy.
	st := r.ag.Settings()
	st.AllowShell = false
	_ = r.ag.UpdateSettings(st)
	deadline := time.After(3 * time.Second)
	for {
		select {
		case ev := <-dc.Events:
			if ev["type"] == "device.update" {
				pol := ev["policy"].(map[string]any)
				if pol["allowShell"] != false {
					t.Fatalf("%+v", pol)
				}
				return
			}
		case <-deadline:
			t.Fatal("no device.update")
		}
	}
}
