// Package backend picks the platform backend for this OS and session.
package backend

import (
	"fmt"
	"os"

	"jagentdesk/device-agent/internal/platform"
)

// Options select a backend explicitly (tests, simulations).
type Options struct {
	// Name: "" = auto, "x11", "wayland", "fake", "darwin", "windows".
	Name    string
	Display string
}

// Open returns the backend for this machine.
func Open(o Options) (platform.Backend, error) {
	if o.Name == "" {
		o.Name = os.Getenv("JAGENTDESK_DEVICE_BACKEND")
	}
	if o.Name == "fake" {
		f := platform.NewFake(1920, 1080)
		// JAGENTDESK_DEVICE_FAKE_DISPLAYS="1920x1080+0+0,1280x1024+1920+0": several monitors.
		if spec := os.Getenv("JAGENTDESK_DEVICE_FAKE_DISPLAYS"); spec != "" {
			ms, err := platform.ParseFakeMonitors(spec)
			if err != nil {
				return platform.Backend{}, err
			}
			f.Monitors = ms
		}
		return f.Backend(), nil
	}
	b, err := openNative(o)
	if err != nil {
		return platform.Backend{}, fmt.Errorf("screen backend: %w", err)
	}
	return b, nil
}
