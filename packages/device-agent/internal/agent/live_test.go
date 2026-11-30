package agent

import (
	"context"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

// simLink is a bottleneck: frames queue behind each other at `capacity` bytes/s, then take
// `base` to come back as an ack. Frame size follows the ladder (96 KB at 1280 px q60, the median
// of a scrolling xterm measured in the Xvfb test).
type simLink struct {
	capacity float64 // bytes per second
	base     time.Duration
	// produce is the encode time of a 1280 px frame (smaller frames cost by area); capture is
	// the full-screen grab, the same at any size.
	produce, capture time.Duration
}

func simFrameBytes(l liveLevel) float64 {
	e := float64(l.edge) / 1280
	return 96_000 * e * e * (0.4 + float64(l.quality)/100)
}

// run drives the controller for d and returns the frames delivered in the last 10 s and the
// worst queueing delay seen then.
func (s simLink) run(r *liveRate, d time.Duration) (fps float64, worstQueue time.Duration) {
	type flight struct {
		sent, ackAt time.Time
		bytes       int
	}
	now := time.Unix(0, 0)
	end := now.Add(d)
	var busyUntil time.Time
	var inflight []flight
	next := now
	delivered := 0
	for ; now.Before(end); now = now.Add(5 * time.Millisecond) {
		for len(inflight) > 0 && !inflight[0].ackAt.After(now) {
			f := inflight[0]
			inflight = inflight[1:]
			r.ack(f.ackAt.Sub(f.sent), f.bytes, now)
			if end.Sub(now) <= 10*time.Second {
				delivered++
			}
		}
		if now.Before(next) {
			continue
		}
		if len(inflight) >= r.window() {
			r.blocked(now)
			continue
		}
		next = now.Add(time.Duration(float64(time.Second) / r.fps))
		if s.produce > 0 {
			e := float64(r.current().edge) / 1280
			r.produced(s.capture, time.Duration(float64(s.produce)*e*e), now)
		}
		start := now
		if busyUntil.After(start) {
			start = busyUntil
		}
		if q := start.Sub(now); end.Sub(now) <= 10*time.Second && q > worstQueue {
			worstQueue = q
		}
		size := simFrameBytes(r.current())
		r.sent(int(size))
		busyUntil = start.Add(time.Duration(size / s.capacity * float64(time.Second)))
		inflight = append(inflight, flight{sent: now, ackAt: busyUntil.Add(s.base), bytes: int(size)})
	}
	return float64(delivered) / 10, worstQueue
}

// 2 Mbit/s with 80 ms round trip (A45.12): quality and size go down until the frames fit; the
// frame rate stays well above 5 and frames do not wait long in the bottleneck.
func TestLiveRateFitsTwoMegabits(t *testing.T) {
	r := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	fps, queue := simLink{capacity: 250_000, base: 80 * time.Millisecond}.run(r, 60*time.Second)
	// It gets there fast: within 4 s of starting at 1280 px the frames fit.
	early := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	_, _ = simLink{capacity: 250_000, base: 80 * time.Millisecond}.run(early, 4*time.Second)
	if early.estimate(early.level)*early.fps > 250_000 {
		t.Fatalf("after 4 s still at %v, %.1f fps (%.0f B/frame)", early.current(), early.fps, early.estimate(early.level))
	}
	if fps < 8 || queue > 600*time.Millisecond {
		t.Fatalf("2 Mbit/s: %.1f fps, worst queue %v, level %v, target %.1f", fps, queue, r.current(), r.fps)
	}
	t.Logf("2 Mbit/s settles at %.1f fps, %v, worst queue %v", fps, r.current(), queue)
	if r.level == r.top {
		t.Fatalf("never lowered quality on a link that cannot carry 1280 px at 15 fps")
	}
}

// A fast link keeps full quality at the requested rate.
func TestLiveRateKeepsQualityOnAFastLink(t *testing.T) {
	r := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	fps, _ := simLink{capacity: 12_500_000, base: 20 * time.Millisecond}.run(r, 30*time.Second)
	if fps < 14 || r.current() != (liveLevel{1280, 60}) {
		t.Fatalf("fast link: %.1f fps at %v", fps, r.current())
	}
}

// A device too slow to encode 1280 px at 15 fps lowers the size and keeps the rate.
func TestLiveRateLowersSizeWhenEncodingIsSlow(t *testing.T) {
	r := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	fps, _ := simLink{capacity: 12_500_000, base: 20 * time.Millisecond, produce: 120 * time.Millisecond}.run(r, 60*time.Second)
	t.Logf("slow encoder settles at %.1f fps, %v", fps, r.current())
	if fps < 12 || r.current().edge >= 1280 {
		t.Fatalf("slow encoder: %.1f fps at %v", fps, r.current())
	}
}

// A device whose screen grab alone is slower than the target interval runs at the rate the grab
// allows instead of shrinking frames that would not get cheaper.
func TestLiveRateCapsFrameRateWhenCaptureIsSlow(t *testing.T) {
	r := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	_, _ = simLink{capacity: 12_500_000, base: 20 * time.Millisecond, produce: 20 * time.Millisecond, capture: 100 * time.Millisecond}.run(r, 30*time.Second)
	if r.current() != (liveLevel{1280, 60}) || r.fps > 10 || r.fps < 8 {
		t.Fatalf("slow capture: fps %.1f at %v", r.fps, r.current())
	}
}

// A link too slow for the smallest frames at 15 fps gives up frame rate only at the bottom of
// the ladder.
func TestLiveRateLowersQualityBeforeFrameRate(t *testing.T) {
	r := newLiveRate(15, 1280, 60, time.Unix(0, 0))
	fps, _ := simLink{capacity: 40_000, base: 80 * time.Millisecond}.run(r, 90*time.Second)
	if r.level != len(liveLadder)-1 || r.fps >= 15 {
		t.Fatalf("slow link: level %d fps %.1f", r.level, r.fps)
	}
	t.Logf("320 kbit/s settles at %.1f fps (target %.1f), %v", fps, r.fps, r.current())
	if fps < liveMinFPS {
		t.Fatalf("slow link delivered %.1f fps", fps)
	}
}

// Once the queue drains, the frame rate comes back first, then quality, up to the request.
func TestLiveRateRecoversRateThenQuality(t *testing.T) {
	now := time.Unix(0, 0)
	r := newLiveRate(15, 1280, 60, now)
	r.level, r.fps = len(liveLadder)-1, liveMinFPS
	for i := 0; i < 2000; i++ {
		now = now.Add(100 * time.Millisecond)
		r.ack(30*time.Millisecond, 10_000, now)
		if r.level < len(liveLadder)-1 && r.fps < 15 {
			t.Fatalf("quality rose (level %d) before the rate was back (fps %v)", r.level, r.fps)
		}
	}
	if r.fps != 15 || r.current() != (liveLevel{1280, 60}) {
		t.Fatalf("after recovery fps %v level %v", r.fps, r.current())
	}
}

// The window covers one round trip at the target rate, between protocol v1's 2 and the cap.
func TestLiveWindowFollowsTheRoundTrip(t *testing.T) {
	now := time.Unix(0, 0)
	r := newLiveRate(15, 1280, 60, now)
	if r.window() != wire.LiveMaxUnackedFrames {
		t.Fatalf("window before any ack %d", r.window())
	}
	r.ack(10*time.Millisecond, 10_000, now)
	if r.window() != 2 {
		t.Fatalf("LAN window %d", r.window())
	}
	r.minRTT = 300 * time.Millisecond
	if r.window() != 6 {
		t.Fatalf("300 ms window %d", r.window())
	}
	// A queue inflates the smoothed round trip, not the window.
	r.srtt = 3 * time.Second
	if r.window() != 6 {
		t.Fatalf("window grew with queueing: %d", r.window())
	}
	r.minRTT = 3 * time.Second
	if r.window() != wire.LiveMaxInFlightFrames {
		t.Fatalf("window cap %d", r.window())
	}
}

// A live.start with a known id replaces the stream (session upgrade, a new rate); the old
// stream's goroutine ending must not stop the new one.
func TestLiveRestartUnderTheSameIDKeepsTheNewStream(t *testing.T) {
	l := &Local{live: map[string]*liveStream{}}
	parent, cancel := context.WithCancel(context.Background())
	defer cancel()
	old := &liveStream{cancel: func() {}}
	l.live["lv1"] = old
	fresh, freshCancel := context.WithCancel(parent)
	defer freshCancel()
	replacement := &liveStream{cancel: freshCancel, ctx: fresh}
	l.live["lv1"] = replacement
	l.stopOwnLive("lv1", old)
	if l.live["lv1"] != replacement || fresh.Err() != nil {
		t.Fatal("the old stream's end stopped its replacement")
	}
	l.stopOwnLive("lv1", replacement)
	if l.live["lv1"] != nil || fresh.Err() == nil {
		t.Fatal("a stream's own end did not remove it")
	}
}
