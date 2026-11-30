//go:build windows

package main

import (
	"golang.org/x/sys/windows"
)

// openLocal opens the owner's settings page (tray menu only; never in tests).
func openLocal(url string) {
	verb, _ := windows.UTF16PtrFromString("open")
	u, _ := windows.UTF16PtrFromString(url)
	_ = windows.ShellExecute(0, verb, u, nil, nil, windows.SW_SHOWNORMAL)
}
