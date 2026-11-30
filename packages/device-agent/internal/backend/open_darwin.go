//go:build darwin

package backend

import (
	"errors"

	"jagentdesk/device-agent/internal/backend/darwin"
	"jagentdesk/device-agent/internal/platform"
)

func openNative(o Options) (platform.Backend, error) {
	if o.Name != "" && o.Name != "macos" && o.Name != "darwin" {
		return platform.Backend{}, errors.New("unknown backend " + o.Name)
	}
	return darwin.New().Backend(), nil
}
