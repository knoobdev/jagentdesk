//go:build windows

package windows

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/png"
	"runtime"
	"strconv"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"

	"jagentdesk/device-agent/internal/platform"
)

// Pointer, clipboard and smooth scrolling for the remote-desktop live view (ADR-0076 §2).

var (
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	pGetCursorInfo              = user32.NewProc("GetCursorInfo")
	pGetIconInfo                = user32.NewProc("GetIconInfo")
	pGetObjectW                 = gdi32.NewProc("GetObjectW")
	pGetDIBits                  = gdi32.NewProc("GetDIBits")
	pOpenClipboard              = user32.NewProc("OpenClipboard")
	pCloseClipboard             = user32.NewProc("CloseClipboard")
	pEmptyClipboard             = user32.NewProc("EmptyClipboard")
	pGetClipboardData           = user32.NewProc("GetClipboardData")
	pSetClipboardData           = user32.NewProc("SetClipboardData")
	pIsClipboardFormatAvailable = user32.NewProc("IsClipboardFormatAvailable")
	pGetClipboardSequenceNumber = user32.NewProc("GetClipboardSequenceNumber")
	pGlobalAlloc                = kernel32.NewProc("GlobalAlloc")
	pGlobalFree                 = kernel32.NewProc("GlobalFree")
	pGlobalLock                 = kernel32.NewProc("GlobalLock")
	pGlobalUnlock               = kernel32.NewProc("GlobalUnlock")
	pGlobalSize                 = kernel32.NewProc("GlobalSize")
)

type point struct{ X, Y int32 }

type cursorInfo struct {
	Size   uint32
	Flags  uint32
	Cursor uintptr
	Pos    point
}

type iconInfo struct {
	IsIcon     int32
	HotX, HotY uint32
	Mask       uintptr
	Color      uintptr
}

type bitmap struct {
	Type, Width, Height, WidthBytes int32
	Planes, BitsPixel               uint16
	Bits                            uintptr
}

const cursorShowing = 1

// Cursor reports the pointer; the image only when asked (GetIconInfo + GetDIBits).
func (w *Win) Cursor(_ context.Context, withImage bool) (platform.Cursor, error) {
	ci := cursorInfo{Size: uint32(unsafe.Sizeof(cursorInfo{}))}
	if r, _, err := pGetCursorInfo.Call(uintptr(unsafe.Pointer(&ci))); r == 0 {
		return platform.Cursor{}, fmt.Errorf("windows: GetCursorInfo: %v", err)
	}
	c := platform.Cursor{X: int(ci.Pos.X), Y: int(ci.Pos.Y), Visible: ci.Flags&cursorShowing != 0 && ci.Cursor != 0,
		Shape: strconv.FormatUint(uint64(ci.Cursor), 16)}
	if !withImage || ci.Cursor == 0 {
		return c, nil
	}
	var ii iconInfo
	if r, _, err := pGetIconInfo.Call(ci.Cursor, uintptr(unsafe.Pointer(&ii))); r == 0 {
		return c, fmt.Errorf("windows: GetIconInfo: %v", err)
	}
	if ii.Mask != 0 {
		defer pDeleteObject.Call(ii.Mask)
	}
	if ii.Color != 0 {
		defer pDeleteObject.Call(ii.Color)
	}
	c.HotX, c.HotY = int(ii.HotX), int(ii.HotY)
	if ii.Color != 0 {
		var bm bitmap
		pGetObjectW.Call(ii.Color, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm)))
		cw, ch := int(bm.Width), int(bm.Height)
		color, err := dibits(ii.Color, cw, ch)
		if err != nil {
			return c, err
		}
		var mask []byte
		if ii.Mask != 0 {
			mask, _ = dibits(ii.Mask, cw, ch)
		}
		c.Image = ColorCursorToRGBA(color, mask, cw, ch)
		return c, nil
	}
	var bm bitmap
	pGetObjectW.Call(ii.Mask, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm)))
	mw, mh := int(bm.Width), int(bm.Height)
	mask, err := dibits(ii.Mask, mw, mh)
	if err != nil {
		return c, err
	}
	c.Image = MonoCursorToRGBA(mask, mw, mh/2)
	return c, nil
}

// dibits reads a bitmap as 32-bit top-down BGRA.
func dibits(hbm uintptr, w, h int) ([]byte, error) {
	if w <= 0 || h <= 0 || w > 1024 || h > 2048 {
		return nil, errors.New("windows: odd cursor size")
	}
	screen, _, _ := pGetDC.Call(0)
	if screen == 0 {
		return nil, errors.New("windows: no screen DC")
	}
	defer pReleaseDC.Call(0, screen)
	bi := bitmapInfoHeader{Size: uint32(unsafe.Sizeof(bitmapInfoHeader{})), Width: int32(w), Height: -int32(h), Planes: 1, BitCount: 32}
	// BITMAPINFO with room for the colour table GetDIBits may write for a 1-bit source.
	var info struct {
		Header bitmapInfoHeader
		Colors [256]uint32
	}
	info.Header = bi
	out := make([]byte, w*h*4)
	const dibRGBColors = 0
	if r, _, _ := pGetDIBits.Call(screen, hbm, 0, uintptr(h), uintptr(unsafe.Pointer(&out[0])), uintptr(unsafe.Pointer(&info)), dibRGBColors); r == 0 {
		return nil, errors.New("windows: GetDIBits failed")
	}
	return out, nil
}

// ScrollPixels implements platform.PixelScroller: smooth deltas become WHEEL_DELTA fractions
// (Windows apps scroll by mouseData/120 notches, so 40 is a third of a notch).
func (w *Win) ScrollPixels(_ context.Context, dx, dy float64) error {
	w.wheelMu.Lock()
	uy := w.wheelY.Add(dy)
	ux := w.wheelX.Add(dx)
	w.wheelMu.Unlock()
	var ins []input
	if uy != 0 {
		ins = append(ins, mouse(mouseInput{Flags: mWheel, MouseData: uint32(-uy)}))
	}
	if ux != 0 {
		ins = append(ins, mouse(mouseInput{Flags: mHWheel, MouseData: uint32(ux)}))
	}
	return send(ins)
}

// ---------------------------------------------------------------- clipboard

const (
	cfDIB         = 8
	cfUnicodeText = 13
	gmemMoveable  = 0x0002
)

// withClipboard opens the clipboard on a locked thread; another app may hold it for a moment, so
// it retries for about half a second.
func withClipboard(f func() error) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	var opened bool
	for i := 0; i < 25; i++ {
		if r, _, _ := pOpenClipboard.Call(0); r != 0 {
			opened = true
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !opened {
		return errors.New("windows: the clipboard is busy")
	}
	defer pCloseClipboard.Call()
	return f()
}

func (w *Win) ReadText(context.Context) (string, error) {
	var text string
	err := withClipboard(func() error {
		if r, _, _ := pIsClipboardFormatAvailable.Call(cfUnicodeText); r == 0 {
			return nil
		}
		h, _, _ := pGetClipboardData.Call(cfUnicodeText)
		if h == 0 {
			return nil
		}
		p := globalLock(h)
		if p == nil {
			return errors.New("windows: GlobalLock failed")
		}
		defer pGlobalUnlock.Call(h)
		size, _, _ := pGlobalSize.Call(h)
		units := unsafe.Slice((*uint16)(p), size/2)
		n := 0
		for n < len(units) && units[n] != 0 {
			n++
		}
		text = string(utf16.Decode(units[:n]))
		return nil
	})
	return text, err
}

// globalLock returns the memory of a global handle. It belongs to Windows (not the Go heap), so
// the uintptr result is reinterpreted without a direct conversion.
func globalLock(h uintptr) unsafe.Pointer {
	r, _, _ := pGlobalLock.Call(h)
	return *(*unsafe.Pointer)(unsafe.Pointer(&r))
}

// setClipboard replaces the clipboard with one format. On success Windows owns the memory.
func setClipboard(format uintptr, data []byte) error {
	return withClipboard(func() error {
		pEmptyClipboard.Call()
		h, _, _ := pGlobalAlloc.Call(gmemMoveable, uintptr(len(data)))
		if h == 0 {
			return errors.New("windows: GlobalAlloc failed")
		}
		p := globalLock(h)
		if p == nil {
			pGlobalFree.Call(h)
			return errors.New("windows: GlobalLock failed")
		}
		copy(unsafe.Slice((*byte)(p), len(data)), data)
		pGlobalUnlock.Call(h)
		if r, _, err := pSetClipboardData.Call(format, h); r == 0 {
			pGlobalFree.Call(h)
			return fmt.Errorf("windows: SetClipboardData: %v", err)
		}
		return nil
	})
}

func (w *Win) WriteText(_ context.Context, text string) error {
	units := append(utf16.Encode([]rune(text)), 0)
	return setClipboard(cfUnicodeText, unsafe.Slice((*byte)(unsafe.Pointer(&units[0])), len(units)*2))
}

// ChangeCount is GetClipboardSequenceNumber: it changes on every clipboard update in this session.
func (w *Win) ChangeCount(context.Context) (uint64, bool, error) {
	n, _, _ := pGetClipboardSequenceNumber.Call()
	return uint64(n), n != 0, nil
}

// ReadImagePNG returns the clipboard's CF_DIB as PNG (nil when it holds no image).
func (w *Win) ReadImagePNG(context.Context) ([]byte, error) {
	var dib []byte
	err := withClipboard(func() error {
		if r, _, _ := pIsClipboardFormatAvailable.Call(cfDIB); r == 0 {
			return nil
		}
		h, _, _ := pGetClipboardData.Call(cfDIB)
		if h == 0 {
			return nil
		}
		p := globalLock(h)
		if p == nil {
			return errors.New("windows: GlobalLock failed")
		}
		defer pGlobalUnlock.Call(h)
		size, _, _ := pGlobalSize.Call(h)
		dib = append([]byte(nil), unsafe.Slice((*byte)(p), size)...)
		return nil
	})
	if err != nil || dib == nil {
		return nil, err
	}
	img, err := DIBToRGBA(dib)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// WriteImagePNG puts a PNG on the clipboard as CF_DIB.
func (w *Win) WriteImagePNG(_ context.Context, data []byte) error {
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return fmt.Errorf("windows: clipboard image: %w", err)
	}
	return setClipboard(cfDIB, RGBAToDIB(img))
}
