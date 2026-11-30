package windows

import (
	"encoding/binary"
	"errors"
	"image"
	"math"
	"runtime"
	"sync"
)

// OS-free parts of DXGI capture, the pointer, wheel scrolling and the clipboard (ADR-0076), kept
// here so they are tested on any OS.

// ScaleBGRAToRGBA writes a sw×sh BGRA picture (rows `pitch` bytes apart, as a mapped DXGI
// staging texture has them) into dst, scaling bilinearly when the sizes differ. At exactly half
// size the taps fall between source pixels, so it is a 2×2 box filter (4K → 1080p). Opaque output.
func ScaleBGRAToRGBA(dst *image.RGBA, src []byte, sw, sh, pitch int) {
	dw, dh := dst.Rect.Dx(), dst.Rect.Dy()
	if dw <= 0 || dh <= 0 || sw <= 0 || sh <= 0 {
		return
	}
	rows(dh, func(y0, y1 int) {
		if dw == sw && dh == sh {
			for y := y0; y < y1; y++ {
				BGRAToRGBA(dst.Pix[y*dst.Stride:y*dst.Stride+dw*4], src[y*pitch:y*pitch+sw*4])
			}
			return
		}
		// 16.16 fixed point; sample at pixel centres.
		fx := float64(sw) / float64(dw)
		fy := float64(sh) / float64(dh)
		for y := y0; y < y1; y++ {
			syf := math.Max((float64(y)+0.5)*fy-0.5, 0)
			sy := min(int(syf), sh-1)
			sy1 := min(sy+1, sh-1)
			wy := uint32((syf - float64(sy)) * 256)
			r0 := src[sy*pitch:]
			r1 := src[sy1*pitch:]
			out := dst.Pix[y*dst.Stride:]
			for x := 0; x < dw; x++ {
				sxf := math.Max((float64(x)+0.5)*fx-0.5, 0)
				sx := min(int(sxf), sw-1)
				sx1 := min(sx+1, sw-1)
				wx := uint32((sxf - float64(sx)) * 256)
				a, b, c, d := sx*4, sx1*4, sx*4, sx1*4
				for ch := 0; ch < 3; ch++ {
					top := uint32(r0[a+ch])*(256-wx) + uint32(r0[b+ch])*wx
					bot := uint32(r1[c+ch])*(256-wx) + uint32(r1[d+ch])*wx
					v := (top*(256-wy) + bot*wy + 32768) >> 16
					out[x*4+2-ch] = byte(v)
				}
				out[x*4+3] = 0xff
			}
		}
	})
}

func rows(h int, f func(y0, y1 int)) {
	n := min(max(runtime.GOMAXPROCS(0)/2, 1), 4, max(h/64, 1))
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		y0, y1 := h*i/n, h*(i+1)/n
		wg.Add(1)
		go func() {
			defer wg.Done()
			f(y0, y1)
		}()
	}
	wg.Wait()
}

// ColorCursorToRGBA turns a 32-bit cursor bitmap (top-down BGRA from GetDIBits) into straight
// alpha RGBA. Cursors with an alpha channel use it (un-premultiplied when the colours say it is
// premultiplied); older ones have alpha 0 everywhere and take transparency from the AND mask
// (andMask: 32-bit rows of the mask bitmap, white = transparent; nil = opaque).
func ColorCursorToRGBA(bgra, andMask []byte, w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	n := w * h * 4
	if len(bgra) < n {
		return img
	}
	hasAlpha, premultiplied := false, true
	for i := 0; i < n; i += 4 {
		a := bgra[i+3]
		if a != 0 {
			hasAlpha = true
		}
		if bgra[i] > a || bgra[i+1] > a || bgra[i+2] > a {
			premultiplied = false
		}
	}
	for i := 0; i < n; i += 4 {
		b, g, r, a := bgra[i], bgra[i+1], bgra[i+2], bgra[i+3]
		if !hasAlpha {
			a = 0xff
			if len(andMask) >= n && andMask[i] != 0 {
				a = 0
			}
		} else if premultiplied && a != 0 && a != 0xff {
			r, g, b = byte(int(r)*255/int(a)), byte(int(g)*255/int(a)), byte(int(b)*255/int(a))
		}
		if a == 0 {
			r, g, b = 0, 0, 0
		}
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = r, g, b, a
	}
	return img
}

// MonoCursorToRGBA turns a monochrome cursor into RGBA. mask is the 32-bit top-down mask bitmap
// of height 2h: the AND mask above the XOR mask (non-zero = 1). AND 0/XOR 0 is black, AND 0/XOR
// 1 white, AND 1/XOR 0 transparent, AND 1/XOR 1 "invert the screen", which an image cannot do: it
// becomes black with a white outline so it shows on light and dark backgrounds (the I-beam).
func MonoCursorToRGBA(mask []byte, w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	if len(mask) < w*h*2*4 {
		return img
	}
	bit := func(row, x int) bool { return mask[(row*w+x)*4] != 0 }
	invert := make([]bool, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			and, xor := bit(y, x), bit(y+h, x)
			o := (y*w + x) * 4
			switch {
			case !and && !xor:
				img.Pix[o+3] = 0xff
			case !and && xor:
				img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3] = 0xff, 0xff, 0xff, 0xff
			case and && xor:
				invert[y*w+x] = true
				img.Pix[o+3] = 0xff
			}
		}
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			o := (y*w + x) * 4
			if img.Pix[o+3] != 0 {
				continue
			}
			near := false
			for dy := -1; dy <= 1 && !near; dy++ {
				for dx := -1; dx <= 1; dx++ {
					nx, ny := x+dx, y+dy
					if nx >= 0 && ny >= 0 && nx < w && ny < h && invert[ny*w+nx] {
						near = true
						break
					}
				}
			}
			if near {
				img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3] = 0xff, 0xff, 0xff, 0xff
			}
		}
	}
	return img
}

// WheelPerPixel converts smooth-scroll pixels to WHEEL_DELTA units: one notch (120) scrolls
// about three lines, roughly 100 px in most Windows apps.
const WheelPerPixel = 120.0 / 100.0

// maxWheelUnits bounds one SendInput wheel event (10 notches).
const maxWheelUnits = 1200

// WheelAccumulator turns fractional pixel deltas into whole wheel units and keeps the remainder,
// so slow trackpad motion still scrolls instead of rounding to zero every time.
type WheelAccumulator struct{ rem float64 }

// Add returns the wheel units to send now for px pixels.
func (a *WheelAccumulator) Add(px float64) int32 {
	a.rem += px * WheelPerPixel
	// The epsilon keeps 0.6 + 0.6 + … from landing a hair under a whole unit.
	units := math.Trunc(a.rem + math.Copysign(1e-9, a.rem))
	units = max(-maxWheelUnits, min(maxWheelUnits, units))
	a.rem -= units
	if math.Abs(a.rem) > maxWheelUnits {
		a.rem = 0
	}
	return int32(units)
}

// DIBToRGBA decodes a packed CF_DIB (BITMAPINFOHEADER, optional masks/palette, pixels) of 24 or
// 32 bits per pixel into an image. Bottom-up and top-down DIBs are both handled.
func DIBToRGBA(dib []byte) (*image.RGBA, error) {
	if len(dib) < 40 {
		return nil, errors.New("DIB too short")
	}
	hdrSize := int(binary.LittleEndian.Uint32(dib[0:]))
	w := int(int32(binary.LittleEndian.Uint32(dib[4:])))
	hRaw := int(int32(binary.LittleEndian.Uint32(dib[8:])))
	bpp := int(binary.LittleEndian.Uint16(dib[14:]))
	comp := binary.LittleEndian.Uint32(dib[16:])
	clrUsed := int(binary.LittleEndian.Uint32(dib[32:]))
	if hdrSize < 40 || w <= 0 || hRaw == 0 || w > 16384 || (bpp != 24 && bpp != 32) {
		return nil, errors.New("unsupported DIB")
	}
	const biRGB, biBitfields = 0, 3
	if comp != biRGB && comp != biBitfields {
		return nil, errors.New("compressed DIB")
	}
	off := hdrSize
	if comp == biBitfields && hdrSize == 40 {
		off += 12
	}
	off += clrUsed * 4
	h := hRaw
	topDown := h < 0
	if topDown {
		h = -h
	}
	if h > 16384 {
		return nil, errors.New("DIB too tall")
	}
	stride := (w*bpp/8 + 3) &^ 3
	if len(dib) < off+stride*h {
		return nil, errors.New("DIB truncated")
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	alpha := false
	if bpp == 32 {
		for y := 0; y < h; y++ {
			row := dib[off+y*stride:]
			for x := 0; x < w; x++ {
				if row[x*4+3] != 0 {
					alpha = true
				}
			}
		}
	}
	for y := 0; y < h; y++ {
		sy := y
		if !topDown {
			sy = h - 1 - y
		}
		row := dib[off+sy*stride:]
		out := img.Pix[y*img.Stride:]
		for x := 0; x < w; x++ {
			i := x * (bpp / 8)
			out[x*4], out[x*4+1], out[x*4+2] = row[i+2], row[i+1], row[i]
			out[x*4+3] = 0xff
			if bpp == 32 && alpha {
				out[x*4+3] = row[i+3]
			}
		}
	}
	return img, nil
}

// RGBAToDIB encodes an image as a packed 32-bit bottom-up CF_DIB (BI_RGB) that every Windows app
// pastes.
func RGBAToDIB(img image.Image) []byte {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	out := make([]byte, 40+w*h*4)
	binary.LittleEndian.PutUint32(out[0:], 40)
	binary.LittleEndian.PutUint32(out[4:], uint32(int32(w)))
	binary.LittleEndian.PutUint32(out[8:], uint32(int32(h)))
	binary.LittleEndian.PutUint16(out[12:], 1)
	binary.LittleEndian.PutUint16(out[14:], 32)
	binary.LittleEndian.PutUint32(out[20:], uint32(w*h*4))
	for y := 0; y < h; y++ {
		row := out[40+(h-1-y)*w*4:]
		for x := 0; x < w; x++ {
			r, g, bl, a := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			// image.Color is premultiplied; a DIB is read as straight colour.
			if a != 0 && a != 0xffff {
				r, g, bl = r*0xffff/a, g*0xffff/a, bl*0xffff/a
			}
			row[x*4], row[x*4+1], row[x*4+2], row[x*4+3] = byte(bl>>8), byte(g>>8), byte(r>>8), byte(a>>8)
		}
	}
	return out
}
