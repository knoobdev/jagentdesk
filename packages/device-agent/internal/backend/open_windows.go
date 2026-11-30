//go:build windows

package backend

import (
	"errors"

	"jagentdesk/device-agent/internal/backend/windows"
	"jagentdesk/device-agent/internal/platform"
)

func openNative(o Options) (platform.Backend, error) {
	if o.Name != "" && o.Name != "windows" {
		return platform.Backend{}, errors.New("unknown backend " + o.Name)
	}
	return windows.New().Backend(), nil
}
