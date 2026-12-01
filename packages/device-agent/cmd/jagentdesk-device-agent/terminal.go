package main

// terminalCommand picks a Linux terminal that can run the sign-in script, or
// nil when none is installed.
func terminalCommand(script string, lookPath func(string) (string, error)) []string {
	for _, c := range [][]string{
		{"x-terminal-emulator", "-e", "/bin/sh", script},
		{"gnome-terminal", "--", "/bin/sh", script},
		{"konsole", "-e", "/bin/sh", script},
		{"xfce4-terminal", "-x", "/bin/sh", script},
		{"xterm", "-e", "/bin/sh", script},
	} {
		if p, err := lookPath(c[0]); err == nil {
			return append([]string{p}, c[1:]...)
		}
	}
	return nil
}
