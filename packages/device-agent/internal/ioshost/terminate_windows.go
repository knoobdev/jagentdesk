//go:build windows

package ioshost

import "os"

// iOS host mode is macOS/Linux only; Windows never starts the sidecar.
func terminate(p *os.Process) error { return p.Kill() }
