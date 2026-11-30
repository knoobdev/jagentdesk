// Package windows is the Windows backend: GDI screen capture, SendInput
// (Unicode typing through KEYEVENTF_UNICODE), UI Automation through a
// PowerShell helper, ShellExecute. This file is the OS-free logic so it is
// tested anywhere.
package windows

import (
	"fmt"
	"unicode"
	"unicode/utf16"

	"jagentdesk/device-agent/internal/platform"
)

// Normalize maps a physical desktop pixel to SendInput's 0..65535 absolute
// range over the virtual screen (MOUSEEVENTF_VIRTUALDESK).
func Normalize(x, y, vx, vy, vw, vh int) (int32, int32) {
	nx := int64(x-vx)*65535/int64(max(1, vw-1)) + 0
	ny := int64(y-vy)*65535/int64(max(1, vh-1)) + 0
	return int32(nx), int32(ny)
}

// BGRAToRGBA converts a 32-bit top-down GDI DIB (B, G, R, unused) into opaque RGBA pixels.
func BGRAToRGBA(dst, src []byte) {
	n := min(len(dst), len(src)) &^ 3
	for i := 0; i < n; i += 4 {
		dst[i], dst[i+1], dst[i+2], dst[i+3] = src[i+2], src[i+1], src[i], 0xff
	}
}

// Virtual-key codes.
var vkNamed = map[string]uint16{
	platform.KeyCtrl: 0x11, platform.KeyShift: 0x10, platform.KeyAlt: 0x12, platform.KeyMeta: 0x5B,
	platform.KeyEnter: 0x0D, platform.KeyTab: 0x09, platform.KeyEscape: 0x1B, platform.KeyBackspace: 0x08,
	platform.KeyDelete: 0x2E, platform.KeySpace: 0x20, platform.KeyUp: 0x26, platform.KeyDown: 0x28,
	platform.KeyLeft: 0x25, platform.KeyRight: 0x27, platform.KeyHome: 0x24, platform.KeyEnd: 0x23,
	platform.KeyPageUp: 0x21, platform.KeyPageDown: 0x22, platform.KeyInsert: 0x2D, platform.KeyCapsLock: 0x14,
	platform.KeyPrintScr: 0x2C, platform.KeyMenu: 0x5D, platform.KeyVolUp: 0xAF, platform.KeyVolDown: 0xAE,
	platform.KeyMute: 0xAD,
}

// extended keys need KEYEVENTF_EXTENDEDKEY or they act as numpad keys.
var extended = map[uint16]bool{0x21: true, 0x22: true, 0x23: true, 0x24: true, 0x25: true, 0x26: true, 0x27: true,
	0x28: true, 0x2D: true, 0x2E: true, 0x5B: true, 0x5D: true, 0x2C: true}

func IsExtended(vk uint16) bool { return extended[vk] }

// VK maps a key; for punctuation it returns ok=false and the caller asks the
// active layout (VkKeyScanW).
func VK(k platform.Key) (vk uint16, ok bool, err error) {
	if k.Name != "" {
		if v, found := vkNamed[k.Name]; found {
			return v, true, nil
		}
		var n int
		if _, e := fmt.Sscanf(k.Name, "f%d", &n); e == nil && n >= 1 && n <= 24 {
			return uint16(0x70 + n - 1), true, nil
		}
		return 0, false, fmt.Errorf("no Windows key for %q", k.Name)
	}
	r := unicode.ToUpper(k.Rune)
	if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
		return uint16(r), true, nil
	}
	return 0, false, nil
}

// UTF16Units splits text into KEYEVENTF_UNICODE units; "\n" becomes Enter (0).
func UTF16Units(text string) []uint16 {
	var out []uint16
	for _, r := range text {
		switch r {
		case '\r':
			continue
		case '\n':
			out = append(out, 0)
			continue
		}
		out = append(out, utf16.Encode([]rune{r})...)
	}
	return out
}
