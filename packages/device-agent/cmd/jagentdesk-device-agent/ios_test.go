package main

import (
	"errors"
	"runtime"
	"strings"
	"testing"

	"jagentdesk/device-agent/internal/state"
)

func TestTerminalCommandPicksAnInstalledTerminal(t *testing.T) {
	have := func(names ...string) func(string) (string, error) {
		return func(n string) (string, error) {
			for _, x := range names {
				if x == n {
					return "/usr/bin/" + n, nil
				}
			}
			return "", errors.New("not found")
		}
	}
	got := terminalCommand("/h/ios/s.command", have("konsole", "xterm"))
	if strings.Join(got, " ") != "/usr/bin/konsole -e /bin/sh /h/ios/s.command" {
		t.Fatal(got)
	}
	got = terminalCommand("/s", have("gnome-terminal", "xterm"))
	if strings.Join(got, " ") != "/usr/bin/gnome-terminal -- /bin/sh /s" {
		t.Fatal(got)
	}
	if got := terminalCommand("/s", have()); got != nil {
		t.Fatal(got)
	}
}

// With the agent not running, `settings --ios-host on` saves the setting for the next start.
func TestSettingsIOSHostOffline(t *testing.T) {
	home := t.TempDir()
	err := settingsCmd(home, []string{"--ios-host", "on"})
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		if err == nil {
			t.Fatal("host mode accepted on " + runtime.GOOS)
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	store, _ := state.Open(home)
	if st, _ := store.Settings(); !st.IOSHost {
		t.Fatal("iosHost not saved")
	}
	if err := settingsCmd(home, []string{"--ios-host", "off"}); err != nil {
		t.Fatal(err)
	}
	if st, _ := store.Settings(); st.IOSHost {
		t.Fatal("iosHost still on")
	}
	if err := settingsCmd(home, []string{"--ios-host", "maybe"}); err == nil {
		t.Fatal("bad value accepted")
	}
}
