//go:build !windows

package main

import (
	"os/exec"
	"runtime"
)

// openLocal opens the owner's settings page (tray menu only; never in tests).
func openLocal(url string) {
	name := "xdg-open"
	if runtime.GOOS == "darwin" {
		name = "/usr/bin/open"
	}
	_ = exec.Command(name, url).Start()
}
