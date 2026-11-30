package windows

import (
	"image"
	"image/color"
	"testing"
)

func bgraPicture(w, h, pitch int, at func(x, y int) [4]byte) []byte {
	b := make([]byte, pitch*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			p := at(x, y)
			copy(b[y*pitch+x*4:], p[:])
		}
	}
	return b
}

func TestScaleBGRAToRGBASameSizeHonoursPitch(t *testing.T) {
	src := bgraPicture(3, 2, 16, func(x, y int) [4]byte { return [4]byte{byte(x), byte(y), 200, 0} })
	dst := image.NewRGBA(image.Rect(0, 0, 3, 2))
	ScaleBGRAToRGBA(dst, src, 3, 2, 16)
	if got := dst.RGBAAt(2, 1); got != (color.RGBA{200, 1, 2, 255}) {
		t.Fatalf("pixel 2,1 = %v", got)
	}
}

func TestScaleBGRAToRGBAHalfSizeAveragesBlocks(t *testing.T) {
	// 4×2 source: left 2×2 block black/white checker, right block solid red.
	src := bgraPicture(4, 2, 16, func(x, y int) [4]byte {
		if x < 2 {
			if (x+y)%2 == 0 {
				return [4]byte{255, 255, 255, 0}
			}
			return [4]byte{0, 0, 0, 0}
		}
		return [4]byte{0, 0, 255, 0}
	})
	dst := image.NewRGBA(image.Rect(0, 0, 2, 1))
	ScaleBGRAToRGBA(dst, src, 4, 2, 16)
	grey, red := dst.RGBAAt(0, 0), dst.RGBAAt(1, 0)
	if grey.R < 126 || grey.R > 129 || grey.A != 255 {
		t.Fatalf("checker block → %v, want mid grey", grey)
	}
	if red != (color.RGBA{255, 0, 0, 255}) {
		t.Fatalf("red block → %v", red)
	}
}

func TestColorCursorUsesAlphaOrMask(t *testing.T) {
	// Premultiplied half-transparent white, and a fully transparent pixel.
	bgra := []byte{128, 128, 128, 128, 0, 0, 0, 0}
	img := ColorCursorToRGBA(bgra, nil, 2, 1)
	if p := img.RGBAAt(0, 0); p.A != 128 || p.R < 254 {
		t.Fatalf("un-premultiply: %v", p)
	}
	if p := img.RGBAAt(1, 0); p.A != 0 {
		t.Fatalf("transparent: %v", p)
	}
	// No alpha at all: the AND mask decides (white = transparent).
	noAlpha := []byte{0, 0, 255, 0, 0, 255, 0, 0}
	mask := []byte{0, 0, 0, 0, 255, 255, 255, 0}
	img = ColorCursorToRGBA(noAlpha, mask, 2, 1)
	if p := img.RGBAAt(0, 0); p != (color.RGBA{255, 0, 0, 255}) {
		t.Fatalf("masked opaque: %v", p)
	}
	if p := img.RGBAAt(1, 0); p.A != 0 {
		t.Fatalf("masked transparent: %v", p)
	}
}

func TestMonoCursorMasks(t *testing.T) {
	// 3×1 cursor: black, white, inverted; then a 3×1 transparent row below to check the outline.
	w, h := 3, 2
	and := []bool{false, false, true, true, true, true}
	xor := []bool{false, true, true, false, false, false}
	mask := make([]byte, w*h*2*4)
	for i := 0; i < w*h; i++ {
		if and[i] {
			mask[i*4] = 255
		}
		if xor[i] {
			mask[(w*h+i)*4] = 255
		}
	}
	img := MonoCursorToRGBA(mask, w, h)
	if p := img.RGBAAt(0, 0); p != (color.RGBA{0, 0, 0, 255}) {
		t.Fatalf("black: %v", p)
	}
	if p := img.RGBAAt(1, 0); p != (color.RGBA{255, 255, 255, 255}) {
		t.Fatalf("white: %v", p)
	}
	if p := img.RGBAAt(2, 0); p != (color.RGBA{0, 0, 0, 255}) {
		t.Fatalf("inverted pixel: %v", p)
	}
	if p := img.RGBAAt(2, 1); p != (color.RGBA{255, 255, 255, 255}) {
		t.Fatalf("outline below the inverted pixel: %v", p)
	}
	if p := img.RGBAAt(0, 1); p.A != 0 {
		t.Fatalf("transparent far from inverted pixels: %v", p)
	}
}

func TestWheelAccumulatorKeepsRemainders(t *testing.T) {
	var a WheelAccumulator
	total := int32(0)
	for i := 0; i < 100; i++ {
		total += a.Add(0.5) // slow trackpad: half a pixel per event
	}
	if total != 60 { // 50 px × 1.2 units/px
		t.Fatalf("50 px gave %d units", total)
	}
	if got := a.Add(-100); got != -120 {
		t.Fatalf("one notch up: %d", got)
	}
	if got := a.Add(10_000); got != maxWheelUnits {
		t.Fatalf("clamp: %d", got)
	}
}

func TestDIBRoundTrip(t *testing.T) {
	src := image.NewRGBA(image.Rect(0, 0, 3, 2))
	src.SetRGBA(0, 0, color.RGBA{255, 0, 0, 255})
	src.SetRGBA(2, 1, color.RGBA{0, 0, 255, 255})
	src.SetRGBA(1, 1, color.RGBA{0, 128, 0, 255})
	dib := RGBAToDIB(src)
	got, err := DIBToRGBA(dib)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []image.Point{{0, 0}, {2, 1}, {1, 1}, {1, 0}} {
		if got.RGBAAt(p.X, p.Y) != src.RGBAAt(p.X, p.Y) {
			t.Fatalf("%v: %v != %v", p, got.RGBAAt(p.X, p.Y), src.RGBAAt(p.X, p.Y))
		}
	}
	// A 24-bit top-down DIB with row padding.
	d24 := make([]byte, 40+8)
	d24[0] = 40
	d24[4] = 2
	d24[8], d24[9], d24[10], d24[11] = 0xff, 0xff, 0xff, 0xff // height -1
	d24[12], d24[14] = 1, 24
	copy(d24[40:], []byte{0, 0, 255, 0, 255, 0})
	img, err := DIBToRGBA(d24)
	if err != nil || img.RGBAAt(0, 0) != (color.RGBA{255, 0, 0, 255}) || img.RGBAAt(1, 0) != (color.RGBA{0, 255, 0, 255}) {
		t.Fatalf("24-bit: %v %v", img, err)
	}
	if _, err := DIBToRGBA(d24[:44]); err == nil {
		t.Fatal("truncated DIB accepted")
	}
}
