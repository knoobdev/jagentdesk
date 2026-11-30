package video

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"testing"
	"time"
	"unsafe"
)

// bitWriter builds test SPS NAL units.
type bitWriter struct {
	b    []byte
	nbit int
}

func (w *bitWriter) bit(v int) {
	if w.nbit%8 == 0 {
		w.b = append(w.b, 0)
	}
	if v != 0 {
		w.b[len(w.b)-1] |= 1 << (7 - w.nbit%8)
	}
	w.nbit++
}

func (w *bitWriter) bits(v, n int) {
	for i := n - 1; i >= 0; i-- {
		w.bit((v >> i) & 1)
	}
}

func (w *bitWriter) ue(v int) {
	v++
	n := 0
	for t := v; t > 1; t >>= 1 {
		n++
	}
	w.bits(0, n)
	w.bits(v, n+1)
}

// escape adds emulation prevention bytes.
func escape(b []byte) []byte {
	var out []byte
	zeros := 0
	for _, c := range b {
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

// testSPS is a baseline (66) or high (100) SPS for a w×h 4:2:0 picture with cropping.
func testSPS(profile, level, w, h int) []byte {
	bw := &bitWriter{}
	bw.ue(0) // sps id
	if profile == 100 {
		bw.ue(1)  // chroma_format_idc 4:2:0
		bw.ue(0)  // bit depth luma
		bw.ue(0)  // bit depth chroma
		bw.bit(0) // qpprime
		bw.bit(0) // no scaling matrix
	}
	bw.ue(0) // log2_max_frame_num_minus4
	bw.ue(2) // poc type 2
	bw.ue(1) // max_num_ref_frames
	bw.bit(0)
	mbW, mbH := (w+15)/16, (h+15)/16
	bw.ue(mbW - 1)
	bw.ue(mbH - 1)
	bw.bit(1) // frame_mbs_only
	bw.bit(1) // direct_8x8
	cropR, cropB := (mbW*16-w)/2, (mbH*16-h)/2
	if cropR != 0 || cropB != 0 {
		bw.bit(1)
		bw.ue(0)
		bw.ue(cropR)
		bw.ue(0)
		bw.ue(cropB)
	} else {
		bw.bit(0)
	}
	bw.bit(0) // vui
	bw.bit(1) // rbsp stop bit
	constraints := 0xC0
	if profile == 100 {
		constraints = 0
	}
	return append([]byte{0x67, byte(profile), byte(constraints), byte(level)}, escape(bw.b)...)
}

var testPPS = []byte{0x68, 0xce, 0x3c, 0x80}

func TestParseSPSReadsProfileLevelAndCroppedSize(t *testing.T) {
	for _, tc := range []struct{ profile, level, w, h int }{
		{66, 31, 1280, 720}, {66, 40, 1920, 1080}, {100, 42, 1918, 1078}, {66, 30, 640, 360}, {100, 51, 3840, 2160},
	} {
		info, err := ParseSPS(testSPS(tc.profile, tc.level, tc.w, tc.h))
		if err != nil {
			t.Fatalf("%v: %v", tc, err)
		}
		if info.Profile != tc.profile || info.Level != tc.level || info.Width != tc.w || info.Height != tc.h {
			t.Fatalf("%v: got %+v", tc, info)
		}
	}
	info, _ := ParseSPS(testSPS(66, 31, 1280, 720))
	if got := info.CodecString(); got != "avc1.42C01F" {
		t.Fatalf("codec string %s", got)
	}
}

func TestSplitAndJoinAnnexB(t *testing.T) {
	sps := testSPS(66, 31, 1280, 720)
	idr := []byte{0x65, 0x88, 0x84, 0, 0, 3, 1}
	// Mixed 3- and 4-byte start codes plus trailing zeros.
	b := append([]byte{0, 0, 1}, sps...)
	b = append(b, 0, 0, 0, 0, 1)
	b = append(b, testPPS...)
	b = append(b, 0, 0, 1)
	b = append(b, idr...)
	nals := SplitAnnexB(b)
	if len(nals) != 3 || !bytes.Equal(nals[0], sps) || !bytes.Equal(nals[1], testPPS) || !bytes.Equal(nals[2], idr) {
		t.Fatalf("split: %x", nals)
	}
	if !bytes.Equal(SplitAnnexB(JoinAnnexB(nals...))[2], idr) {
		t.Fatal("join/split round trip")
	}
}

func TestAVCCToAnnexB(t *testing.T) {
	avcc := []byte{0, 0, 0, 2, 0x41, 0x9a, 0, 0, 0, 3, 0x41, 1, 2}
	got, err := AVCCToAnnexB(avcc, 4)
	if err != nil {
		t.Fatal(err)
	}
	want := []byte{0, 0, 0, 1, 0x41, 0x9a, 0, 0, 0, 1, 0x41, 1, 2}
	if !bytes.Equal(got, want) {
		t.Fatalf("%x", got)
	}
	if _, err := AVCCToAnnexB([]byte{0, 0, 0, 9, 1}, 4); err == nil {
		t.Fatal("truncated input accepted")
	}
}

func TestAVCDecoderConfig(t *testing.T) {
	sps := testSPS(66, 31, 1280, 720)
	rec, err := AVCDecoderConfig(sps, testPPS)
	if err != nil {
		t.Fatal(err)
	}
	if rec[0] != 1 || rec[1] != 66 || rec[3] != 31 || rec[4] != 0xff || rec[5] != 0xe1 {
		t.Fatalf("header %x", rec[:6])
	}
	n := int(rec[6])<<8 | int(rec[7])
	if !bytes.Equal(rec[8:8+n], sps) || rec[8+n] != 1 || !bytes.Equal(rec[11+n:], testPPS) {
		t.Fatalf("record %x", rec)
	}
	cfg, err := ConfigFor(sps, testPPS)
	if err != nil || cfg.Width != 1280 || cfg.Height != 720 {
		t.Fatalf("%+v %v", cfg, err)
	}
	if raw, _ := base64.StdEncoding.DecodeString(cfg.AvcC); !bytes.Equal(raw, rec) {
		t.Fatal("avcC base64")
	}
}

// fakeEncoder emits what real encoders emit: an AUD, SPS+PPS only on the first IDR, slices.
type fakeEncoder struct {
	frames     int
	ignoreKey  bool
	skip       bool
	failOpen   bool
	kbps       int
	fps        float64
	closed     bool
	sentParams bool
	sps        []byte
}

func (f *fakeEncoder) Encode(_ *image.RGBA, _ time.Duration, forceKey bool) ([]byte, error) {
	f.frames++
	if f.skip {
		return nil, nil
	}
	aud := []byte{0x09, 0xf0}
	if forceKey && !f.ignoreKey {
		nals := [][]byte{aud}
		if !f.sentParams {
			nals = append(nals, f.sps, testPPS)
			f.sentParams = true
		}
		nals = append(nals, []byte{0x65, 0x88, byte(f.frames)})
		return JoinAnnexB(nals...), nil
	}
	return JoinAnnexB(aud, []byte{0x41, 0x9a, byte(f.frames)}), nil
}
func (f *fakeEncoder) SetRate(kbps int, fps float64) error { f.kbps, f.fps = kbps, fps; return nil }
func (f *fakeEncoder) Info() Info                          { return Info{API: "fake"} }
func (f *fakeEncoder) Close() error                        { f.closed = true; return nil }

func TestPacketizerKeyframesCarryParameterSetsAndConfig(t *testing.T) {
	enc := &fakeEncoder{sps: testSPS(66, 31, 1280, 720)}
	p := NewPacketizer(enc, 1280, 720, 7)
	clock := time.Unix(1000, 0)
	p.now = func() time.Time { return clock }
	img := image.NewRGBA(image.Rect(0, 0, 1280, 720))
	t0 := clock

	first, ok, err := p.Encode(img, t0)
	if err != nil || !ok || !first.Keyframe || first.Seq != 7 || first.TsUs != 0 {
		t.Fatalf("first %+v %v %v", first, ok, err)
	}
	nals := SplitAnnexB(first.Data)
	if NALType(nals[0]) != NALSPS || NALType(nals[1]) != NALPPS || NALType(nals[2]) != NALIDR || len(nals) != 3 {
		t.Fatalf("keyframe NALs %x", nals)
	}
	if first.CodecString != "avc1.42C01F" || first.AvcC == "" {
		t.Fatalf("config %+v", first)
	}

	clock = clock.Add(33 * time.Millisecond)
	second, ok, _ := p.Encode(img, clock)
	if !ok || second.Keyframe || second.Seq != 8 || second.TsUs != 33000 || second.CodecString != "" {
		t.Fatalf("second %+v", second)
	}
	if n := SplitAnnexB(second.Data); len(n) != 1 || NALType(n[0]) != NALSlice {
		t.Fatalf("P-frame should be one slice without AUD: %x", n)
	}

	// A request makes the next frame an IDR, and the encoder's single SPS/PPS is repeated.
	p.RequestKeyframe()
	clock = clock.Add(33 * time.Millisecond)
	third, _, _ := p.Encode(img, clock)
	if !third.Keyframe || NALType(SplitAnnexB(third.Data)[0]) != NALSPS {
		t.Fatalf("requested keyframe %+v", third)
	}

	// Every KeyframeInterval without a request.
	clock = clock.Add(KeyframeInterval)
	fourth, _, _ := p.Encode(img, clock)
	if !fourth.Keyframe {
		t.Fatal("no periodic keyframe")
	}
}

func TestPacketizerNeverStartsWithAPFrame(t *testing.T) {
	enc := &fakeEncoder{sps: testSPS(66, 31, 640, 360), ignoreKey: true}
	p := NewPacketizer(enc, 640, 360, 0)
	img := image.NewRGBA(image.Rect(0, 0, 640, 360))
	if _, ok, _ := p.Encode(img, time.Now()); ok {
		t.Fatal("a P-frame went out before any keyframe")
	}
	enc.ignoreKey = false
	pkt, ok, _ := p.Encode(img, time.Now())
	if !ok || !pkt.Keyframe || pkt.Seq != 0 {
		t.Fatalf("%+v", pkt)
	}
}

func TestPacketizerRetriesTheKeyframeAfterASkippedFrame(t *testing.T) {
	enc := &fakeEncoder{sps: testSPS(66, 31, 640, 360), skip: true}
	p := NewPacketizer(enc, 640, 360, 0)
	img := image.NewRGBA(image.Rect(0, 0, 640, 360))
	if _, ok, _ := p.Encode(img, time.Now()); ok {
		t.Fatal("skipped frame produced a packet")
	}
	enc.skip = false
	if pkt, ok, _ := p.Encode(img, time.Now()); !ok || !pkt.Keyframe {
		t.Fatal("keyframe not retried")
	}
}

func TestI420AndNV12Conversion(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 4, 2))
	for x := 0; x < 4; x++ {
		for y := 0; y < 2; y++ {
			if x < 2 {
				img.Set(x, y, color.RGBA{255, 255, 255, 255})
			} else {
				img.Set(x, y, color.RGBA{255, 0, 0, 255})
			}
		}
	}
	p := NewI420(4, 2)
	p.FromRGBA(img)
	if p.Y[0] != 235 || p.U[0] != 128 || p.V[0] != 128 {
		t.Fatalf("white: Y=%d U=%d V=%d", p.Y[0], p.U[0], p.V[0])
	}
	// BT.601 limited-range red is Y 81, U 90, V 240.
	if d := int(p.Y[2]) - 81; d < -1 || d > 1 || p.V[1] < 238 || p.U[1] > 92 {
		t.Fatalf("red: Y=%d U=%d V=%d", p.Y[2], p.U[1], p.V[1])
	}
	n := NewNV12(4, 2)
	n.FromRGBA(img)
	if !bytes.Equal(n.Y, p.Y) || n.UV[0] != p.U[0] || n.UV[1] != p.V[0] || n.UV[2] != p.U[1] || n.UV[3] != p.V[1] {
		t.Fatalf("NV12 differs from I420: %v %v", n.UV, p.U)
	}
	// Large frames go through several bands; the result must not depend on the split.
	big := image.NewRGBA(image.Rect(0, 0, 1920, 1080))
	for i := range big.Pix {
		big.Pix[i] = byte(i * 7)
	}
	a, b := NewI420(1920, 1080), NewI420(1920, 1080)
	a.FromRGBA(big)
	b.FromRGBA(big)
	if !bytes.Equal(a.U, b.U) || !bytes.Equal(a.Y, b.Y) {
		t.Fatal("conversion not deterministic")
	}
}

type fakeBackend struct {
	name    string
	probe   error
	openErr error
	opened  int
	maxW    int
}

func (b *fakeBackend) Name() string { return b.name }
func (b *fakeBackend) Probe() (Capability, error) {
	return Capability{Codec: "h264", API: b.name, MaxWidth: b.maxW, MaxHeight: b.maxW}, b.probe
}
func (b *fakeBackend) Open(Config) (Encoder, error) {
	b.opened++
	if b.openErr != nil {
		return nil, b.openErr
	}
	return &fakeEncoder{}, nil
}

func TestOpenFallsBackThroughBackendsAndReportsNone(t *testing.T) {
	resetRegistry()
	t.Cleanup(resetRegistry)
	hw := &fakeBackend{name: "hw", openErr: errors.New("device lost")}
	missing := &fakeBackend{name: "missing", probe: errors.New("library not found")}
	small := &fakeBackend{name: "small", maxW: 1280}
	sw := &fakeBackend{name: "sw"}
	Register(hw)
	Register(missing)
	Register(small)
	Register(sw)
	caps := Available(nil)
	if len(caps) != 3 || caps[0].API != "hw" || caps[2].API != "sw" {
		t.Fatalf("caps %+v", caps)
	}
	enc, err := Open(Config{Width: 1920, Height: 1080, FPS: 30, Kbps: 2000}, nil)
	if err != nil || enc.Info().API != "fake" || hw.opened != 1 || small.opened != 0 || sw.opened != 1 || missing.opened != 0 {
		t.Fatalf("open: %v hw=%d small=%d sw=%d", err, hw.opened, small.opened, sw.opened)
	}
	if _, err := Open(Config{Width: 1921, Height: 1080}, nil); err == nil {
		t.Fatal("odd width accepted")
	}

	resetRegistry()
	Register(&fakeBackend{name: "broken", openErr: errors.New("no")})
	if _, err := Open(Config{Width: 640, Height: 360}, nil); !errors.Is(err, ErrNoEncoder) {
		t.Fatalf("want ErrNoEncoder, got %v", err)
	}
	resetRegistry()
	if _, err := Open(Config{Width: 640, Height: 360}, nil); !errors.Is(err, ErrNoEncoder) {
		t.Fatalf("empty registry: %v", err)
	}
	Register(sw)
	Disabled = true
	defer func() { Disabled = false }()
	if len(Available(nil)) != 0 {
		t.Fatal("Disabled still lists encoders")
	}
}

// The OpenH264 structs must match the C layout measured with offsetof on the 2.5.0 headers.
func TestOpenH264StructLayout(t *testing.T) {
	if s := unsafe.Sizeof(oh264LayerBSInfo{}); s != 40 {
		t.Fatalf("SLayerBSInfo %d", s)
	}
	if s := unsafe.Sizeof(oh264FrameBSInfo{}); s != 5144 {
		t.Fatalf("SFrameBSInfo %d", s)
	}
	if s := unsafe.Sizeof(oh264SourcePicture{}); s != 72 {
		t.Fatalf("SSourcePicture %d", s)
	}
	if o := unsafe.Offsetof(oh264FrameBSInfo{}.frameType); o != 5128 {
		t.Fatalf("SFrameBSInfo.eFrameType at %d", o)
	}
	if o := unsafe.Offsetof(oh264SourcePicture{}.data); o != 24 {
		t.Fatalf("SSourcePicture.pData at %d", o)
	}
	buf := make([]byte, oh264ParamBufferSize)
	if err := oh264Params(buf, Config{Width: 1920, Height: 1080, FPS: 30, Kbps: 2500}, 16); err != nil {
		t.Fatal(err)
	}
	le := func(off int) uint32 {
		return uint32(buf[off]) | uint32(buf[off+1])<<8 | uint32(buf[off+2])<<16 | uint32(buf[off+3])<<24
	}
	if le(4) != 1920 || le(8) != 1080 || le(12) != 2_500_000 || le(32+20) != 66 || le(32+36) != 4 || buf[892] != 4 || buf[860] != 1 {
		t.Fatalf("params %v", buf[:64])
	}
}

func TestOpenH264CollectChecksLengths(t *testing.T) {
	nal := []byte{0, 0, 0, 1, 0x65, 0x88, 0, 0, 0, 1, 0x41, 0x9a}
	lens := []int32{6, 6}
	bs := &oh264FrameBSInfo{layerNum: 1, frameSize: 12}
	bs.layers[0] = oh264LayerBSInfo{nalCount: 2, nalLengths: unsafe.Pointer(&lens[0]), bsBuf: unsafe.Pointer(&nal[0])}
	out, err := oh264Collect(bs)
	if err != nil || !bytes.Equal(out, nal) {
		t.Fatalf("%x %v", out, err)
	}
	bs.frameSize = 13
	if _, err := oh264Collect(bs); err == nil {
		t.Fatal("size mismatch accepted")
	}
	bs.frameType = oh264FrameTypeSkip
	if out, err := oh264Collect(bs); out != nil || err != nil {
		t.Fatal("skipped frame produced output")
	}
}
