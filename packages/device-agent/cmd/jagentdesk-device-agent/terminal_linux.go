package main

import (
	"context"
	"os/exec"
	"time"

	"jagentdesk/device-agent/internal/dialog"
)

// openTerminal runs the script in the desktop's terminal; with none
// installed it shows the command to run (tray menu only; never in tests).
func openTerminal(script string) error {
	if c := terminalCommand(script, exec.LookPath); c != nil {
		return exec.Command(c[0], c[1:]...).Start()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	return dialog.ShowText(ctx, "Sign in with Apple ID",
		"No terminal app was found. Open a terminal and run:\n\n  /bin/sh '"+script+"'\n\n"+
			"It runs iphone-control login, then sign. Type your Apple ID, password and two-factor code there; "+
			"the device agent never sees them.")
}
