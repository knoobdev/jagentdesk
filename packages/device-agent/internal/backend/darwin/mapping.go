// Package darwin is the macOS backend: ScreenCaptureKit capture, CGEvent
// input, the AX accessibility tree. This file is the platform-free logic
// (coordinates, key codes, click counting) so it is tested on any OS.
package darwin

import (
	"fmt"
	"math"
	"time"
	"unicode"

	"jagentdesk/device-agent/internal/platform"
)

// Monitor is one display in both spaces: points (CoreGraphics global
// coordinates, top-left origin) and pixels (what screenshots and the wire use).
type Monitor struct {
	ID             uint32
	PtX, PtY       float64
	PtW, PtH       float64
	PixelW, PixelH int
	Main           bool
}

func (m Monitor) Scale() float64 {
	if m.PtW <= 0 {
		return 1
	}
	return float64(m.PixelW) / m.PtW
}

// Layout returns each display's place in desktop pixel space. Origins are
// scaled by the largest factor of all displays so mixed Retina/non-Retina
// setups never overlap (they may leave gaps, which no point maps to).
func Layout(ms []Monitor) []platform.Rect {
	maxS := 1.0
	for _, m := range ms {
		maxS = math.Max(maxS, m.Scale())
	}
	out := make([]platform.Rect, len(ms))
	for i, m := range ms {
		out[i] = platform.Rect{X: int(math.Round(m.PtX * maxS)), Y: int(math.Round(m.PtY * maxS)), W: m.PixelW, H: m.PixelH}
	}
	return out
}

// PixelBounds is m's rectangle within Layout(ms).
func (m Monitor) PixelBounds() platform.Rect { return Layout([]Monitor{m})[0] }

// ToPoints maps desktop pixels to CoreGraphics points.
func ToPoints(ms []Monitor, x, y int) (float64, float64, error) {
	lay := Layout(ms)
	for i, m := range ms {
		b := lay[i]
		if x >= b.X && x < b.X+b.W && y >= b.Y && y < b.Y+b.H {
			s := m.Scale()
			return m.PtX + float64(x-b.X)/s, m.PtY + float64(y-b.Y)/s, nil
		}
	}
	return 0, 0, fmt.Errorf("point %d,%d is on no display", x, y)
}

// ToPixels maps CoreGraphics points (AX positions) to desktop pixels.
func ToPixels(ms []Monitor, px, py float64) (int, int) {
	lay := Layout(ms)
	for i, m := range ms {
		if px >= m.PtX && px < m.PtX+m.PtW && py >= m.PtY && py < m.PtY+m.PtH {
			b := lay[i]
			s := m.Scale()
			return b.X + int(math.Round((px-m.PtX)*s)), b.Y + int(math.Round((py-m.PtY)*s))
		}
	}
	for _, m := range ms { // off-screen: use the main display's scale
		if m.Main {
			s := m.Scale()
			return int(math.Round(px * s)), int(math.Round(py * s))
		}
	}
	return int(px), int(py)
}

// ClickCounter numbers presses like the window server expects (kCGMouseEventClickState).
type ClickCounter struct {
	last     time.Time
	lx, ly   float64
	button   platform.Button
	count    int
	Now      func() time.Time
	Interval time.Duration
}

func (c *ClickCounter) Press(b platform.Button, x, y float64) int {
	now := time.Now
	if c.Now != nil {
		now = c.Now
	}
	iv := c.Interval
	if iv == 0 {
		iv = 500 * time.Millisecond
	}
	t := now()
	if b == c.button && t.Sub(c.last) <= iv && math.Abs(x-c.lx) <= 4 && math.Abs(y-c.ly) <= 4 {
		c.count++
	} else {
		c.count = 1
	}
	c.last, c.lx, c.ly, c.button = t, x, y, b
	return c.count
}

// Virtual key codes (Carbon kVK_*, ANSI layout).
var keyCodes = map[rune]uint16{
	'a': 0x00, 's': 0x01, 'd': 0x02, 'f': 0x03, 'h': 0x04, 'g': 0x05, 'z': 0x06, 'x': 0x07, 'c': 0x08, 'v': 0x09,
	'b': 0x0B, 'q': 0x0C, 'w': 0x0D, 'e': 0x0E, 'r': 0x0F, 'y': 0x10, 't': 0x11, '1': 0x12, '2': 0x13, '3': 0x14,
	'4': 0x15, '6': 0x16, '5': 0x17, '=': 0x18, '9': 0x19, '7': 0x1A, '-': 0x1B, '8': 0x1C, '0': 0x1D, ']': 0x1E,
	'o': 0x1F, 'u': 0x20, '[': 0x21, 'i': 0x22, 'p': 0x23, 'l': 0x25, 'j': 0x26, '\'': 0x27, 'k': 0x28, ';': 0x29,
	'\\': 0x2A, ',': 0x2B, '/': 0x2C, 'n': 0x2D, 'm': 0x2E, '.': 0x2F, '`': 0x32, ' ': 0x31,
}

// shifted characters on the ANSI layout → base key.
var shifted = map[rune]rune{
	'!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
	'_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': '\'', '<': ',', '>': '.', '?': '/', '~': '`',
}

var namedCodes = map[string]uint16{
	platform.KeyEnter: 0x24, platform.KeyTab: 0x30, platform.KeySpace: 0x31, platform.KeyBackspace: 0x33,
	platform.KeyEscape: 0x35, platform.KeyMeta: 0x37, platform.KeyShift: 0x38, platform.KeyCapsLock: 0x39,
	platform.KeyAlt: 0x3A, platform.KeyCtrl: 0x3B, platform.KeyDelete: 0x75, platform.KeyHome: 0x73,
	platform.KeyEnd: 0x77, platform.KeyPageUp: 0x74, platform.KeyPageDown: 0x79, platform.KeyLeft: 0x7B,
	platform.KeyRight: 0x7C, platform.KeyDown: 0x7D, platform.KeyUp: 0x7E, platform.KeyInsert: 0x72,
	platform.KeyVolUp: 0x48, platform.KeyVolDown: 0x49, platform.KeyMute: 0x4A,
	"f1": 0x7A, "f2": 0x78, "f3": 0x63, "f4": 0x76, "f5": 0x60, "f6": 0x61, "f7": 0x62, "f8": 0x64, "f9": 0x65,
	"f10": 0x6D, "f11": 0x67, "f12": 0x6F, "f13": 0x69, "f14": 0x6B, "f15": 0x71, "f16": 0x6A, "f17": 0x40,
	"f18": 0x4F, "f19": 0x50, "f20": 0x5A,
}

// Modifier flag masks (kCGEventFlagMask*).
const (
	FlagShift   uint64 = 0x00020000
	FlagControl uint64 = 0x00040000
	FlagOption  uint64 = 0x00080000
	FlagCommand uint64 = 0x00100000
)

// ModifierFlag is the mask a modifier key contributes while held.
func ModifierFlag(k platform.Key) uint64 {
	switch k.Name {
	case platform.KeyShift:
		return FlagShift
	case platform.KeyCtrl:
		return FlagControl
	case platform.KeyAlt:
		return FlagOption
	case platform.KeyMeta:
		return FlagCommand
	}
	return 0
}

// KeyCode maps a key to its virtual key code and whether Shift is implied.
func KeyCode(k platform.Key) (uint16, bool, error) {
	if k.Name != "" {
		if c, ok := namedCodes[k.Name]; ok {
			return c, false, nil
		}
		return 0, false, fmt.Errorf("no macOS key code for %q", k.Name)
	}
	r := unicode.ToLower(k.Rune)
	if c, ok := keyCodes[r]; ok {
		return c, false, nil
	}
	if base, ok := shifted[r]; ok {
		return keyCodes[base], true, nil
	}
	return 0, false, fmt.Errorf("no macOS key code for %q; type it instead", string(k.Rune))
}
