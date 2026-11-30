//go:build !linux

package main

// stdinIsTTY is only asked on Linux (the openh264 command).
func stdinIsTTY() bool { return false }
