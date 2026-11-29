package platform

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Key is a named key or a single character key.
type Key struct {
	Name string // one of the Key* names below, or "" for a character key
	Rune rune
}

func (k Key) String() string {
	if k.Name != "" {
		return k.Name
	}
	return string(k.Rune)
}

func (k Key) IsModifier() bool {
	switch k.Name {
	case KeyCtrl, KeyShift, KeyAlt, KeyMeta:
		return true
	}
	return false
}

// Canonical key names. Backends map each one to a native code.
const (
	KeyCtrl      = "ctrl"
	KeyShift     = "shift"
	KeyAlt       = "alt"  // Option on macOS
	KeyMeta      = "meta" // Command on macOS, Windows key elsewhere
	KeyEnter     = "enter"
	KeyTab       = "tab"
	KeyEscape    = "escape"
	KeyBackspace = "backspace"
	KeyDelete    = "delete"
	KeySpace     = "space"
	KeyUp        = "up"
	KeyDown      = "down"
	KeyLeft      = "left"
	KeyRight     = "right"
	KeyHome      = "home"
	KeyEnd       = "end"
	KeyPageUp    = "pageup"
	KeyPageDown  = "pagedown"
	KeyInsert    = "insert"
	KeyCapsLock  = "capslock"
	KeyPrintScr  = "printscreen"
	KeyMenu      = "menu"
	KeyVolUp     = "volumeup"
	KeyVolDown   = "volumedown"
	KeyMute      = "mute"
)

var aliases = map[string]string{
	"control": KeyCtrl, "ctl": KeyCtrl, "ctrl": KeyCtrl, "ctrl_l": KeyCtrl, "control_l": KeyCtrl,
	"shift": KeyShift, "shift_l": KeyShift,
	"alt": KeyAlt, "option": KeyAlt, "opt": KeyAlt, "alt_l": KeyAlt,
	"meta": KeyMeta, "cmd": KeyMeta, "command": KeyMeta, "super": KeyMeta, "win": KeyMeta, "windows": KeyMeta, "super_l": KeyMeta,
	"enter": KeyEnter, "return": KeyEnter, "kp_enter": KeyEnter,
	"tab": KeyTab, "esc": KeyEscape, "escape": KeyEscape,
	"backspace": KeyBackspace, "back_space": KeyBackspace,
	"delete": KeyDelete, "del": KeyDelete,
	"space": KeySpace, "spacebar": KeySpace,
	"up": KeyUp, "arrowup": KeyUp, "down": KeyDown, "arrowdown": KeyDown,
	"left": KeyLeft, "arrowleft": KeyLeft, "right": KeyRight, "arrowright": KeyRight,
	"home": KeyHome, "end": KeyEnd,
	"pageup": KeyPageUp, "page_up": KeyPageUp, "prior": KeyPageUp,
	"pagedown": KeyPageDown, "page_down": KeyPageDown, "next": KeyPageDown,
	"insert": KeyInsert, "capslock": KeyCapsLock, "caps_lock": KeyCapsLock,
	"printscreen": KeyPrintScr, "print": KeyPrintScr, "menu": KeyMenu,
	"volumeup": KeyVolUp, "volume_up": KeyVolUp, "audiovolumeup": KeyVolUp,
	"volumedown": KeyVolDown, "volume_down": KeyVolDown, "audiovolumedown": KeyVolDown,
	"mute": KeyMute, "volumemute": KeyMute, "audiomute": KeyMute,
	"plus": "+", "minus": "-",
}

// FunctionKey returns "f1".."f24" names as-is.
func isFunctionKey(s string) bool {
	if len(s) < 2 || len(s) > 3 || s[0] != 'f' {
		return false
	}
	n := 0
	for _, c := range s[1:] {
		if c < '0' || c > '9' {
			return false
		}
		n = n*10 + int(c-'0')
	}
	return n >= 1 && n <= 24
}

// ParseKey parses one key token: a name ("enter", "cmd", "F5") or one character.
func ParseKey(tok string) (Key, error) {
	if tok == "" {
		return Key{}, fmt.Errorf("empty key")
	}
	if utf8.RuneCountInString(tok) == 1 {
		r, _ := utf8.DecodeRuneInString(tok)
		if r == ' ' {
			return Key{Name: KeySpace}, nil
		}
		return Key{Rune: unicode.ToLower(r)}, nil
	}
	low := strings.ToLower(tok)
	if isFunctionKey(low) {
		return Key{Name: low}, nil
	}
	if name, ok := aliases[low]; ok {
		if utf8.RuneCountInString(name) == 1 {
			r, _ := utf8.DecodeRuneInString(name)
			return Key{Rune: r}, nil
		}
		return Key{Name: name}, nil
	}
	return Key{}, fmt.Errorf("unknown key %q", tok)
}

// ParseCombo parses "ctrl+shift+t", "cmd+s", "Return", "ctrl+plus".
// Modifiers come first; the last token is the main key.
func ParseCombo(combo string) ([]Key, error) {
	combo = strings.TrimSpace(combo)
	if combo == "" {
		return nil, fmt.Errorf("empty key combo")
	}
	var parts []string
	if combo == "+" {
		parts = []string{"+"}
	} else {
		parts = strings.Split(combo, "+")
		// "ctrl++" → ["ctrl", "", ""] means the plus key.
		if strings.HasSuffix(combo, "++") {
			parts = append(parts[:len(parts)-2], "+")
		}
	}
	keys := make([]Key, 0, len(parts))
	for _, p := range parts {
		k, err := ParseKey(strings.TrimSpace(p))
		if err != nil {
			return nil, err
		}
		keys = append(keys, k)
	}
	return keys, nil
}
