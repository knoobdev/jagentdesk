package main

import "os/exec"

// openTerminal runs the .command script in Terminal (tray menu only; never in tests).
func openTerminal(script string) error {
	return exec.Command("/usr/bin/open", "-a", "Terminal", script).Start()
}
