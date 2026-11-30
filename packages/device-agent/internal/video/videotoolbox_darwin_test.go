//go:build darwin

package video

import (
	"image"
	"os"
	"testing"
	"time"
)

// Encodes synthetic frames with the real VideoToolbox (no screen capture involved). VT_OUT, when
// set, receives the Annex-B stream for an independent decoder.
func TestVideoToolboxEncodesAStream(t *testing.T) {
	for _, b := range []vtBackend{{hardware: true}, {hardware: false}} {
		t.Run(b.Name(), func(t *testing.T) {
			capability, err := b.Probe()
			if err != nil {
				t.Skipf("%s unavailable: %v", b.Name(), err)
			}
			const w, h = 1280, 720
			enc, err := b.Open(Config{Width: w, Height: h, FPS: 30, Kbps: 2500})
			if err != nil {
				t.Fatal(err)
			}
			defer enc.Close()
			t.Logf("%+v, encoder %+v", capability, enc.Info())
			p := NewPacketizer(enc, w, h, 0)
			img := image.NewRGBA(image.Rect(0, 0, w, h))
			start := time.Now()
			var out []byte
			var sizes []int
			keyAfterRequest := false
			var total time.Duration
			produced := 0
			for i := 0; i < 90; i++ {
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
					// Low-latency rate control drops frames to hold the bitrate.
					sizes = append(sizes, 0)
					continue
				}
				if i >= 60 && i <= 63 && pkt.Keyframe {
					keyAfterRequest = true
				}
				produced++
				total += pkt.Encode
				if i == 0 || (i >= 60 && i <= 63 && pkt.Keyframe) {
					if !pkt.Keyframe || pkt.CodecString == "" {
						t.Fatalf("frame %d is not a keyframe with config", i)
					}
					nals := SplitAnnexB(pkt.Data)
					info, err := ParseSPS(nals[0])
					if err != nil || info.Width != w || info.Height != h || NALType(nals[1]) != NALPPS {
						t.Fatalf("keyframe SPS %+v %v", info, err)
					}
					t.Logf("frame %d: keyframe %d bytes %s", i, len(pkt.Data), pkt.CodecString)
				}
				sizes = append(sizes, len(pkt.Data))
				out = append(out, pkt.Data...)
			}
			kbps := func(a, b int) int {
				t := 0
				for _, n := range sizes[a:b] {
					t += n
				}
				return t * 8 * 30 / (b - a) / 1000
			}
			before, after := kbps(15, 45), kbps(50, 60)
			t.Logf("%d of 90 frames encoded; %d kbit/s at a 2500 target, %d kbit/s at 800; %.1f ms/frame",
				produced, before, after, float64(total.Microseconds())/1000/float64(produced))
			if produced < 45 {
				t.Fatalf("only %d of 90 frames encoded", produced)
			}
			if after >= before*7/10 {
				t.Fatal("SetRate had no effect")
			}
			if !keyAfterRequest {
				t.Fatal("no keyframe within 3 frames of the request")
			}
			if path := os.Getenv("VT_OUT"); path != "" {
				_ = os.WriteFile(path+"."+b.Name()+".h264", out, 0o644)
			}
		})
	}
}
