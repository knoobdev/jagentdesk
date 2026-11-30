package video

import (
	"image"
	"sync"
	"sync/atomic"
	"time"
)

// KeyframeInterval is the longest gap between IDRs (DEVICE_VIDEO_KEYFRAME_INTERVAL_MS): a viewer
// that lost its decoder state recovers within it even if its keyframe request is lost.
const KeyframeInterval = 4 * time.Second

// Packet is one device.live.video frame: header fields and the Annex-B payload.
type Packet struct {
	Seq      int64
	Keyframe bool
	TsUs     int64
	Width    int
	Height   int
	Data     []byte
	// Set on keyframes.
	CodecString string
	AvcC        string
	Encode      time.Duration
}

// Packetizer wraps an Encoder: it decides when to force IDRs (first frame, a request, every
// KeyframeInterval), normalizes the encoder's output to the wire format (SPS/PPS before every IDR,
// no AUD/SEI) and numbers the packets. Encode runs on one goroutine; RequestKeyframe may be called
// from any.
type Packetizer struct {
	enc     Encoder
	w, h    int
	params  ParamSets
	start   time.Time
	seq     atomic.Int64
	lastKey time.Time
	cfg     KeyframeConfig
	now     func() time.Time

	mu      sync.Mutex
	wantKey bool
}

// NewPacketizer starts a stream; seq continues from firstSeq so a retuned stream keeps numbering.
func NewPacketizer(enc Encoder, w, h int, firstSeq int64) *Packetizer {
	p := &Packetizer{enc: enc, w: w, h: h, wantKey: true, now: time.Now}
	p.seq.Store(firstSeq)
	return p
}

// SetNextSeq continues another packetizer's numbering (an encoder reopened for a new size);
// call it before the first Encode, from the goroutine that encodes.
func (p *Packetizer) SetNextSeq(n int64) { p.seq.Store(n) }

// RequestKeyframe makes the next Encode an IDR (device.live.keyframe).
func (p *Packetizer) RequestKeyframe() {
	p.mu.Lock()
	p.wantKey = true
	p.mu.Unlock()
}

func (p *Packetizer) Size() (int, int) { return p.w, p.h }
func (p *Packetizer) Encoder() Encoder { return p.enc }
func (p *Packetizer) NextSeq() int64   { return p.seq.Load() }

// Encode turns one captured frame into a packet. ok is false when the encoder produced nothing for
// this frame (its rate control skipped it).
func (p *Packetizer) Encode(img *image.RGBA, captured time.Time) (Packet, bool, error) {
	if p.start.IsZero() {
		p.start = captured
	}
	now := p.now()
	p.mu.Lock()
	force := p.wantKey || p.lastKey.IsZero() || now.Sub(p.lastKey) >= KeyframeInterval
	p.wantKey = false
	p.mu.Unlock()
	pts := max(captured.Sub(p.start), 0)
	started := time.Now()
	raw, err := p.enc.Encode(img, pts, force)
	encodeTime := time.Since(started)
	if err != nil {
		if force {
			p.RequestKeyframe()
		}
		return Packet{}, false, err
	}
	if len(raw) == 0 {
		if force {
			p.RequestKeyframe()
		}
		return Packet{}, false, nil
	}
	au, err := p.params.Normalize(raw)
	if err != nil {
		p.RequestKeyframe()
		return Packet{}, false, err
	}
	if len(au.Data) == 0 {
		return Packet{}, false, nil
	}
	if !au.Keyframe && p.lastKey.IsZero() {
		// Never send a P-frame the viewer cannot decode: the encoder ignored the IDR request.
		p.RequestKeyframe()
		return Packet{}, false, nil
	}
	pkt := Packet{Seq: p.seq.Load(), Keyframe: au.Keyframe, TsUs: pts.Microseconds(), Width: p.w, Height: p.h, Data: au.Data, Encode: encodeTime}
	if au.Keyframe {
		p.lastKey = now
		cfg, err := ConfigFor(au.SPS, au.PPS)
		if err != nil {
			p.RequestKeyframe()
			return Packet{}, false, err
		}
		p.cfg = cfg
		pkt.CodecString, pkt.AvcC = cfg.CodecString, cfg.AvcC
	}
	p.seq.Add(1)
	return pkt, true, nil
}

// CodecString is the codec string of the last keyframe ("" before the first).
func (p *Packetizer) CodecString() string { return p.cfg.CodecString }
