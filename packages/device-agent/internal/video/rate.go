package video

import (
	"math"
	"time"
)

// Rate control for the H.264 stream (ADR-0076 §1, docs/remote-devices-protocol.md § H.264 video).
// Inputs: the round trip of each packet's device.live.ack (queueing on the device → daemon leg),
// the bytes acked per second (what the link delivers), the viewer's device.live.feedback (drops,
// bytes queued towards the app, its own ceiling) and the encoder's own speed. Output: a bitrate
// for the encoder, a frame rate for capture and a window of packets in flight.
//
// Bitrate goes down first, multiplicatively, to what the link delivered; the frame rate drops only
// at the bottom of the bitrate range or when the CPU cannot keep up. With a quiet link for a while
// it probes back up: frame rate first (smoothness matters most for remote control), then bitrate.

const (
	DefaultMinKbps   = 500
	DefaultMaxKbps   = 8000
	DefaultStartKbps = 2500
	DefaultFPS       = 30
	MaxFPS           = 60
	MinFPS           = 5

	rateSpan     = 2 * time.Second
	queueHigh    = 120 * time.Millisecond
	queueLow     = 40 * time.Millisecond
	maxRTT       = time.Second
	probeIdle    = 2 * time.Second
	minRTTWindow = 10 * time.Second
	// A viewer queue above this (bytes waiting on the daemon for the app) means the app leg is the
	// bottleneck, whatever the device leg says.
	viewerQueueHigh = 256 * 1024
	minWindow       = 2
	maxWindow       = 16
)

type ack struct {
	at    time.Time
	bytes int
}

// Feedback is device.live.feedback.
type Feedback struct {
	LatencyMs   *float64 `json:"latencyMs"`
	RTTMs       *float64 `json:"rttMs"`
	DecodeMs    *float64 `json:"decodeMs"`
	FPS         *float64 `json:"fps"`
	Kbps        *float64 `json:"kbps"`
	Dropped     *int     `json:"dropped"`
	QueuedBytes *int     `json:"queuedBytes"`
	MaxKbps     *int     `json:"maxKbps"`
}

// Rate is not safe for concurrent use; the stream holds its lock.
type Rate struct {
	MinKbps, MaxKbps int
	MaxFPS           float64

	kbps       float64
	fps        float64
	srtt       time.Duration
	minRTT     time.Duration
	minRTTAt   time.Time
	samples    int
	acks       []ack
	blockedAt  time.Time
	lastChange time.Time
	lastDown   time.Time
	// viewerCap is the viewer's own ceiling (feedback maxKbps); 0 = none.
	viewerCap int
	// trouble is set by feedback (drops, a growing queue to the app) and read by the next adapt.
	trouble bool
	// Smoothed per-frame stage times.
	capture, encode time.Duration
	// Picture size: rung 0 is the requested size, each rung below is smaller (EdgeRungs). The
	// CPU and the bitrate each ask for a rung; the smaller picture wins.
	cpuRung, bwRung int
	rungAt          time.Time
	bwWant          int
	bwWantSince     time.Time
	encSamples      int
	// graceUntil: a keyframe is still draining through the bottleneck; its queue is not a
	// reason to cut the bitrate.
	graceUntil time.Time
}

// EdgeRungs scale the requested longest edge when the encoder cannot keep up or the bitrate is
// low: a software encoder at 1080p may manage 10 fps where 1280 px gives 30, and 2 Mbit/s spread
// over 1080p makes the encoder skip frames and every keyframe a half-second burst. For remote
// control a smooth picture beats a sharp one that stutters.
var EdgeRungs = []float64{1, 5.0 / 6, 2.0 / 3, 0.5}

// rungKbps is the bitrate a rung needs at 1920 px (screen content at 30 fps); it scales with
// the requested area.
var rungKbps = []float64{3000, 2100, 1300, 0}

func (r *Rate) rung() int { return min(max(r.cpuRung, r.bwRung), len(EdgeRungs)-1) }

// Edge is the longest edge to capture and encode now, for a requested edge.
func (r *Rate) Edge(requested int) int {
	return max(int(float64(requested)*EdgeRungs[r.rung()])&^1, 2)
}

// bwFor is the rung the current bitrate calls for; up is the stricter test for going back up.
func (r *Rate) bwFor(requested int, up bool) int {
	area := float64(requested) * float64(requested) / (1920 * 1920)
	margin := 1.0
	if up {
		margin = 1.2
	}
	for i, need := range rungKbps {
		if r.kbps >= need*area*margin {
			return i
		}
	}
	return len(rungKbps) - 1
}

// StartEdge sets the size rung the starting bitrate calls for and returns that edge, so a stream
// does not open at a size it would leave 2 s later (each change costs a keyframe).
func (r *Rate) StartEdge(requested int) int {
	r.bwRung = r.bwFor(requested, false)
	r.bwWant = r.bwRung
	return r.Edge(requested)
}

// AdviseEdge moves the size rung and reports whether the picture size changed; the caller then
// opens an encoder of the new size (which starts with a keyframe).
//   - CPU: down when encoding holds the frame rate under 70 % of the target, up after 10 s of
//     encoding in under 40 % of a frame interval at the full rate.
//   - Bitrate: down after 2 s below what the rung needs, up after 10 s at 1.2× what the bigger
//     rung needs (each change costs a keyframe, so it must not flap).
func (r *Rate) AdviseEdge(requested int, now time.Time) bool {
	before := r.rung()
	budget := time.Duration(float64(time.Second) / r.MaxFPS)
	since := now.Sub(r.rungAt)
	if r.encSamples >= 10 {
		switch {
		case before < len(EdgeRungs)-1 && r.fps < r.MaxFPS*0.7 && r.encode > budget && r.encode >= r.capture && since >= 3*time.Second:
			// One rung below the size in use. Guarded on that size, not on cpuRung: with the
			// bitrate already at the smallest rung, cpuRung+1 ran past the ladder and Edge
			// panicked (a slow link on a busy machine).
			r.cpuRung = before + 1
		case r.cpuRung > 0 && r.encode < budget*4/10 && r.fps >= r.MaxFPS && since >= 10*time.Second:
			r.cpuRung--
		}
	}
	want := r.bwFor(requested, false)
	if want < r.bwRung {
		want = max(r.bwFor(requested, true), want)
	}
	if want != r.bwWant {
		r.bwWant, r.bwWantSince = want, now
	}
	switch {
	case want > r.bwRung && now.Sub(r.bwWantSince) >= 2*time.Second:
		r.bwRung = want
	case want < r.bwRung && now.Sub(r.bwWantSince) >= 10*time.Second && since >= 10*time.Second:
		r.bwRung = want
	}
	if r.rung() == before {
		return false
	}
	r.rungAt, r.lastChange = now, now
	r.fps = r.MaxFPS
	r.capture, r.encode, r.encSamples = 0, 0, 0
	return true
}

// KeyframeSent gives a keyframe of `bytes` time to drain before the queue it builds counts as
// congestion.
func (r *Rate) KeyframeSent(bytes int, now time.Time) {
	rate := max(r.Delivered(), r.kbps, float64(r.MinKbps)) * 1000 / 8
	r.graceUntil = now.Add(time.Duration(float64(bytes)/rate*float64(time.Second)) + r.minRTT)
}

// NewRate starts at a middle bitrate (a keyframe at 8 Mbit/s on a phone link would stall the first
// second) and the full frame rate.
func NewRate(minKbps, maxKbps int, maxFPS float64, now time.Time) *Rate {
	if minKbps <= 0 {
		minKbps = DefaultMinKbps
	}
	if maxKbps <= 0 {
		maxKbps = DefaultMaxKbps
	}
	if maxKbps < minKbps {
		maxKbps = minKbps
	}
	if maxFPS <= 0 {
		maxFPS = DefaultFPS
	}
	maxFPS = min(maxFPS, MaxFPS)
	start := float64(min(max(DefaultStartKbps, minKbps), maxKbps))
	return &Rate{MinKbps: minKbps, MaxKbps: maxKbps, MaxFPS: maxFPS, kbps: start, fps: maxFPS, lastChange: now}
}

func (r *Rate) Kbps() int                 { return int(r.kbps) }
func (r *Rate) FPS() float64              { return r.fps }
func (r *Rate) SRTT() time.Duration       { return r.srtt }
func (r *Rate) EncodeTime() time.Duration { return r.encode }
func (r *Rate) Interval() time.Duration   { return time.Duration(float64(time.Second) / r.fps) }

func (r *Rate) ceiling() float64 {
	c := float64(r.MaxKbps)
	if r.viewerCap > 0 {
		c = min(c, float64(max(r.viewerCap, r.MinKbps)))
	}
	return c
}

// Window is how many packets may be unacked: one quietest round trip of frames plus one, so the
// link stays busy without building a queue.
func (r *Rate) Window() int {
	if r.samples == 0 {
		return minWindow + 1
	}
	n := int(math.Ceil(r.minRTT.Seconds()*r.fps)) + 1
	return min(max(n, minWindow), maxWindow)
}

func (r *Rate) queueDelay() time.Duration {
	if r.samples == 0 {
		return 0
	}
	return max(r.srtt-r.minRTT, 0)
}

// Blocked records that a frame was due but the window was full.
func (r *Rate) Blocked(now time.Time) { r.blockedAt = now }

// Ack records a packet's round trip and size; it reports whether bitrate or rate changed.
func (r *Rate) Ack(rtt time.Duration, bytes int, now time.Time) bool {
	if rtt < 0 {
		return false
	}
	if r.samples == 0 {
		r.srtt = rtt
	} else {
		r.srtt += (rtt - r.srtt) / 8
	}
	r.samples++
	r.acks = append(r.acks, ack{now, bytes})
	cut := 0
	for cut < len(r.acks) && now.Sub(r.acks[cut].at) > rateSpan {
		cut++
	}
	r.acks = r.acks[cut:]
	if r.minRTT == 0 || rtt <= r.minRTT || now.Sub(r.minRTTAt) > minRTTWindow {
		r.minRTT, r.minRTTAt = rtt, now
	}
	return r.Adapt(now)
}

// Feedback folds in the viewer's numbers.
func (r *Rate) Feedback(f Feedback, now time.Time) bool {
	if f.MaxKbps != nil {
		r.viewerCap = *f.MaxKbps
		if r.kbps > r.ceiling() {
			r.kbps = r.ceiling()
			r.lastChange = now
			return true
		}
	}
	if (f.Dropped != nil && *f.Dropped > 0) || (f.QueuedBytes != nil && *f.QueuedBytes > viewerQueueHigh) {
		r.trouble = true
	}
	if f.DecodeMs != nil && time.Duration(*f.DecodeMs*float64(time.Millisecond)) > r.Interval()*9/10 {
		// The viewer cannot decode this fast: fewer frames, same quality.
		if r.fps > MinFPS && now.Sub(r.lastChange) >= 500*time.Millisecond {
			r.fps = max(MinFPS, r.fps*0.8)
			r.lastChange = now
			return true
		}
	}
	return r.Adapt(now)
}

// Produced records how long capture and encode took for one frame.
func (r *Rate) Produced(capture, encode time.Duration, now time.Time) bool {
	r.capture = ewma(r.capture, capture)
	r.encode = ewma(r.encode, encode)
	r.encSamples++
	return r.Adapt(now)
}

func ewma(cur, sample time.Duration) time.Duration {
	if cur == 0 {
		return sample
	}
	return cur + (sample-cur)/8
}

// Delivered is the acked bitrate over the last span in kbit/s, or 0 with too few samples.
func (r *Rate) Delivered() float64 {
	if len(r.acks) < 4 {
		return 0
	}
	span := r.acks[len(r.acks)-1].at.Sub(r.acks[0].at).Seconds()
	if span < 0.5 {
		return 0
	}
	total := 0
	for _, a := range r.acks[1:] {
		total += a.bytes
	}
	return float64(total) * 8 / 1000 / span
}

// starved: frames keep waiting for the window while the link delivers well under the target.
func (r *Rate) starved(now time.Time) bool {
	if now.Sub(r.blockedAt) > rateSpan/2 || now.Sub(r.lastChange) < rateSpan {
		return false
	}
	d := r.Delivered()
	return d > 0 && d < r.kbps*0.7
}

// Adapt applies the rules above; it reports whether bitrate or rate changed.
func (r *Rate) Adapt(now time.Time) bool {
	since := now.Sub(r.lastChange)
	interval := r.Interval()
	// The CPU sets the frame rate: capture and encode overlap, the slower one bounds it.
	if stage := max(r.capture, r.encode); stage > interval*9/10 && r.fps > MinFPS && since >= 500*time.Millisecond {
		r.fps = max(MinFPS, min(r.fps*0.85, 0.9/stage.Seconds()))
		r.lastChange = now
		return true
	}
	q := r.queueDelay()
	if now.Before(r.graceUntil) {
		q = 0
	}
	congested := r.trouble || q > max(queueHigh, r.minRTT/2) || (r.srtt > maxRTT && !now.Before(r.graceUntil)) || r.starved(now)
	// After a cut the smoothed round trip still shows the queue that is draining; cutting again on
	// it would take the bitrate far below the link (the 2 Mbit/s relay test fell to 0.7 Mbit/s).
	// The viewer's drop reports are explicit and act at once.
	hold := max(2*min(r.srtt, maxRTT), time.Second)
	if r.trouble {
		hold = 250 * time.Millisecond
	}
	if congested && now.Sub(r.lastDown) >= hold {
		r.trouble = false
		r.lastDown, r.lastChange = now, now
		if r.kbps > float64(r.MinKbps) {
			// To what the link delivered, a little under it so the queue drains, never below half
			// in one step.
			next := r.kbps * 0.85
			if d := r.Delivered(); d > 0 {
				next = min(next, max(d*0.9, r.kbps*0.5))
			}
			r.kbps = max(float64(r.MinKbps), next)
			return true
		}
		if r.fps > MinFPS {
			r.fps = max(MinFPS, r.fps*0.75)
			return true
		}
		return false
	}
	cpuRoom := max(r.capture, r.encode) < interval*6/10
	// Ramp every second once the link has been calm for a while; right after a cut, wait longer.
	probe := probeIdle
	if now.Sub(r.lastDown) > 5*time.Second {
		probe = time.Second
	}
	if !congested && q < max(queueLow, r.minRTT/4) && r.srtt < maxRTT/2 && since >= probe {
		switch {
		case r.fps < r.MaxFPS && cpuRoom:
			r.fps = min(r.MaxFPS, r.fps+5)
		case r.kbps < r.ceiling():
			r.kbps = min(r.ceiling(), r.kbps*1.15+100)
		default:
			return false
		}
		r.lastChange = now
		return true
	}
	return false
}
