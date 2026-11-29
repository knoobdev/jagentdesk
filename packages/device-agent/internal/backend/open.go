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
		return f.Backend(), nil
	}
	b, err := openNative(o)
	if err != nil {
		return platform.Backend{}, fmt.Errorf("screen backend: %w", err)
	}
	return b, nil
}
