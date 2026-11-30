//go:build linux

package video

import (
	"image"
	"os"
	"testing"
	"time"
)

// Runs against a real Cisco OpenH264 binary when one is installed (the Docker video test downloads
// it inside the container); skipped otherwise. OPENH264_OUT, when set, receives the Annex-B stream
// so the harness can check it with an independent decoder.
func TestOpenH264EncodesADecodableStream(t *testing.T) {
	b := openH264Backend{}
	capability, err := b.Probe()
	if err != nil {
		t.Skipf("OpenH264 not installed: %v", err)
	}
	t.Logf("OpenH264 %d.%d.%d from %s", oh264.version[0], oh264.version[1], oh264.version[2], oh264.path)
	if capability.API != "openh264" || capability.Hardware {
		t.Fatalf("capability %+v", capability)
	}
	const w, h = 1280, 720
	enc, err := b.Open(Config{Width: w, Height: h, FPS: 30, Kbps: 2500})
	if err != nil {
		t.Fatal(err)
	}
	defer enc.Close()
	p := NewPacketizer(enc, w, h, 0)
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	var out []byte
	start := time.Now()
	var sizes []int
	var encodeTotal time.Duration
	skipped, unrequested := 0, 0
	keyframes := map[int]bool{}
	const frames = 90
	for i := 0; i < frames; i++ {
		// A bar sweeping over a gradient, like a scrolling window: every frame changes.
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				o := y*img.Stride + x*4
				v := byte((x + y + i*8) & 0xff)
				if (x+i*16)%w < 120 {
					v = 255 - v
				}
				img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3] = v, byte(y), byte(x), 255
			}
		}
		if i == 45 {
			// Half the bitrate in the middle: the next frames must get smaller.
			if err := enc.SetRate(800, 30); err != nil {
				t.Fatal(err)
			}
		}
		if i == 60 {
			p.RequestKeyframe()
		}
		pkt, ok, err := p.Encode(img, start.Add(time.Duration(i)*time.Second/30))
		if err != nil {
			t.Fatalf("frame %d: %v", i, err)
		}
		if !ok {
			// Rate control skipped this frame; a forced keyframe is retried on the next one.
			skipped++
			sizes = append(sizes, 0)
			continue
		}
		encodeTotal += pkt.Encode
		if pkt.Keyframe {
			keyframes[i] = true
		}
		if i == 0 || (i >= 60 && i <= 62 && pkt.Keyframe) {
			if !pkt.Keyframe || pkt.CodecString == "" || pkt.AvcC == "" {
				t.Fatalf("frame %d should be a keyframe with config: %+v", i, pkt.Keyframe)
			}
			nals := SplitAnnexB(pkt.Data)
			if NALType(nals[0]) != NALSPS || NALType(nals[1]) != NALPPS {
				t.Fatalf("keyframe starts with NAL types %d,%d", NALType(nals[0]), NALType(nals[1]))
			}
			info, err := ParseSPS(nals[0])
			if err != nil || info.Width != w || info.Height != h {
				t.Fatalf("SPS %+v %v", info, err)
			}
			t.Logf("frame %d: keyframe %d bytes, %s", i, len(pkt.Data), pkt.CodecString)
		} else if pkt.Keyframe {
			// OpenH264's screen-content rate control sometimes inserts an IDR of its own; the
			// packetizer still puts SPS/PPS in front of it. More than one in 3 s would be a burst
			// problem on slow links.
			// At 0.8 Mbit/s this content (every pixel changes every frame) starves the encoder: it
			// skips frames and refreshes with an IDR now and then. At a bitrate the content fits
			// in, an IDR nobody asked for is a bug.
			unrequested++
			t.Logf("frame %d: IDR chosen by the encoder (%d bytes)", i, len(pkt.Data))
			if i < 45 {
				t.Fatalf("frame %d: unrequested keyframe at 2.5 Mbit/s", i)
			}
		}
		sizes = append(sizes, len(pkt.Data))
		out = append(out, pkt.Data...)
	}
	// Bytes per second actually produced (skips included) before and after the bitrate change.
	kbps := func(a, b int) int {
		s := 0
		for _, n := range sizes[a:b] {
			s += n
		}
		return s * 8 * 30 / (b - a) / 1000
	}
	before, after := kbps(15, 45), kbps(50, 60)
	t.Logf("%d kbit/s at a 2500 target, %d kbit/s at an 800 target; %d of %d frames skipped, %d encoder IDRs; encode %.1f ms/frame",
		before, after, skipped, frames, unrequested, float64(encodeTotal.Microseconds())/1000/float64(frames-skipped))
	if after >= before*6/10 {
		t.Fatalf("SetRate had no effect: %d → %d kbit/s", before, after)
	}
	if skipped > frames/2 {
		t.Fatalf("%d of %d frames skipped", skipped, frames)
	}
	if !keyframes[0] || !(keyframes[60] || keyframes[61] || keyframes[62]) {
		t.Fatalf("keyframes at %v", keyframes)
	}
	if path := os.Getenv("OPENH264_OUT"); path != "" {
		if err := os.WriteFile(path, out, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
