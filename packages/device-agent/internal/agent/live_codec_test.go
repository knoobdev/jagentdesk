package agent

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/video"
)

// The owner turns OpenH264 off while someone watches: the H.264 stream ends and the same stream id
// carries JPEG frames, with the pointer still sent separately (ADR-0077 §2).
func TestMoveVideoToJPEGRestartsTheSameStreamAsJPEG(t *testing.T) {
	fb := &video.FakeBackend{EncodeDelay: 2 * time.Millisecond}
	prev := video.ReplaceBackends(fb)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	fake := platform.NewFake(322, 182)
	l := NewLocal(control.New(fake.Backend()), nil, nil)
	sink := &frameSink{}
	res := startRequest(t, l, sink, map[string]any{"codec": "h264", "minKbps": 500, "maxKbps": 4000, "cursor": true})
	defer l.StopAllLive()
	if res["codec"] != "h264" {
		t.Fatalf("start response %v", res)
	}
	waitFor(t, "H.264 packets", func() bool { hs, _ := sink.ofType("device.live.video"); return len(hs) >= 2 })
	if n := l.MoveVideoToJPEG(); n != 1 {
		t.Fatalf("moved %d streams", n)
	}
	videoBefore, _ := sink.ofType("device.live.video")
	waitFor(t, "JPEG frames on the same stream", func() bool {
		hs, _ := sink.ofType("device.live.frame")
		return len(hs) >= 1 && hs[0]["streamId"] == "lv"
	})
	l.liveMu.Lock()
	ls := l.live["lv"]
	l.liveMu.Unlock()
	if ls == nil || ls.video != nil {
		t.Fatalf("stream after the move: %+v", ls)
	}
	time.Sleep(200 * time.Millisecond)
	if videoAfter, _ := sink.ofType("device.live.video"); len(videoAfter) != len(videoBefore) {
		t.Fatalf("H.264 packets after the move: %d → %d", len(videoBefore), len(videoAfter))
	}
	if fb.Misuse() != 0 {
		t.Fatalf("encoder misused %d times", fb.Misuse())
	}
	if n := l.MoveVideoToJPEG(); n != 0 {
		t.Fatalf("a JPEG stream was moved: %d", n)
	}
}

// A session that ended while the H.264 stream stopped gets no JPEG stream.
func TestMoveVideoToJPEGSkipsAnEndedSession(t *testing.T) {
	fb := &video.FakeBackend{}
	prev := video.ReplaceBackends(fb)
	t.Cleanup(func() { video.ReplaceBackends(prev...) })
	l := NewLocal(control.New(platform.NewFake(322, 182).Backend()), nil, nil)
	sink := &frameSink{}
	ctx, cancel := context.WithCancel(withSession(context.Background(), "s"))
	raw, _ := json.Marshal(map[string]any{"streamId": "lv", "maxFps": 30, "codec": "h264"})
	if _, werr := l.Handle(ctx, "device.live.start.request", raw, sink); werr != nil {
		t.Fatal(werr)
	}
	defer l.StopAllLive()
	cancel()
	l.MoveVideoToJPEG()
	time.Sleep(videoAckGrace + 100*time.Millisecond)
	if hs, _ := sink.ofType("device.live.frame"); len(hs) != 0 {
		t.Fatalf("%d JPEG frames for an ended session", len(hs))
	}
}
