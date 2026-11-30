//go:build darwin

package darwin

/*
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"context"
	"errors"
	"image"
	"strconv"
	"sync"
	"time"
	"unsafe"

	"jagentdesk/device-agent/internal/platform"
)

// Pointer and pasteboard for the live view (ADR-0076 §2). The pointer position is cheap
// (CGEventGetLocation); the cursor image is read at most every 200 ms and hashed so a moving
// pointer does not render images 60 times a second.

type cursorCache struct {
	mu     sync.Mutex
	at     time.Time
	cursor platform.Cursor
}

var macCursor cursorCache

func (m *Mac) Cursor(_ context.Context, withImage bool) (platform.Cursor, error) {
	var px, py C.double
	C.jad_cursor_pos(&px, &py)
	x, y := ToPixels(monitors(), float64(px), float64(py))
	macCursor.mu.Lock()
	defer macCursor.mu.Unlock()
	if withImage || time.Since(macCursor.at) > 200*time.Millisecond {
		var (
			buf               *C.uchar
			w, h              C.int
			hotX, hotY, scale C.double
			hash              C.uint64_t
		)
		if C.jad_cursor_image(&buf, &w, &h, &hotX, &hotY, &scale, &hash) == 0 {
			img := image.NewRGBA(image.Rect(0, 0, int(w), int(h)))
			copy(img.Pix, unsafe.Slice((*byte)(unsafe.Pointer(buf)), int(w)*int(h)*4))
			C.free(unsafe.Pointer(buf))
			macCursor.cursor = platform.Cursor{Visible: true, Shape: strconv.FormatUint(uint64(hash), 36), Image: img,
				HotX: int(hotX), HotY: int(hotY), Scale: float64(scale) / displayScale(float64(px), float64(py))}
		}
		macCursor.at = time.Now()
	}
	c := macCursor.cursor
	c.X, c.Y, c.Visible = x, y, true
	if !withImage {
		c.Image = nil
	}
	return c, nil
}

// displayScale is the pixels-per-point of the display under a point (1 off-screen).
func displayScale(px, py float64) float64 {
	for _, m := range monitors() {
		if px >= m.PtX && px < m.PtX+m.PtW && py >= m.PtY && py < m.PtY+m.PtH {
			return m.Scale()
		}
	}
	return 1
}

func (m *Mac) ReadText(context.Context) (string, error) {
	s := C.jad_clip_read()
	if s == nil {
		return "", nil
	}
	defer C.free(unsafe.Pointer(s))
	return C.GoString(s), nil
}

func (m *Mac) WriteText(_ context.Context, text string) error {
	cs := C.CString(text)
	defer C.free(unsafe.Pointer(cs))
	if C.jad_clip_write(cs) != 0 {
		return errors.New("macos: could not write the pasteboard")
	}
	return nil
}

func (m *Mac) ChangeCount(context.Context) (uint64, bool, error) {
	return uint64(C.jad_clip_count()), true, nil
}
