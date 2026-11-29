// Package sysinfo describes this computer for device.hello.
package sysinfo

import (
	"runtime"

	"jagentdesk/device-agent/internal/wire"
)

// Version is set at build time: -ldflags "-X jagentdesk/device-agent/internal/sysinfo.Version=0.13.0".
var Version = "0.0.0-dev"

func Platform() string {
	switch runtime.GOOS {
	case "darwin":
		return "macos"
	case "windows":
		return "windows"
	}
	return "linux"
}

func Arch() string {
	switch runtime.GOARCH {
	case "amd64":
		return "x64"
	case "arm64":
		return "arm64"
	}
	return runtime.GOARCH
}

func Info(name string) wire.Info {
	if len(name) > 64 {
		name = name[:64]
	}
	if name == "" {
		name = "Computer"
	}
	return wire.Info{Name: name, Platform: Platform(), FormFactor: "desktop", OSVersion: clip(osVersion(), 64), Arch: Arch(), Model: clip(model(), 64), AgentVersion: Version}
}

func clip(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
