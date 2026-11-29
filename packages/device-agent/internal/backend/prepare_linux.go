//go:build linux

package backend

import "jagentdesk/device-agent/internal/backend/wayland"

func prepareState(home string) { wayland.DefaultTokens = wayland.FileTokenStore(home) }
