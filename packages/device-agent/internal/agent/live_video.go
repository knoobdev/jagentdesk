package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"log/slog"
	"math"
	"runtime/debug"
	"time"

	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/video"
	"jagentdesk/device-agent/internal/wire"
)

// H.264 live view (ADR-0076, docs/remote-devices-protocol.md § H.264 video). Same two-stage
// shape as the JPEG stream (capture/scale ↔ encode+send) and the same writer slot, with these
// differences: a packet is never dropped or replaced (the next one depends on it), so a frame is
// captured only when the previous packet left and the window has room; the bitrate, not a JPEG
// ladder, is what adapts; IDRs come on start, on device.live.keyframe and every 4 s.

// liveVideoOptions is the H.264 part of device.live.start.
type liveVideoOptions struct {
	Codec        string  `json:"codec"`
	MaxFps       float64 `json:"maxFps"`
	MinKbps      int     `json:"minKbps"`
	MaxKbps      int     `json:"maxKbps"`
	VideoMaxEdge int     `json:"videoMaxEdge"`
	Cursor       bool    `json:"cursor"`
	Clipboard    bool    `json:"clipboard"`
}

const (
	// After the picture changes, keep encoding at the full rate for this long even if nothing
	// moves: the encoder refines a static picture over the next frames.
	videoRefine = time.Second
	// A still screen still gets one frame a second (the viewer shows Idle, the encoder keeps its
	// rate control warm, and the periodic keyframe still happens).
	videoIdleEvery = time.Second
)

// videoState is the H.264 half of a liveStream.
type videoState struct {
	rate *video.Rate
	pkt  *video.Packetizer
	info video.Info
	// nextSeq survives an encoder reopen (resize) so the daemon's acks stay monotonic.
	nextSeq int64
	// edge is the requested longest edge; rate.Edge(edge) is the one in use.
	edge int
	// retired are encoders replaced by a resize. Only the encode goroutine closes them, between
	// two frames: closing one from the capture goroutine while Encode runs freed memory the
	// encoder's own threads were still using, and OpenH264 crashed the agent without a Go trace.
	retired []*video.Packetizer
}

// closeRetired closes replaced encoders; call it only from the encode goroutine, never while it
// is inside Encode.
func (ls *liveStream) closeRetired() {
	ls.mu.Lock()
	retired := ls.video.retired
	ls.video.retired = nil
	ls.mu.Unlock()
	for _, p := range retired {
		_ = p.Encoder().Close()
	}
}

// LiveLog is where streams report encoder failures and fallbacks.
var LiveLog = slog.Default()

// openVideo opens an encoder for the display's current size scaled to edge.
func (l *Local) openVideo(ctx context.Context, d platform.Display, edge int, rate *video.Rate, firstSeq int64) (*video.Packetizer, video.Info, error) {
	w, h := control.ScaledSize(d.Bounds.W, d.Bounds.H, edge)
	w, h = video.EvenSize(w, h)
	enc, err := video.Open(video.Config{Width: w, Height: h, FPS: rate.FPS(), Kbps: rate.Kbps(), KeyframeInterval: video.KeyframeInterval}, LiveLog)
	if err != nil {
		return nil, video.Info{}, err
	}
	return video.NewPacketizer(enc, w, h, firstSeq), enc.Info(), nil
}

// startVideo opens the encoder before answering live.start, so the response can say which codec
// runs. Any failure → false and the caller streams JPEG.
func (l *Local) startVideo(session string, parent context.Context, id string, o liveVideoOptions, sink Sink) (map[string]any, bool) {
	if l.Ctl.B.Screen == nil {
		return nil, false
	}
	d, werr := l.origin(parent)
	if werr != nil {
		return nil, false
	}
	edge := o.VideoMaxEdge
	if edge <= 0 {
		edge = 1920
	}
	edge = min(edge, control.MaxVideoLongSide)
	fps := o.MaxFps
	if fps <= 0 || fps > video.MaxFPS {
		fps = video.DefaultFPS
	}
	rate := video.NewRate(o.MinKbps, o.MaxKbps, fps, time.Now())
	l.liveMu.Lock()
	var firstSeq int64
	if old := l.live[id]; old != nil && old.video != nil {
		firstSeq = old.video.pkt.NextSeq()
	}
	l.liveMu.Unlock()
	pkt, info, err := l.openVideo(parent, d, rate.StartEdge(edge), rate, firstSeq)
	if err != nil {
		LiveLog.Warn("live view: H.264 unavailable, streaming JPEG", "err", err)
		return nil, false
	}
	ctx, cancel := context.WithCancel(context.WithoutCancel(parent))
	go func() {
		select {
		case <-parent.Done():
			cancel()
		case <-ctx.Done():
		}
	}()
	ls := &liveStream{session: session, cancel: cancel, ctx: ctx, acked: firstSeq - 1, flights: map[int64]liveFlight{},
		rate: newLiveRate(wire.LiveMaxFPS, wire.ScreenshotMaxEdge, 70, time.Now()), wake: make(chan struct{}, 1),
		video: &videoState{rate: rate, pkt: pkt, info: info, edge: edge}}
	l.liveMu.Lock()
	if old := l.live[id]; old != nil {
		old.cancel()
	}
	l.live[id] = ls
	l.liveMu.Unlock()
	go func() {
		defer l.stopOwnLive(id, ls)
		defer func() {
			ls.mu.Lock()
			p := ls.video.pkt
			ls.mu.Unlock()
			_ = p.Encoder().Close()
		}()
		// A bug in the stream ends this stream, not the agent's connection: before this, a panic
		// in the rate controller hung the stream with its lock held and the read loop with it,
		// so no input or ack was read until the 45 s heartbeat dropped the link.
		defer func() {
			if p := recover(); p != nil {
				LiveLog.Error("live view: H.264 stream stopped by a crash", "panic", fmt.Sprint(p), "stack", string(debug.Stack()))
				ls.cancel()
			}
		}()
		l.runVideo(ctx, id, ls, sink)
	}()
	l.startExtras(ctx, id, d, o, sink)
	w, h := pkt.Size()
	return map[string]any{"codec": "h264", "encoder": info.API, "hardware": info.Hardware, "width": w, "height": h}, true
}

type rawVideoFrame struct {
	frame   *control.Frame
	display platform.Display
	at      time.Time
	capture time.Duration
}

// runVideo captures; encodeVideo encodes and sends. As in runLive, two recycled buffers let both
// stages run at once.
func (l *Local) runVideo(ctx context.Context, id string, ls *liveStream, sink Sink) {
	frames := make(chan rawVideoFrame)
	free := make(chan *image.RGBA, 2)
	free <- nil
	free <- nil
	done := make(chan struct{})
	go func() {
		defer close(done)
		l.encodeVideo(ctx, id, ls, sink, frames, free)
	}()
	defer func() {
		close(frames)
		<-done
	}()
	var (
		lastSum     uint32
		lastChange  time.Time
		lastSent    time.Time
		next        = time.Now()
		display     platform.Display
		resolved    time.Time
		pendingSize bool
	)
	for {
		var (
			v        *videoState
			interval time.Duration
			full     bool
			w, h     int
			edge     int
		)
		// Unlocked by defer: this section runs the rate controller, and a panic in it must not
		// leave ls.mu held (the connection's read loop takes it for every ack and feedback).
		func() {
			ls.mu.Lock()
			defer ls.mu.Unlock()
			v = ls.video
			interval = v.rate.Interval()
			windowFull := len(ls.flights) >= v.rate.Window()
			if windowFull {
				v.rate.Blocked(time.Now())
			}
			full = windowFull || ls.waiting
			w, h = v.pkt.Size()
			edge = v.rate.Edge(v.edge)
			if v.rate.AdviseEdge(v.edge, time.Now()) {
				// The encoder is what holds the frame rate down: a smaller picture (or a larger
				// one again when encoding got cheap) with a fresh encoder.
				edge = v.rate.Edge(v.edge)
				resolved = time.Time{}
			}
		}()
		if full {
			select {
			case <-ctx.Done():
				return
			case <-ls.wake:
				continue
			case <-time.After(time.Second):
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
		if time.Since(resolved) > time.Second {
			d, werr := l.origin(ctx)
			if werr != nil {
				continue
			}
			display, resolved = d, time.Now()
			sw, sh := control.ScaledSize(d.Bounds.W, d.Bounds.H, edge)
			sw, sh = video.EvenSize(sw, sh)
			pendingSize = sw != w || sh != h
		}
		if pendingSize {
			// The display changed size: a new encoder, which starts with a keyframe.
			ls.mu.Lock()
			old := ls.video.pkt
			ls.mu.Unlock()
			// The encode goroutine gives it the old one's next seq before its first frame.
			pkt, info, err := l.openVideo(ctx, display, edge, v.rate, 0)
			if err != nil {
				LiveLog.Warn("live view: reopening the H.264 encoder failed", "err", err)
				ls.cancel()
				return
			}
			ls.mu.Lock()
			ls.video.pkt, ls.video.info = pkt, info
			ls.video.retired = append(ls.video.retired, old)
			ls.mu.Unlock()
			pendingSize = false
			lastSum = 0
			continue
		}
		var buf *image.RGBA
		select {
		case <-ctx.Done():
			return
		case buf = <-free:
		}
		started := time.Now()
		frame, err := l.Ctl.LiveFrame(ctx, display, edge, buf)
		if err != nil {
			free <- buf
			if ctx.Err() != nil {
				return
			}
			continue
		}
		at := time.Now()
		sum := control.PixelSum(frame.Image)
		if sum != lastSum {
			lastSum, lastChange = sum, at
		} else if at.Sub(lastChange) > videoRefine && at.Sub(lastSent) < videoIdleEvery {
			free <- frame.Image
			continue
		}
		lastSent = at
		select {
		case <-ctx.Done():
			return
		case frames <- rawVideoFrame{frame: frame, display: display, at: at, capture: at.Sub(started)}:
		}
	}
}

func (l *Local) encodeVideo(ctx context.Context, id string, ls *liveStream, sink Sink, frames <-chan rawVideoFrame, free chan<- *image.RGBA) {
	live, async := sink.(LiveSink)
	stopped := false
	lastKbps, lastFPS := 0, 0.0
	var lastPkt *video.Packetizer
	defer ls.closeRetired()
	for raw := range frames {
		ls.closeRetired()
		if stopped {
			free <- raw.frame.Image
			continue
		}
		ls.mu.Lock()
		v := ls.video
		pkt := v.pkt
		kbps, fps := v.rate.Kbps(), v.rate.FPS()
		ls.mu.Unlock()
		if pkt != lastPkt {
			// A new encoder (resize) continues the numbering and starts at the rate it was
			// opened with.
			if lastPkt != nil {
				pkt.SetNextSeq(lastPkt.NextSeq())
			}
			lastPkt, lastKbps, lastFPS = pkt, kbps, fps
		}
		if kbps != lastKbps || math.Abs(fps-lastFPS) > 0.5 {
			if err := pkt.Encoder().SetRate(kbps, fps); err == nil {
				lastKbps, lastFPS = kbps, fps
			}
		}
		frame, d := raw.frame, raw.display
		w, h := pkt.Size()
		if w0, h0 := video.EvenSize(frame.Image.Rect.Dx(), frame.Image.Rect.Dy()); w0 != w || h0 != h {
			// Captured for another size (display resized, picture size changed) before the
			// encoder was reopened.
			free <- frame.Image
			continue
		}
		p, ok, err := pkt.Encode(frame.Image, raw.at)
		free <- frame.Image
		if err != nil {
			LiveLog.Warn("live view: H.264 encode failed", "err", err)
			continue
		}
		ls.mu.Lock()
		ls.video.rate.Produced(raw.capture, p.Encode, time.Now())
		ls.mu.Unlock()
		if !ok {
			continue
		}
		header := map[string]any{"type": "device.live.video", "streamId": id, "seq": p.Seq, "codec": "h264",
			"keyframe": p.Keyframe, "tsUs": p.TsUs, "width": p.Width, "height": p.Height,
			"sourceWidth": frame.SourceWidth, "sourceHeight": frame.SourceHeight,
			"sourceX": frame.OriginX - d.Bounds.X, "sourceY": frame.OriginY - d.Bounds.Y,
			"capturedAtMs": raw.at.UnixMilli(), "stats": ls.videoStats()}
		if p.Keyframe {
			header["codecString"], header["avcC"] = p.CodecString, p.AvcC
			ls.mu.Lock()
			ls.video.rate.KeyframeSent(len(p.Data), time.Now())
			ls.mu.Unlock()
		}
		seq, size := p.Seq, len(p.Data)
		if !async {
			ls.sendMu.Lock()
			if ctx.Err() != nil {
				ls.sendMu.Unlock()
				stopped = true
				continue
			}
			at := time.Now()
			err := sink.SendBinary(header, p.Data)
			ls.sendMu.Unlock()
			if err != nil {
				stopped = true
				ls.cancel()
				continue
			}
			ls.sentFrame(seq, at, size)
			continue
		}
		ls.mu.Lock()
		ls.waiting = true
		ls.mu.Unlock()
		began := false
		live.SendLiveFrame(id, header, p.Data,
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
					ls.sentFrame(seq, at, size)
				} else if ctx.Err() == nil {
					// A packet that never left breaks the chain: the next one must be an IDR.
					pkt.RequestKeyframe()
				}
				ls.poke()
			})
	}
}

// videoStats goes in each packet header for the overlay (ADR-0076 §3).
func (ls *liveStream) videoStats() map[string]any {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	bytes := 0
	for _, f := range ls.recent {
		bytes += f.bytes
	}
	v := ls.video
	return map[string]any{
		"codec":      "h264",
		"fps":        len(ls.recent),
		"targetFps":  math.Round(v.rate.FPS()*10) / 10,
		"targetKbps": v.rate.Kbps(),
		"rttMs":      v.rate.SRTT().Milliseconds(),
		"encodeMs":   v.rate.EncodeTime().Milliseconds(),
		"kbps":       bytes * 8 / 1000,
		"encoder":    v.info.API,
		"maxEdge":    v.rate.Edge(v.edge),
		"hardware":   v.info.Hardware,
	}
}

// LiveKeyframe handles device.live.keyframe.
func (l *Local) LiveKeyframe(id string) {
	l.liveMu.Lock()
	ls := l.live[id]
	l.liveMu.Unlock()
	if ls == nil {
		return
	}
	ls.mu.Lock()
	v := ls.video
	ls.mu.Unlock()
	if v != nil {
		ls.mu.Lock()
		p := v.pkt
		ls.mu.Unlock()
		p.RequestKeyframe()
	}
	if c := ls.cursor; c != nil {
		c.resend()
	}
	ls.poke()
}

// LiveFeedback handles device.live.feedback.
func (l *Local) LiveFeedback(id string, raw []byte) {
	l.liveMu.Lock()
	ls := l.live[id]
	l.liveMu.Unlock()
	if ls == nil || ls.video == nil {
		return
	}
	var f video.Feedback
	if json.Unmarshal(raw, &f) != nil {
		return
	}
	ls.mu.Lock()
	ls.video.rate.Feedback(f, time.Now())
	ls.mu.Unlock()
	ls.poke()
}
