package video

import (
	"image"
	"runtime"
	"sync"
)

// RGBA → YUV 4:2:0 (BT.601 limited range, what H.264 encoders assume when the stream carries no
// colour description). Chroma is the average of each 2×2 block. Rows are split across cores; a
// 1920×1080 frame converts in a few milliseconds.

// EvenSize rounds a picture size down to even numbers (4:2:0 needs both).
func EvenSize(w, h int) (int, int) { return w &^ 1, h &^ 1 }

func rgbToY(r, g, b int32) uint8 { return uint8((66*r+129*g+25*b+128)>>8 + 16) }

func rgbToUV(r, g, b int32) (uint8, uint8) {
	u := (-38*r-74*g+112*b+128)>>8 + 128
	v := (112*r-94*g-18*b+128)>>8 + 128
	return uint8(u), uint8(v)
}

// I420 is a planar 4:2:0 picture with tightly packed planes.
type I420 struct {
	W, H    int
	Y, U, V []byte
}

// NewI420 allocates a picture; w and h must be even.
func NewI420(w, h int) *I420 {
	return &I420{W: w, H: h, Y: make([]byte, w*h), U: make([]byte, w*h/4), V: make([]byte, w*h/4)}
}

func bands(h int, f func(y0, y1 int)) {
	n := min(max(runtime.GOMAXPROCS(0)/2, 1), 4, max(h/128, 1))
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		// Bands start on even rows so a 2×2 chroma block never straddles two bands.
		y0, y1 := (h*i/n)&^1, (h*(i+1)/n)&^1
		if i == n-1 {
			y1 = h
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			f(y0, y1)
		}()
	}
	wg.Wait()
}

// FromRGBA converts the top-left W×H pixels of src (alpha ignored).
func (p *I420) FromRGBA(src *image.RGBA) {
	w, h := p.W, p.H
	cw := w / 2
	bands(h, func(y0, y1 int) {
		for y := y0; y < y1; y += 2 {
			r0 := src.Pix[y*src.Stride:]
			r1 := src.Pix[min(y+1, h-1)*src.Stride:]
			yo0, yo1 := y*w, min(y+1, h-1)*w
			co := (y / 2) * cw
			for x := 0; x < w; x += 2 {
				i := x * 4
				var rs, gs, bs int32
				for _, px := range [4][]byte{r0[i : i+4], r0[i+4 : i+8], r1[i : i+4], r1[i+4 : i+8]} {
					rs += int32(px[0])
					gs += int32(px[1])
					bs += int32(px[2])
				}
				p.Y[yo0+x] = rgbToY(int32(r0[i]), int32(r0[i+1]), int32(r0[i+2]))
				p.Y[yo0+x+1] = rgbToY(int32(r0[i+4]), int32(r0[i+5]), int32(r0[i+6]))
				p.Y[yo1+x] = rgbToY(int32(r1[i]), int32(r1[i+1]), int32(r1[i+2]))
				p.Y[yo1+x+1] = rgbToY(int32(r1[i+4]), int32(r1[i+5]), int32(r1[i+6]))
				p.U[co+x/2], p.V[co+x/2] = rgbToUV(rs/4, gs/4, bs/4)
			}
		}
	})
}

// NV12 is Y followed by interleaved UV; this is what Media Foundation, VAAPI and VideoToolbox
// prefer.
type NV12 struct {
	W, H int
	Y    []byte
	UV   []byte
}

func NewNV12(w, h int) *NV12 {
	return &NV12{W: w, H: h, Y: make([]byte, w*h), UV: make([]byte, w*h/2)}
}

// FromRGBA converts the top-left W×H pixels of src into planes with the given strides (0 = W).
func (p *NV12) FromRGBA(src *image.RGBA) { ToNV12(src, p.W, p.H, p.Y, p.W, p.UV, p.W) }

// ToNV12 writes the top-left w×h pixels of src into caller-owned planes (e.g. a locked hardware
// surface with its own pitch).
func ToNV12(src *image.RGBA, w, h int, yPlane []byte, yStride int, uv []byte, uvStride int) {
	bands(h, func(y0, y1 int) {
		for y := y0; y < y1; y += 2 {
			r0 := src.Pix[y*src.Stride:]
			r1 := src.Pix[min(y+1, h-1)*src.Stride:]
			yo0, yo1 := y*yStride, min(y+1, h-1)*yStride
			co := (y / 2) * uvStride
			for x := 0; x < w; x += 2 {
				i := x * 4
				var rs, gs, bs int32
				for _, px := range [4][]byte{r0[i : i+4], r0[i+4 : i+8], r1[i : i+4], r1[i+4 : i+8]} {
					rs += int32(px[0])
					gs += int32(px[1])
					bs += int32(px[2])
				}
				yPlane[yo0+x] = rgbToY(int32(r0[i]), int32(r0[i+1]), int32(r0[i+2]))
				yPlane[yo0+x+1] = rgbToY(int32(r0[i+4]), int32(r0[i+5]), int32(r0[i+6]))
				yPlane[yo1+x] = rgbToY(int32(r1[i]), int32(r1[i+1]), int32(r1[i+2]))
				yPlane[yo1+x+1] = rgbToY(int32(r1[i+4]), int32(r1[i+5]), int32(r1[i+6]))
				uv[co+x], uv[co+x+1] = rgbToUV(rs/4, gs/4, bs/4)
			}
		}
	})
}
