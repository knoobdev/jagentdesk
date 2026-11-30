package control

import (
	"bytes"
	"image"
	"math/rand"
	"testing"

	"golang.org/x/image/draw"
)

// A 1600×1000 desktop of text-like noise, the Xvfb test's size.
func benchDesktop() *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, 1600, 1000))
	r := rand.New(rand.NewSource(1))
	for y := 0; y < 1000; y++ {
		for x := 0; x < 1600; x++ {
			i := img.PixOffset(x, y)
			v := uint8(255)
			if (y/14)%2 == 0 && r.Intn(3) == 0 {
				v = 0
			}
			img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = v, v, v, 255
		}
	}
	return img
}

func BenchmarkLiveScale1280(b *testing.B) {
	src := benchDesktop()
	dst := image.NewRGBA(image.Rect(0, 0, 1280, 800))
	for i := 0; i < b.N; i++ {
		draw.ApproxBiLinear.Scale(dst, dst.Rect, src, src.Rect, draw.Src, nil)
	}
}

func BenchmarkLiveScaleBands1280(b *testing.B) {
	src := benchDesktop()
	dst := image.NewRGBA(image.Rect(0, 0, 1280, 800))
	for i := 0; i < b.N; i++ {
		scaleBands(dst, src)
	}
}

func BenchmarkLiveEncode1280q60(b *testing.B) {
	src := benchDesktop()
	dst := image.NewRGBA(image.Rect(0, 0, 1280, 800))
	draw.ApproxBiLinear.Scale(dst, dst.Rect, src, src.Rect, draw.Src, nil)
	var buf bytes.Buffer
	for i := 0; i < b.N; i++ {
		_, _ = EncodeJPEG(dst, 60, &buf)
	}
}

func BenchmarkLivePixelSum(b *testing.B) {
	dst := image.NewRGBA(image.Rect(0, 0, 1280, 800))
	for i := 0; i < b.N; i++ {
		_ = PixelSum(dst)
	}
}
