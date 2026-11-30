package agent

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/video"
	"jagentdesk/device-agent/internal/wire"
)

// frameSink records every message; binary headers are decoded to maps.
type frameSink struct {
	mu      sync.Mutex
	json    []map[string]any
	headers []map[string]any
	payload [][]byte
}

func (s *frameSink) SendJSON(v any) error {
	b, _ := json.Marshal(v)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	s.mu.Lock()
	s.json = append(s.json, m)
	s.mu.Unlock()
	return nil
}

func (s *frameSink) SendBinary(h any, p []byte) error {
	b, _ := json.Marshal(h)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	s.mu.Lock()
	s.headers = append(s.headers, m)
	s.payload = append(s.payload, append([]byte(nil), p...))
	s.mu.Unlock()
	return nil
}

func (s *frameSink) ofType(typ string) ([]map[string]any, [][]byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var hs []map[string]any
	var ps [][]byte
	for i, h := range s.headers {
		if h["type"] == typ {
			hs = append(hs, h)
			ps = append(ps, s.payload[i])
		}
	}
	return hs, ps
}

func (s *frameSink) jsonOfType(typ string) []map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []map[string]any
	for _, m := range s.json {
		if m["type"] == typ {
			out = append(out, m)
		}
	}
	return out
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func startRequest(t *testing.T, l *Local, sink Sink, extra map[string]any) map[string]any {
	t.Helper()
	req := map[string]any{"type": "device.live.start.request", "requestId": "r", "sessionId": "s", "streamId": "lv",
		"maxFps": 30, "maxEdge": 1280, "quality": 60}
	for k, v := range extra {
		req[k] = v
	}
	raw, _ := json.Marshal(req)
	res, werr := l.Handle(withSession(context.Background(), "s"), "device.live.start.request", raw, sink)
	if werr != nil {
		t.Fatal(werr)
	}
	return res
}

func TestLiveStartStreamsH264WhenAnEncoderWorks(t *testing.T) {
	fb := &video.FakeBackend{}
	prev := video.ReplaceBackends(fb)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	// 322×182: an odd-free but not 16-aligned size, and small enough that the fake's per-pixel
	// capture stays fast under -race. The fake screen never changes, so after the first second
	// the stream sends one frame a second (the idle rule): wait for packets, not for a rate.
	fake := platform.NewFake(322, 182)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	f := l.Features(context.Background())
	if len(f.VideoEncoders) == 0 || f.VideoEncoders[0].API != "fake" || !f.Cursor || !f.ClipboardText || !f.PointerButtons || !f.PixelScroll {
		t.Fatalf("features %+v", f)
	}
	sink := &frameSink{}
	res := startRequest(t, l, sink, map[string]any{"codec": "h264", "minKbps": 500, "maxKbps": 4000})
	defer l.StopAllLive()
	if res["codec"] != "h264" || res["encoder"] != "fake" || res["width"] != 322 || res["height"] != 182 {
		t.Fatalf("start response %v", res)
	}
	if fb.OpenCount() != 1 {
		t.Fatalf("opened %d encoders", fb.OpenCount())
	}
	if got := fb.Opened[0]; got.Width != 322 || got.Height != 182 || got.Kbps != video.DefaultStartKbps || got.FPS != 30 {
		t.Fatalf("encoder config %+v", got)
	}
	// Ack what arrives so the window keeps moving.
	acked := 0
	ackAll := func() int {
		hs, _ := sink.ofType("device.live.video")
		for ; acked < len(hs); acked++ {
			l.LiveAck("lv", int64(hs[acked]["seq"].(float64)))
		}
		return len(hs)
	}
	waitFor(t, "three packets", func() bool { return ackAll() >= 3 })
	hs, ps := sink.ofType("device.live.video")
	first := hs[0]
	if first["keyframe"] != true || first["codecString"] != "avc1.42C028" || first["avcC"] == nil || first["seq"].(float64) != 0 {
		t.Fatalf("first packet %v", first)
	}
	if nals := video.SplitAnnexB(ps[0]); video.NALType(nals[0]) != video.NALSPS || video.NALType(nals[2]) != video.NALIDR {
		t.Fatalf("first payload %x", ps[0])
	}
	if first["sourceWidth"].(float64) != 322 || first["width"].(float64) != 322 || first["stats"].(map[string]any)["codec"] != "h264" {
		t.Fatalf("sizes/stats %v", first)
	}
	for i, h := range hs[1:] {
		if h["seq"].(float64) != float64(i+1) {
			t.Fatalf("seq %v at %d", h["seq"], i+1)
		}
	}
	if jpeg, _ := sink.ofType("device.live.frame"); len(jpeg) != 0 {
		t.Fatal("JPEG frames on an H.264 stream")
	}
	// device.live.keyframe: the next packet is an IDR again.
	before := ackAll()
	l.LiveKeyframe("lv")
	waitFor(t, "a keyframe after the request", func() bool {
		ackAll()
		hs, _ := sink.ofType("device.live.video")
		for _, h := range hs[before:] {
			if h["keyframe"] == true {
				return true
			}
		}
		return false
	})
	// Feedback with drops lowers the bitrate the encoder gets.
	l.LiveFeedback("lv", []byte(`{"type":"device.live.feedback","streamId":"lv","dropped":5}`))
	waitFor(t, "a lower bitrate", func() bool {
		ackAll()
		for _, r := range fb.RateLog() {
			if r < video.DefaultStartKbps {
				return true
			}
		}
		return false
	})
}

func TestLiveStartFallsBackToJPEGWithoutAnEncoder(t *testing.T) {
	broken := &brokenBackend{}
	prev := video.ReplaceBackends(broken)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	fake := platform.NewFake(640, 480)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	sink := &frameSink{}
	res := startRequest(t, l, sink, map[string]any{"codec": "h264", "maxFps": 60})
	defer l.StopAllLive()
	if res["codec"] != "jpeg" {
		t.Fatalf("response %v", res)
	}
	waitFor(t, "a JPEG frame", func() bool { hs, _ := sink.ofType("device.live.frame"); return len(hs) > 0 })
	if hs, _ := sink.ofType("device.live.video"); len(hs) != 0 {
		t.Fatal("video packets without an encoder")
	}
}

type brokenBackend struct{}

func (brokenBackend) Name() string { return "broken" }
func (brokenBackend) Probe() (video.Capability, error) {
	return video.Capability{Codec: "h264", API: "broken"}, nil
}
func (brokenBackend) Open(video.Config) (video.Encoder, error) {
	return nil, context.DeadlineExceeded
}

func TestCursorGoesOutWithItsImageOncePerShape(t *testing.T) {
	fb := &video.FakeBackend{}
	prev := video.ReplaceBackends(fb)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	fake := platform.NewFake(800, 600)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	sink := &frameSink{}
	startRequest(t, l, sink, map[string]any{"codec": "h264", "cursor": true})
	defer l.StopAllLive()
	waitFor(t, "the first cursor frame", func() bool { hs, _ := sink.ofType("device.live.cursor"); return len(hs) > 0 })
	_ = fake.MoveTo(context.Background(), 10, 20)
	waitFor(t, "the moved cursor", func() bool {
		hs, _ := sink.ofType("device.live.cursor")
		return hs[len(hs)-1]["x"].(float64) == 10
	})
	hs, ps := sink.ofType("device.live.cursor")
	if hs[0]["shapeId"] != "arrow" || len(ps[0]) == 0 || hs[0]["hotX"].(float64) != 1 || hs[0]["width"].(float64) != 2 {
		t.Fatalf("first cursor %v (%d bytes)", hs[0], len(ps[0]))
	}
	last := len(hs) - 1
	if len(ps[last]) != 0 || hs[last]["y"].(float64) != 20 || hs[last]["visible"] != true {
		t.Fatalf("moved cursor %v (%d bytes)", hs[last], len(ps[last]))
	}
	// A keyframe request makes the image go out again.
	n := len(hs)
	l.LiveKeyframe("lv")
	_ = fake.MoveTo(context.Background(), 11, 20)
	waitFor(t, "the image again", func() bool {
		_, ps := sink.ofType("device.live.cursor")
		for _, p := range ps[n:] {
			if len(p) > 0 {
				return true
			}
		}
		return false
	})
}

func TestClipboardFollowsTheOwnersPermission(t *testing.T) {
	dir := t.TempDir()
	store, _ := state.Open(dir)
	st := state.DefaultSettings()
	st.AccessMode = state.Unattended
	_ = store.SaveSettings(st)
	fake := platform.NewFake(800, 600)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	a, _ := New(store, audit.Open(dir), yes{}, nil, l, nil, nil)
	sink := &frameSink{}
	a.Attach(sink)
	a.HandleSessionRequest(wire.SessionRequest{SessionID: "s", Requester: wire.Requester{Host: "h"}, Scopes: []string{"screen", "input"}, TimeoutMs: 1000})
	set := func(id, text string) {
		raw, _ := json.Marshal(map[string]any{"type": "device.clipboard.set.request", "requestId": id, "sessionId": "s", "text": text})
		a.HandleRequest(wire.Envelope{Type: "device.clipboard.set.request", RequestID: id, SessionID: "s"}, raw)
	}
	response := func(id string) map[string]any {
		var found map[string]any
		waitFor(t, "response "+id, func() bool {
			for _, m := range sink.jsonOfType("device.clipboard.set.response") {
				if p := m["payload"].(map[string]any); p["requestId"] == id {
					found = p
					return true
				}
			}
			return false
		})
		return found
	}
	set("1", "secret")
	if p := response("1"); p["error"] == nil || p["error"].(map[string]any)["code"] != wire.ErrNotPermitted {
		t.Fatalf("clipboard without permission: %v", p)
	}
	if fake.Clip != "" {
		t.Fatal("clipboard written without permission")
	}
	st.AllowClipboard = true
	if err := a.UpdateSettings(st); err != nil {
		t.Fatal(err)
	}
	if !a.Policy().AllowClipboard {
		t.Fatal("policy does not show the clipboard permission")
	}
	set("2", "xin chào")
	if p := response("2"); p["error"] != nil {
		t.Fatalf("set: %v", p)
	}
	if fake.Clip != "xin chào" {
		t.Fatalf("clipboard %q", fake.Clip)
	}
	// While a stream with clipboard: true runs, the owner's copies go to the host; the value the
	// host just set does not come back.
	startRequest(t, l, sink, map[string]any{"clipboard": true})
	defer l.StopAllLive()
	time.Sleep(3 * clipboardPoll)
	fake.SetClipboard("copied on the device")
	waitFor(t, "clipboard.changed", func() bool { return len(sink.jsonOfType("device.clipboard.changed")) > 0 })
	ch := sink.jsonOfType("device.clipboard.changed")
	if ch[0]["text"] != "copied on the device" || ch[0]["streamId"] != "lv" || len(ch) != 1 {
		t.Fatalf("changed %v", ch)
	}
	set("3", "from the host")
	response("3")
	time.Sleep(3 * clipboardPoll)
	for _, m := range sink.jsonOfType("device.clipboard.changed") {
		if strings.Contains(m["text"].(string), "from the host") {
			t.Fatal("the host's own value was echoed back")
		}
	}
}

func TestPointerButtonsAndPixelScroll(t *testing.T) {
	fake := platform.NewFake(800, 600)
	ctl := control.New(fake.Backend())
	ctl.Sleep = func(context.Context, time.Duration) error { return nil }
	l := NewLocal(ctl, nil, nil)
	ctx := context.Background()
	in := func(a wire.InputAction) {
		if werr := l.input(ctx, a); werr != nil {
			t.Fatal(werr)
		}
	}
	in(wire.InputAction{Kind: "button_down", X: 10, Y: 10, Button: "left"})
	in(wire.InputAction{Kind: "move", X: 50, Y: 40})
	in(wire.InputAction{Kind: "button_up", X: 60, Y: 40, Button: "left"})
	in(wire.InputAction{Kind: "button_down", X: 5, Y: 5, Button: "right"})
	l.ReleaseButtons(ctx)
	// 30 + 30 + 45 px = 1.05 notches: one notch, the rest kept for later.
	for _, dy := range []float64{30, 30, 45} {
		in(wire.InputAction{Kind: "scroll", X: 100, Y: 100, DY: dy, Unit: "pixel"})
	}
	in(wire.InputAction{Kind: "scroll", X: 100, Y: 100, DY: 0.5})
	in(wire.InputAction{Kind: "scroll", X: 100, Y: 100, DY: 0.5})
	got := strings.Join(fake.Log(), "|")
	for _, want := range []string{"move 10,10|left down|move 50,40|move 60,40|left up", "right down|right up"} {
		if !strings.Contains(got, want) {
			t.Fatalf("events %s, want %s", got, want)
		}
	}
	if strings.Count(got, "scroll 0,1") != 2 {
		t.Fatalf("scroll events %s", got)
	}
	if werr := l.input(ctx, wire.InputAction{Kind: "button_down", X: 1, Y: 1, Button: "side"}); werr == nil {
		t.Fatal("unknown button accepted")
	}
}

// A display resize reopens the encoder. The old one must be closed by the encode goroutine after
// its last Encode, never while Encode runs: with OpenH264 that freed memory its worker threads
// still used and killed the agent without a Go trace (found by the videoview run, 2026-12-01).
func TestResizeNeverClosesAnEncoderThatIsEncoding(t *testing.T) {
	fb := &video.FakeBackend{EncodeDelay: 80 * time.Millisecond} // busier than a frame interval
	prev := video.ReplaceBackends(fb)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	fake := platform.NewFake(160, 120)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	sink := &frameSink{}
	startRequest(t, l, sink, map[string]any{"codec": "h264"})
	stop := make(chan struct{})
	go func() {
		acked := 0
		for {
			select {
			case <-stop:
				return
			case <-time.After(5 * time.Millisecond):
			}
			hs, _ := sink.ofType("device.live.video")
			for ; acked < len(hs); acked++ {
				l.LiveAck("lv", int64(hs[acked]["seq"].(float64)))
			}
		}
	}()
	for i := 0; i < 5; i++ {
		if i%2 == 0 {
			fake.Resize(200, 150)
		} else {
			fake.Resize(160, 120)
		}
		time.Sleep(1200 * time.Millisecond)
	}
	l.StopAllLive()
	close(stop)
	if fb.OpenCount() < 3 {
		t.Fatalf("only %d encoders opened: the resizes were not noticed", fb.OpenCount())
	}
	if m := fb.Misuse(); m != 0 {
		t.Fatalf("%d encoder closes during Encode or uses after Close", m)
	}
}
