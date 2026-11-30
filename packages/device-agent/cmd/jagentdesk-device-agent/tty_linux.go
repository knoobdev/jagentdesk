package main

import (
	"os"

	"golang.org/x/sys/unix"
)

// stdinIsTTY: a terminal, not just a character device (docker exec without -t gives /dev/null).
func stdinIsTTY() bool {
	_, err := unix.IoctlGetTermios(int(os.Stdin.Fd()), unix.TCGETS)
	return err == nil
}
