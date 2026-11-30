package video

import (
	"image"
	"sync"
	"time"
)

// FakeBackend is an encoder for tests and the --backend=fake simulation: it emits well-formed
// access units (a real SPS/PPS for the picture size, IDR and P slices whose bytes are not a
// decodable picture). Register it with Register(&FakeBackend{}).
type FakeBackend struct {
	mu     sync.Mutex
	Opened []Config
	// Rates records every SetRate call of every encoder.
	Rates []int
	// EncodeDelay widens the window in which a wrong Close would land inside Encode.
	EncodeDelay time.Duration
	// misuse counts calls on a closed encoder and Close calls during Encode.
	misuse int
}

// Misuse is how many times an encoder was used after Close or closed while encoding.
func (b *FakeBackend) Misuse() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.misuse
}

func (b *FakeBackend) Name() string { return "fake" }
func (b *FakeBackend) Probe() (Capability, error) {
	return Capability{Codec: "h264", API: "fake", Profiles: []string{"baseline"}}, nil
}

func (b *FakeBackend) Open(cfg Config) (Encoder, error) {
	b.mu.Lock()
	b.Opened = append(b.Opened, cfg)
	b.mu.Unlock()
	return &fakeStreamEncoder{b: b, sps: FakeSPS(cfg.Width, cfg.Height)}, nil
}

// RateLog returns every bitrate passed to SetRate so far.
func (b *FakeBackend) RateLog() []int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]int(nil), b.Rates...)
}

// OpenCount is how many encoders were opened.
func (b *FakeBackend) OpenCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.Opened)
}

type fakeStreamEncoder struct {
	b        *FakeBackend
	sps      []byte
	frames   int
	busy     bool
	closed   bool
	stateMux sync.Mutex
}

func (e *fakeStreamEncoder) flag(f func()) {
	e.stateMux.Lock()
	defer e.stateMux.Unlock()
	f()
}

func (e *fakeStreamEncoder) misuse() {
	e.b.mu.Lock()
	e.b.misuse++
	e.b.mu.Unlock()
}

func (e *fakeStreamEncoder) Encode(_ *image.RGBA, _ time.Duration, forceKey bool) ([]byte, error) {
	e.flag(func() {
		if e.closed {
			e.misuse()
		}
		e.busy = true
	})
	defer e.flag(func() { e.busy = false })
	if e.b.EncodeDelay > 0 {
		time.Sleep(e.b.EncodeDelay)
	}
	e.frames++
	if forceKey {
		return JoinAnnexB(e.sps, []byte{0x68, 0xce, 0x3c, 0x80}, []byte{0x65, 0x88, 0x80, byte(e.frames)}), nil
	}
	return JoinAnnexB([]byte{0x41, 0x9a, byte(e.frames)}), nil
}

func (e *fakeStreamEncoder) SetRate(kbps int, _ float64) error {
	e.b.mu.Lock()
	e.b.Rates = append(e.b.Rates, kbps)
	e.b.mu.Unlock()
	return nil
}
func (e *fakeStreamEncoder) Info() Info { return Info{API: "fake", Profile: "baseline"} }
func (e *fakeStreamEncoder) Close() error {
	e.flag(func() {
		if e.busy || e.closed {
			e.misuse()
		}
		e.closed = true
	})
	return nil
}

// FakeSPS is a constrained-baseline level 4.0 SPS for a w×h picture (even sizes).
func FakeSPS(w, h int) []byte {
	var bits []bool
	put := func(v, n int) {
		for i := n - 1; i >= 0; i-- {
			bits = append(bits, (v>>i)&1 == 1)
		}
	}
	ue := func(v int) {
		v++
		n := 0
		for t := v; t > 1; t >>= 1 {
			n++
		}
		put(0, n)
		put(v, n+1)
	}
	mbW, mbH := (w+15)/16, (h+15)/16
	ue(0) // sps id
	ue(0) // log2_max_frame_num_minus4
	ue(2) // pic_order_cnt_type
	ue(1) // max_num_ref_frames
	put(0, 1)
	ue(mbW - 1)
	ue(mbH - 1)
	put(1, 1) // frame_mbs_only
	put(1, 1) // direct_8x8_inference
	if cr, cb := (mbW*16-w)/2, (mbH*16-h)/2; cr != 0 || cb != 0 {
		put(1, 1)
		ue(0)
		ue(cr)
		ue(0)
		ue(cb)
	} else {
		put(0, 1)
	}
	put(0, 1) // no VUI
	put(1, 1) // rbsp stop bit
	raw := make([]byte, (len(bits)+7)/8)
	for i, b := range bits {
		if b {
			raw[i/8] |= 1 << (7 - i%8)
		}
	}
	out := []byte{0x67, 66, 0xC0, 40}
	zeros := 0
	for _, c := range raw {
		if zeros >= 2 && c <= 3 {
			out = append(out, 3)
			zeros = 0
		}
		out = append(out, c)
		if c == 0 {
			zeros++
		} else {
			zeros = 0
		}
	}
	return out
}
