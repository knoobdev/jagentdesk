package video

import (
	"testing"
	"time"
)

func ptr[T any](v T) *T { return &v }

// feed acks `n` packets of `bytes` at `fps` with round trip `rtt`, starting at `now`.
func feed(r *Rate, now time.Time, n int, fps float64, rtt time.Duration, bytes int) time.Time {
	step := time.Duration(float64(time.Second) / fps)
	for i := 0; i < n; i++ {
		now = now.Add(step)
		r.Ack(rtt, bytes, now)
	}
	return now
}

func TestRateStartsInTheMiddleAndClampsToTheRequest(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(0, 0, 0, now)
	if r.Kbps() != DefaultStartKbps || r.FPS() != DefaultFPS || r.MinKbps != DefaultMinKbps || r.MaxKbps != DefaultMaxKbps {
		t.Fatalf("defaults %d %v %d %d", r.Kbps(), r.FPS(), r.MinKbps, r.MaxKbps)
	}
	if r := NewRate(500, 1500, 90, now); r.Kbps() != 1500 || r.FPS() != MaxFPS {
		t.Fatalf("clamp %d %v", r.Kbps(), r.FPS())
	}
}

func TestRateLowersBitrateToWhatTheLinkDeliversBeforeTheFrameRate(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	// Quiet link first: 20 ms round trips.
	now = feed(r, now, 30, 30, 20*time.Millisecond, 8000)
	start := r.Kbps()
	// A 2 Mbit/s bottleneck: packets queue, the round trip climbs to 400 ms, ~250 KB/s delivered.
	now = feed(r, now, 60, 30, 400*time.Millisecond, 8000)
	if r.Kbps() >= start || r.FPS() != 30 {
		t.Fatalf("bitrate %d (from %d), fps %v: bitrate must drop first", r.Kbps(), start, r.FPS())
	}
	if r.Kbps() > 2000 {
		t.Fatalf("bitrate %d still above the 2 Mbit/s the link delivers", r.Kbps())
	}
	// Still congested at the floor: now the frame rate goes.
	for i := 0; i < 20 && r.Kbps() > r.MinKbps; i++ {
		now = feed(r, now, 15, 30, 600*time.Millisecond, 2000)
	}
	if r.Kbps() != r.MinKbps {
		t.Fatalf("bitrate %d never reached the floor", r.Kbps())
	}
	now = feed(r, now, 30, 30, 600*time.Millisecond, 2000)
	if r.FPS() >= 30 || r.FPS() < MinFPS {
		t.Fatalf("fps %v after congestion at the bitrate floor", r.FPS())
	}
}

func TestRateProbesBackFrameRateFirstThenBitrate(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	r.kbps, r.fps = 1000, 15
	r.lastChange = now
	now = feed(r, now, 70, 15, 20*time.Millisecond, 4000) // 4.6 s of quiet link
	if r.FPS() <= 15 {
		t.Fatalf("fps %v did not probe up", r.FPS())
	}
	if r.Kbps() != 1000 {
		t.Fatalf("bitrate %d moved before the frame rate was back", r.Kbps())
	}
	for i := 0; i < 10; i++ {
		now = feed(r, now, 60, 30, 20*time.Millisecond, 4000)
	}
	if r.FPS() != 30 || r.Kbps() <= 1000 || r.Kbps() > 8000 {
		t.Fatalf("after recovery fps %v kbps %d", r.FPS(), r.Kbps())
	}
}

func TestRateFollowsViewerFeedback(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	now = feed(r, now, 30, 30, 20*time.Millisecond, 8000)
	before := r.Kbps()
	now = now.Add(300 * time.Millisecond)
	if !r.Feedback(Feedback{Dropped: ptr(3)}, now) || r.Kbps() >= before {
		t.Fatalf("drops did not lower the bitrate: %d", r.Kbps())
	}
	now = now.Add(time.Second)
	r.Feedback(Feedback{QueuedBytes: ptr(1 << 20)}, now)
	low := r.Kbps()
	if low >= before*7/10 {
		t.Fatalf("a growing viewer queue did not lower the bitrate: %d", low)
	}
	// The viewer's own ceiling caps every later probe.
	r.Feedback(Feedback{MaxKbps: ptr(800)}, now)
	for i := 0; i < 20; i++ {
		now = feed(r, now, 60, 30, 20*time.Millisecond, 2000)
	}
	if r.Kbps() > 800 {
		t.Fatalf("bitrate %d above the viewer ceiling", r.Kbps())
	}
	// A slow decoder lowers the frame rate, not the bitrate.
	k := r.Kbps()
	now = now.Add(time.Second)
	r.Feedback(Feedback{DecodeMs: ptr(40.0)}, now)
	if r.FPS() >= 30 || r.Kbps() != k {
		t.Fatalf("slow decode: fps %v kbps %d", r.FPS(), r.Kbps())
	}
}

func TestRateFrameRateFollowsTheCPU(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 60, now)
	for i := 0; i < 20; i++ {
		now = now.Add(50 * time.Millisecond)
		r.Produced(10*time.Millisecond, 45*time.Millisecond, now)
	}
	if r.FPS() > 22 {
		t.Fatalf("fps %v with a 45 ms encode", r.FPS())
	}
	if r.Kbps() != DefaultStartKbps {
		t.Fatalf("CPU limit changed the bitrate: %d", r.Kbps())
	}
}

func TestRateWindowFollowsTheQuietestRoundTrip(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	if r.Window() != 3 {
		t.Fatalf("initial window %d", r.Window())
	}
	now = feed(r, now, 10, 30, 100*time.Millisecond, 1000)
	if w := r.Window(); w != 4 {
		t.Fatalf("100 ms at 30 fps: window %d", w)
	}
	// Queueing raises the smoothed round trip but not the window.
	feed(r, now, 10, 30, 900*time.Millisecond, 1000)
	if w := r.Window(); w > 4 {
		t.Fatalf("window grew with the queue: %d", w)
	}
}

func TestRateLowersThePictureSizeWhenTheEncoderIsTheLimit(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	if r.Edge(1920) != 1920 {
		t.Fatalf("edge %d", r.Edge(1920))
	}
	// 1080p in software: 90 ms per frame.
	for i := 0; i < 40; i++ {
		now = now.Add(100 * time.Millisecond)
		r.Produced(20*time.Millisecond, 90*time.Millisecond, now)
	}
	if !r.AdviseEdge(now) || r.Edge(1920) != 1600 || r.FPS() != 30 {
		t.Fatalf("edge %d fps %v", r.Edge(1920), r.FPS())
	}
	// Not again before fresh measurements and 3 s.
	if r.AdviseEdge(now.Add(time.Second)) {
		t.Fatal("moved again without new samples")
	}
	for step := 0; step < 3; step++ {
		for i := 0; i < 40; i++ {
			now = now.Add(100 * time.Millisecond)
			r.Produced(20*time.Millisecond, 60*time.Millisecond, now)
		}
		r.AdviseEdge(now)
	}
	if r.Edge(1920) != 960 {
		t.Fatalf("bottom rung edge %d", r.Edge(1920))
	}
	// A slow capture (not the encoder) does not shrink the picture: smaller frames would not help.
	r2 := NewRate(500, 8000, 30, time.Unix(0, 0))
	n2 := time.Unix(0, 0)
	for i := 0; i < 40; i++ {
		n2 = n2.Add(100 * time.Millisecond)
		r2.Produced(90*time.Millisecond, 40*time.Millisecond, n2)
	}
	if r2.AdviseEdge(n2) {
		t.Fatal("capture-bound stream shrank the picture")
	}
	// Cheap encoding at the full rate for 10 s: back up one rung.
	for i := 0; i < 150; i++ {
		now = now.Add(100 * time.Millisecond)
		r.Produced(5*time.Millisecond, 8*time.Millisecond, now)
		r.Ack(10*time.Millisecond, 1000, now)
	}
	if !r.AdviseEdge(now) || r.Edge(1920) != 1280 {
		t.Fatalf("did not step back up: edge %d fps %v", r.Edge(1920), r.FPS())
	}
}
