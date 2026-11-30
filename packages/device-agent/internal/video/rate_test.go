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
	for i := 0; i < 600; i++ {
		now = now.Add(50 * time.Millisecond)
		r.Ack(20*time.Millisecond, 4000, now)
		if r.Kbps() > 1000 && r.FPS() < 30 {
			t.Fatalf("bitrate %d rose while the frame rate was %v", r.Kbps(), r.FPS())
		}
	}
	if r.FPS() != 30 || r.Kbps() <= 1000 || r.Kbps() > 8000 {
		t.Fatalf("after recovery fps %v kbps %d", r.FPS(), r.Kbps())
	}
}

// One congestion episode on a 2 Mbit/s link: the bitrate settles near what the link delivers
// instead of being cut again and again while the queue drains.
func TestRateCutsOnceToTheDeliveredRate(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	now = feed(r, now, 60, 30, 30*time.Millisecond, 10_000) // 2.4 Mbit/s offered, quiet
	// The link now carries 1.9 Mbit/s: packets of 8 KB at 30 fps queue for a second.
	now = feed(r, now, 30, 30, 600*time.Millisecond, 8000)
	if r.Kbps() < 1400 {
		t.Fatalf("cut to %d kbit/s on a 1.9 Mbit/s link", r.Kbps())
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
	r.kbps = 8000 // the link is not the limit here
	if r.Edge(1920) != 1920 {
		t.Fatalf("edge %d", r.Edge(1920))
	}
	// 1080p in software: 90 ms per frame.
	for i := 0; i < 40; i++ {
		now = now.Add(100 * time.Millisecond)
		r.Produced(20*time.Millisecond, 90*time.Millisecond, now)
	}
	if !r.AdviseEdge(1920, now) || r.Edge(1920) != 1600 || r.FPS() != 30 {
		t.Fatalf("edge %d fps %v", r.Edge(1920), r.FPS())
	}
	// Not again before fresh measurements and 3 s.
	if r.AdviseEdge(1920, now.Add(time.Second)) {
		t.Fatal("moved again without new samples")
	}
	for step := 0; step < 3; step++ {
		for i := 0; i < 40; i++ {
			now = now.Add(100 * time.Millisecond)
			r.Produced(20*time.Millisecond, 60*time.Millisecond, now)
		}
		r.AdviseEdge(1920, now)
	}
	if r.Edge(1920) != 960 {
		t.Fatalf("bottom rung edge %d", r.Edge(1920))
	}
	// A slow capture (not the encoder) does not shrink the picture: smaller frames would not help.
	r2 := NewRate(500, 8000, 30, time.Unix(0, 0))
	r2.kbps = 8000
	n2 := time.Unix(0, 0)
	for i := 0; i < 40; i++ {
		n2 = n2.Add(100 * time.Millisecond)
		r2.Produced(90*time.Millisecond, 40*time.Millisecond, n2)
	}
	if r2.AdviseEdge(1920, n2) {
		t.Fatal("capture-bound stream shrank the picture")
	}
	// Cheap encoding at the full rate for 10 s: back up one rung.
	for i := 0; i < 150; i++ {
		now = now.Add(100 * time.Millisecond)
		r.Produced(5*time.Millisecond, 8*time.Millisecond, now)
		r.Ack(10*time.Millisecond, 1000, now)
	}
	if !r.AdviseEdge(1920, now) || r.Edge(1920) != 1280 {
		t.Fatalf("did not step back up: edge %d fps %v", r.Edge(1920), r.FPS())
	}
}

func TestRatePicksThePictureSizeFromTheBitrate(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	r.kbps = 1500
	if r.AdviseEdge(1920, now) {
		t.Fatal("changed size at once")
	}
	now = now.Add(2 * time.Second)
	if !r.AdviseEdge(1920, now) || r.Edge(1920) != 1280 {
		t.Fatalf("1.5 Mbit/s: edge %d", r.Edge(1920))
	}
	// A brief rise does not bring the big picture back; 10 s well above does, one step at a time.
	r.kbps = 4000
	now = now.Add(5 * time.Second)
	if r.AdviseEdge(1920, now) {
		t.Fatal("went up after 5 s")
	}
	now = now.Add(10 * time.Second) // 10 s after the rise was first seen
	if !r.AdviseEdge(1920, now) || r.Edge(1920) != 1920 {
		t.Fatalf("4 Mbit/s: edge %d", r.Edge(1920))
	}
	// A 1280 px request needs less bitrate for the same rung.
	r2 := NewRate(500, 8000, 30, now)
	r2.kbps = 1500
	r2.AdviseEdge(1280, now)
	if r2.AdviseEdge(1280, now.Add(3*time.Second)) || r2.Edge(1280) != 1280 {
		t.Fatalf("1280 request at 1.5 Mbit/s: edge %d", r2.Edge(1280))
	}
}

func TestRateKeyframeQueueIsNotCongestion(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	now = feed(r, now, 60, 30, 30*time.Millisecond, 8000)
	before := r.Kbps()
	r.KeyframeSent(150_000, now) // ~0.5 s at 2.5 Mbit/s
	now = feed(r, now, 10, 30, 400*time.Millisecond, 8000)
	if r.Kbps() < before {
		t.Fatalf("a keyframe's queue cut the bitrate %d → %d", before, r.Kbps())
	}
	// A queue that outlasts the keyframe still counts.
	now = feed(r, now, 60, 30, 600*time.Millisecond, 8000)
	if r.Kbps() >= before {
		t.Fatalf("persistent queue ignored: %d", r.Kbps())
	}
}

func TestRateStartsAtTheSizeTheStartingBitrateCallsFor(t *testing.T) {
	r := NewRate(500, 8000, 30, time.Unix(0, 0))
	if e := r.StartEdge(1920); e != 1600 {
		t.Fatalf("2.5 Mbit/s start at 1920 requested: edge %d", e)
	}
	if r.AdviseEdge(1920, time.Unix(3, 0)) {
		t.Fatal("moved right after starting at the right size")
	}
	if e := NewRate(500, 8000, 30, time.Unix(0, 0)).StartEdge(1280); e != 1280 {
		t.Fatalf("1280 requested: edge %d", e)
	}
}

// A slow link (the bitrate already asks for the smallest picture) on a busy machine (the encoder
// cannot hold the frame rate): the CPU step ran past the last rung and Edge panicked, which hung
// the agent's stream with its lock held and the connection's read loop behind it.
func TestRateSlowEncoderOnTheSmallestBitrateRungStaysOnTheLadder(t *testing.T) {
	now := time.Unix(0, 0)
	r := NewRate(500, 8000, 30, now)
	r.kbps = 700
	r.AdviseEdge(1920, now)
	now = now.Add(2 * time.Second)
	if !r.AdviseEdge(1920, now) || r.Edge(1920) != 960 {
		t.Fatalf("0.7 Mbit/s: edge %d", r.Edge(1920))
	}
	for step := 0; step < 3; step++ {
		for i := 0; i < 40; i++ {
			now = now.Add(100 * time.Millisecond)
			r.kbps = 700
			r.Produced(20*time.Millisecond, 90*time.Millisecond, now)
		}
		changed := r.AdviseEdge(1920, now)
		if got := r.Edge(1920); got != 960 || changed {
			t.Fatalf("step %d: edge %d changed %v", step, got, changed)
		}
	}
}
