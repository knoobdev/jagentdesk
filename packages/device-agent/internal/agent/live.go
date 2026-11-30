package agent

import (
	"bytes"
	"context"
	"image"
	"math"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/wire"
)

// Live view (docs/remote-devices-protocol.md § Live view, ADR-0074 §2): a person watches, so the
// stream aims at 15 fps (20 at most) and adapts to the link it measures from the daemon's acks.
// Quality and size go down first, the frame rate after that; a newer frame replaces one that has
// not left yet; an unchanged screen is not encoded or sent, except one frame every 2 s.

// LiveSink is implemented by the connection's writer: frames wait in a slot per stream behind
// every other message, and a newer frame replaces a waiting one. begin runs just before the frame
// is written and may refuse it (the stream stopped); sent runs after the write, or with an error
// when the frame never left.
type LiveSink interface {
	SendLiveFrame(streamID string, header any, payload []byte, begin func() bool, sent func(at time.Time, err error))
	DropLive(streamID string)
}

// liveLevel is one rung of the quality ladder.
type liveLevel struct{ edge, quality int }

var liveLadder = []liveLevel{
	{1280, 70}, {1280, 60}, {1120, 55}, {960, 50}, {832, 45}, {720, 40}, {640, 36}, {560, 32}, {480, 30},
}

const (
	liveKeyframeEvery = 2 * time.Second
	liveMinFPS        = 2.0
	// The link counts as congested when frames wait this much longer than the quietest round trip
	// of the last few seconds.
	liveQueueHigh = 150 * time.Millisecond
	liveQueueLow  = 50 * time.Millisecond
	liveProbeIdle = 2 * time.Second
	minRTTWindow  = 10 * time.Second
	// A round trip above this is too laggy to watch whatever the queue looks like.
	liveMaxRTT = time.Second
	// Acks per second are counted over this span; "window-blocked" means the stream wanted to
	// send within it but had too many frames in flight.
	liveRateSpan = 2 * time.Second
)

// liveAck is one acked frame: when, and how many bytes.
type liveAck struct {
	at    time.Time
	bytes int
}

// liveRate turns ack round trips into a quality level, a frame rate and a window. Not safe for
// concurrent use; the stream holds its lock.
type liveRate struct {
	maxFPS     float64
	top        int // best ladder index the request allows
	level      int
	fps        float64
	srtt       time.Duration
	minRTT     time.Duration
	minRTTAt   time.Time
	lastChange time.Time
	samples    int
	acks       []liveAck
	blockedAt  time.Time
	// size is the smoothed JPEG size per ladder rung (0 = not seen yet).
	size [9]float64
	// Smoothed stage times: capture+scale and JPEG encode run in parallel, so the slower one
	// bounds the rate (produce).
	capture, encode, produce time.Duration
}

func ewma(cur, sample time.Duration) time.Duration {
	if cur == 0 {
		return sample
	}
	// Slow on purpose: one frame that waited for a busy CPU must not halve the rate.
	return cur + (sample-cur)/8
}

// produced records how long one frame took to capture and to encode. Encoding too slowly for the
// target rate lowers size and quality, like a slow link; capturing too slowly (the full-screen
// grab, which a smaller frame does not make cheaper) caps the frame rate at what capture gives.
func (r *liveRate) produced(capture, encode time.Duration, now time.Time) bool {
	r.capture, r.encode = ewma(r.capture, capture), ewma(r.encode, encode)
	r.produce = max(r.capture, r.encode)
	if limit := 0.9 / r.capture.Seconds(); r.capture > r.interval()*85/100 && r.fps > liveMinFPS && now.Sub(r.lastChange) >= 300*time.Millisecond {
		r.fps = max(liveMinFPS, min(r.fps, limit))
		r.lastChange = now
		return true
	}
	return r.adapt(now)
}

func (r *liveRate) interval() time.Duration {
	return time.Duration(float64(time.Second) / r.fps)
}

func newLiveRate(maxFPS float64, maxEdge, quality int, now time.Time) *liveRate {
	top := len(liveLadder) - 1
	for i, l := range liveLadder {
		if l.edge <= maxEdge && l.quality <= quality {
			top = i
			break
		}
	}
	return &liveRate{maxFPS: maxFPS, top: top, level: top, fps: maxFPS, lastChange: now}
}

func (r *liveRate) current() liveLevel { return liveLadder[r.level] }

// window is how many frames may be on their way at once: enough to keep the link busy for the
// quietest round trip at the target rate, never fewer than protocol v1's two. It follows the
// minimum, not the smoothed round trip: frames waiting in a queue raise the smoothed one, and a
// window that grew with it would queue still more.
func (r *liveRate) window() int {
	if r.samples == 0 {
		return wire.LiveMaxUnackedFrames
	}
	n := int(math.Ceil(r.minRTT.Seconds()*r.fps)) + 1
	return min(max(n, wire.LiveMaxUnackedFrames), wire.LiveMaxInFlightFrames)
}

func (r *liveRate) queueDelay() time.Duration {
	if r.samples == 0 {
		return 0
	}
	return max(r.srtt-r.minRTT, 0)
}

// ack records one round trip of a frame of `bytes` and adapts. It reports whether level or rate
// changed.
func (r *liveRate) ack(rtt time.Duration, bytes int, now time.Time) bool {
	if rtt < 0 {
		return false
	}
	if r.samples == 0 {
		r.srtt = rtt
	} else {
		r.srtt += (rtt - r.srtt) / 8
	}
	r.samples++
	r.acks = append(r.acks, liveAck{at: now, bytes: bytes})
	cut := 0
	for cut < len(r.acks) && now.Sub(r.acks[cut].at) > liveRateSpan {
		cut++
	}
	r.acks = r.acks[cut:]
	if r.minRTT == 0 || rtt <= r.minRTT || now.Sub(r.minRTTAt) > minRTTWindow {
		r.minRTT, r.minRTTAt = rtt, now
	}
	return r.adapt(now)
}

// blocked records that the stream had a frame to send but its window was full.
func (r *liveRate) blocked(now time.Time) { r.blockedAt = now }

// starved: the stream keeps hitting its window while acks come back well below the target rate,
// so each frame is too big for the link even if no queue shows in the round trip yet.
func (r *liveRate) starved(now time.Time, share float64) bool {
	if now.Sub(r.blockedAt) > liveRateSpan/2 || now.Sub(r.lastChange) < liveRateSpan {
		return false
	}
	return float64(len(r.acks)) < r.fps*share*liveRateSpan.Seconds()
}

// sent records the size of a frame encoded at the current rung.
func (r *liveRate) sent(bytes int) {
	if r.size[r.level] == 0 {
		r.size[r.level] = float64(bytes)
	} else {
		r.size[r.level] += (float64(bytes) - r.size[r.level]) / 4
	}
}

// estimate is the expected frame size at a rung: measured, or scaled by area and quality from the
// rung in use.
func (r *liveRate) estimate(level int) float64 {
	if r.size[level] > 0 {
		return r.size[level]
	}
	cur := r.size[r.level]
	if cur == 0 {
		return 0
	}
	a, b := liveLadder[level], liveLadder[r.level]
	e := float64(a.edge) / float64(b.edge)
	return cur * e * e * (0.4 + float64(a.quality)/100) / (0.4 + float64(b.quality)/100)
}

// deliveryRate is the bytes per second acked over the last span, or 0 with too few acks.
func (r *liveRate) deliveryRate() float64 {
	if len(r.acks) < 4 {
		return 0
	}
	total := 0
	for _, a := range r.acks {
		total += a.bytes
	}
	span := r.acks[len(r.acks)-1].at.Sub(r.acks[0].at).Seconds()
	if span < 0.5 {
		return 0
	}
	return float64(total) / span
}

// stepDown lowers quality to the rung whose frames fit the measured delivery rate at the target
// frame rate (at least one rung), or the frame rate once at the bottom.
func (r *liveRate) stepDown() bool {
	rate := r.deliveryRate()
	if r.level < len(liveLadder)-1 {
		next := r.level + 1
		if rate > 0 {
			budget := rate * 0.7 / r.fps
			for next < len(liveLadder)-1 && r.estimate(next) > budget {
				next++
			}
		}
		r.level = next
		return true
	}
	if r.fps <= liveMinFPS {
		return false
	}
	fps := r.fps * 0.75
	if est := r.estimate(r.level); rate > 0 && est > 0 {
		fps = min(fps, rate*0.7/est)
	}
	r.fps = max(liveMinFPS, fps)
	return true
}

func (r *liveRate) adapt(now time.Time) bool {
	since := now.Sub(r.lastChange)
	q := r.queueDelay()
	high := max(liveQueueHigh, r.minRTT/2)
	cpuBound := r.encode > r.interval()*85/100
	congested := q > high || r.srtt > liveMaxRTT || r.starved(now, 0.75) || cpuBound
	if congested && since >= max(min(r.srtt, liveMaxRTT), 300*time.Millisecond) {
		if !r.stepDown() {
			return false
		}
		r.lastChange = now
		return true
	}
	// The next rung up costs up to ~1.5× to encode, the next rate a shorter interval: probe only
	// with room for both.
	cpuRoom := r.encode < r.interval()*45/100 && r.capture < r.interval()*60/100
	if !congested && cpuRoom && q < max(liveQueueLow, r.minRTT/4) && r.srtt < liveMaxRTT/2 && !r.starved(now, 0.9) && since >= liveProbeIdle {
		switch {
		case r.fps < r.maxFPS:
			r.fps = min(r.maxFPS, r.fps+2)
		case r.level > r.top:
			r.level--
		default:
			return false
		}
		r.lastChange = now
		return true
	}
	return false
}

// liveFlight is a frame between send and ack.
type liveFlight struct {
	sentAt time.Time
	bytes  int
}

type liveStream struct {
	session string
	cancel  context.CancelFunc
	ctx     context.Context
	// sendMu is held while a frame is being written; stopLive takes it after cancelling so no
	// frame leaves once stopLive returns.
	sendMu sync.Mutex

	mu      sync.Mutex
	rate    *liveRate
	flights map[int64]liveFlight // sent, not yet acked
	waiting bool                 // a frame sits in the writer's slot
	acked   int64
	wake    chan struct{}
	// last second of sent frames, for the stats in the frame header
	recent []liveFlight
	// video is set for an H.264 stream (live_video.go); rate then only serves as a placeholder.
	video *videoState
	// cursor is set when the stream sends the pointer separately.
	cursor *cursorStream
}

func (ls *liveStream) poke() {
	select {
	case ls.wake <- struct{}{}:
	default:
	}
}

func (l *Local) startLive(session string, parent context.Context, id string, fps float64, maxEdge, quality int, sink Sink) {
	if fps <= 0 || fps > wire.LiveMaxFPS {
		fps = wire.LiveMaxFPS
	}
	if maxEdge <= 0 || maxEdge > wire.ScreenshotMaxEdge {
		maxEdge = wire.ScreenshotMaxEdge
	}
	if quality <= 0 || quality > 95 {
		quality = 70
	}
	// The stream outlives the start request's goroutine but not the session.
	ctx, cancel := context.WithCancel(context.WithoutCancel(parent))
	go func() {
		select {
		case <-parent.Done():
			cancel()
		case <-ctx.Done():
		}
	}()
	ls := &liveStream{session: session, cancel: cancel, ctx: ctx, acked: -1, flights: map[int64]liveFlight{},
		rate: newLiveRate(fps, maxEdge, quality, time.Now()), wake: make(chan struct{}, 1)}
	l.liveMu.Lock()
	if old := l.live[id]; old != nil {
		old.cancel()
	}
	l.live[id] = ls
	l.liveMu.Unlock()
	go func() {
		// Only this stream: a live.start with the same id (session upgrade, new rate) may have
		// replaced it already, and the replacement must keep running.
		defer l.stopOwnLive(id, ls)
		l.runLive(ctx, id, ls, sink)
	}()
}

func (l *Local) stopOwnLive(id string, ls *liveStream) {
	l.liveMu.Lock()
	if l.live[id] == ls {
		delete(l.live, id)
	}
	l.liveMu.Unlock()
	ls.cancel()
	ls.sendMu.Lock()
	ls.sendMu.Unlock()
}

// rawLiveFrame is a captured, scaled frame on its way to the encoder.
type rawLiveFrame struct {
	frame   *control.Frame
	display platform.Display
	level   liveLevel
	at      time.Time
	capture time.Duration
}

// runLive runs two stages so a stream uses two cores: this goroutine paces, captures and scales
// into one of two recycled buffers; encodeLive turns the previous capture into JPEG and hands it
// to the writer. The rate is bounded by the slower stage, not by their sum.
func (l *Local) runLive(ctx context.Context, id string, ls *liveStream, sink Sink) {
	frames := make(chan rawLiveFrame)
	free := make(chan *image.RGBA, 2)
	free <- nil
	free <- nil
	done := make(chan struct{})
	go func() {
		defer close(done)
		l.encodeLive(ctx, id, ls, sink, frames, free)
	}()
	defer func() {
		close(frames)
		<-done
	}()
	var (
		lastSum  uint32
		lastSent time.Time
		next     = time.Now()
		display  platform.Display
		resolved time.Time
	)
	for {
		// Pace: one frame per interval, only while the window has room and no frame of this
		// stream is still waiting for the writer.
		ls.mu.Lock()
		interval := ls.rate.interval()
		windowFull := len(ls.flights) >= ls.rate.window()
		if windowFull {
			ls.rate.blocked(time.Now())
		}
		full := windowFull || ls.waiting
		ls.mu.Unlock()
		if full {
			select {
			case <-ctx.Done():
				return
			case <-ls.wake:
				continue
			case <-time.After(time.Second):
				// A lost ack must not stall the stream: forget flights older than 5 s.
				ls.expire(time.Now().Add(-5 * time.Second))
				continue
			}
		}
		if wait := time.Until(next); wait > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
		}
		next = time.Now().Add(interval)
		var buf *image.RGBA
		select {
		case <-ctx.Done():
			return
		case buf = <-free:
		}
		ls.mu.Lock()
		level := ls.rate.current()
		ls.mu.Unlock()
		if time.Since(resolved) > time.Second {
			d, werr := l.origin(ctx)
			if werr != nil {
				free <- buf
				continue
			}
			display, resolved = d, time.Now()
		}
		started := time.Now()
		frame, err := l.Ctl.LiveFrame(ctx, display, level.edge, buf)
		if err != nil {
			free <- buf
			if ctx.Err() != nil {
				return
			}
			continue
		}
		at := time.Now()
		sum := control.PixelSum(frame.Image)
		if sum == lastSum && time.Since(lastSent) < liveKeyframeEvery {
			free <- frame.Image
			continue
		}
		lastSum, lastSent = sum, at
		select {
		case <-ctx.Done():
			return
		case frames <- rawLiveFrame{frame: frame, display: display, level: level, at: at, capture: at.Sub(started)}:
		}
	}
}

func (l *Local) encodeLive(ctx context.Context, id string, ls *liveStream, sink Sink, frames <-chan rawLiveFrame, free chan<- *image.RGBA) {
	live, async := sink.(LiveSink)
	var (
		seq     int64
		buf     bytes.Buffer
		stopped bool
	)
	for raw := range frames {
		if stopped {
			free <- raw.frame.Image
			continue
		}
		started := time.Now()
		jpegBytes, err := control.EncodeJPEG(raw.frame.Image, raw.level.quality, &buf)
		encode := time.Since(started)
		frame, d := raw.frame, raw.display
		b := frame.Image.Rect
		free <- frame.Image
		if err != nil {
			continue
		}
		ls.mu.Lock()
		ls.rate.produced(raw.capture, encode, time.Now())
		ls.mu.Unlock()
		header := map[string]any{"type": "device.live.frame", "streamId": id, "seq": seq, "mime": "image/jpeg",
			"width": b.Dx(), "height": b.Dy(), "sourceWidth": frame.SourceWidth, "sourceHeight": frame.SourceHeight,
			"sourceX": frame.OriginX - d.Bounds.X, "sourceY": frame.OriginY - d.Bounds.Y,
			"capturedAtMs": raw.at.UnixMilli(), "stats": ls.stats(raw.level)}
		frameSeq, size := seq, len(jpegBytes)
		seq++
		if !async {
			// A sink without a writer queue (tests): send in place, as protocol v1 did.
			ls.sendMu.Lock()
			if ctx.Err() != nil {
				ls.sendMu.Unlock()
				stopped = true
				continue
			}
			at := time.Now()
			err := sink.SendBinary(header, jpegBytes)
			ls.sendMu.Unlock()
			if err != nil {
				stopped = true
				ls.cancel()
				continue
			}
			ls.sentFrame(frameSeq, at, size)
			continue
		}
		ls.mu.Lock()
		ls.waiting = true
		ls.mu.Unlock()
		began := false
		live.SendLiveFrame(id, header, jpegBytes,
			func() bool {
				ls.sendMu.Lock()
				if ctx.Err() != nil {
					ls.sendMu.Unlock()
					return false
				}
				began = true
				return true
			},
			func(at time.Time, err error) {
				if began {
					ls.sendMu.Unlock()
				}
				ls.mu.Lock()
				ls.waiting = false
				ls.mu.Unlock()
				if err == nil {
					ls.sentFrame(frameSeq, at, size)
				}
				ls.poke()
			})
	}
}

func (ls *liveStream) sentFrame(seq int64, at time.Time, size int) {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	ls.rate.sent(size)
	if seq > ls.acked {
		ls.flights[seq] = liveFlight{sentAt: at, bytes: size}
	}
	ls.recent = append(ls.recent, liveFlight{sentAt: at, bytes: size})
	cut := 0
	for cut < len(ls.recent) && at.Sub(ls.recent[cut].sentAt) > time.Second {
		cut++
	}
	ls.recent = ls.recent[cut:]
}

func (ls *liveStream) expire(before time.Time) {
	ls.mu.Lock()
	for seq, f := range ls.flights {
		if f.sentAt.Before(before) {
			delete(ls.flights, seq)
		}
	}
	ls.mu.Unlock()
}

// stats go in each frame header so the viewer can show rate and latency (ADR-0074 §2).
func (ls *liveStream) stats(level liveLevel) map[string]any {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	bytes := 0
	for _, f := range ls.recent {
		bytes += f.bytes
	}
	return map[string]any{
		"fps":       len(ls.recent),
		"targetFps": math.Round(ls.rate.fps*10) / 10,
		"quality":   level.quality,
		"maxEdge":   level.edge,
		"rttMs":     ls.rate.srtt.Milliseconds(),
		"captureMs": ls.rate.produce.Milliseconds(),
		"kbps":      bytes * 8 / 1000,
	}
}

// LiveAck handles device.live.ack.
func (l *Local) LiveAck(id string, seq int64) {
	l.liveMu.Lock()
	ls := l.live[id]
	l.liveMu.Unlock()
	if ls == nil {
		return
	}
	now := time.Now()
	ls.mu.Lock()
	if seq > ls.acked {
		ls.acked = seq
	}
	if f, ok := ls.flights[seq]; ok {
		if ls.video != nil {
			ls.video.rate.Ack(now.Sub(f.sentAt), f.bytes, now)
		} else {
			ls.rate.ack(now.Sub(f.sentAt), f.bytes, now)
		}
	}
	for s := range ls.flights {
		if s <= seq {
			delete(ls.flights, s)
		}
	}
	ls.mu.Unlock()
	ls.poke()
}

func (l *Local) stopLive(id string) {
	l.liveMu.Lock()
	ls := l.live[id]
	delete(l.live, id)
	l.liveMu.Unlock()
	if ls == nil {
		return
	}
	ls.cancel()
	ls.sendMu.Lock() // wait out a frame already being written
	ls.sendMu.Unlock()
}

func (l *Local) StopLiveForSession(session string) {
	l.liveMu.Lock()
	var ids []string
	for id, ls := range l.live {
		if ls.session == session {
			ids = append(ids, id)
		}
	}
	l.liveMu.Unlock()
	for _, id := range ids {
		l.stopLive(id)
	}
}

func (l *Local) StopAllLive() {
	l.liveMu.Lock()
	var ids []string
	for id := range l.live {
		ids = append(ids, id)
	}
	l.liveMu.Unlock()
	for _, id := range ids {
		l.stopLive(id)
	}
}
