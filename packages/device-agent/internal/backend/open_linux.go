//go:build linux

package backend

import (
	"errors"
	"os"

	"jagentdesk/device-agent/internal/backend/atspi"
	"jagentdesk/device-agent/internal/backend/linuxopen"
	"jagentdesk/device-agent/internal/backend/wayland"
	"jagentdesk/device-agent/internal/backend/x11"
	"jagentdesk/device-agent/internal/platform"
)

func openNative(o Options) (platform.Backend, error) {
	name := o.Name
	if name == "" {
		if os.Getenv("XDG_SESSION_TYPE") == "wayland" || (os.Getenv("WAYLAND_DISPLAY") != "" && os.Getenv("DISPLAY") == "") {
			name = "wayland"
		} else {
			name = "x11"
		}
	}
	var b platform.Backend
	switch name {
	case "x11":
		x, err := x11.Open(o.Display)
		if err != nil {
			return b, err
		}
		b = x.Backend()
	case "wayland":
		w, err := wayland.Open()
		if err != nil {
			return b, err
		}
		b = w.Backend()
	default:
		return b, errors.New("unknown backend " + name)
	}
	tree := atspi.New()
	b.A11y = tree
	b.Opener = linuxopen.Opener{}
	closeScreen := b.Close
	b.Close = func() error {
		_ = tree.Close()
		return closeScreen()
	}
	return b, nil
}
