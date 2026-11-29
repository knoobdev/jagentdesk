// Package keysym maps keys and characters to X keysyms (X11 and the Wayland
// RemoteDesktop portal both take keysyms).
package keysym

import (
	"fmt"

	"jagentdesk/device-agent/internal/platform"
)

var named = map[string]uint32{
	platform.KeyCtrl: 0xffe3, platform.KeyShift: 0xffe1, platform.KeyAlt: 0xffe9, platform.KeyMeta: 0xffeb,
	platform.KeyEnter: 0xff0d, platform.KeyTab: 0xff09, platform.KeyEscape: 0xff1b, platform.KeyBackspace: 0xff08,
	platform.KeyDelete: 0xffff, platform.KeySpace: 0x20, platform.KeyUp: 0xff52, platform.KeyDown: 0xff54,
	platform.KeyLeft: 0xff51, platform.KeyRight: 0xff53, platform.KeyHome: 0xff50, platform.KeyEnd: 0xff57,
	platform.KeyPageUp: 0xff55, platform.KeyPageDown: 0xff56, platform.KeyInsert: 0xff63,
	platform.KeyCapsLock: 0xffe5, platform.KeyPrintScr: 0xff61, platform.KeyMenu: 0xff67,
	platform.KeyVolUp: 0x1008ff13, platform.KeyVolDown: 0x1008ff11, platform.KeyMute: 0x1008ff12,
}

// Rune maps a character (Latin-1 direct, else 0x01000000 + code point).
func Rune(r rune) uint32 {
	switch r {
	case '\n', '\r':
		return 0xff0d
	case '\t':
		return 0xff09
	case '\b':
		return 0xff08
	}
	if (r >= 0x20 && r <= 0x7e) || (r >= 0xa0 && r <= 0xff) {
		return uint32(r)
	}
	return 0x01000000 | uint32(r)
}

// Of maps a parsed key.
func Of(k platform.Key) (uint32, error) {
	if k.Name == "" {
		return Rune(k.Rune), nil
	}
	if ks, ok := named[k.Name]; ok {
		return ks, nil
	}
	var n int
	if _, err := fmt.Sscanf(k.Name, "f%d", &n); err == nil && n >= 1 && n <= 24 {
		return uint32(0xffbe + n - 1), nil
	}
	return 0, fmt.Errorf("no keysym for %q", k)
}
