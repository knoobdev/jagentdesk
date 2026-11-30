// Package service starts the agent with the owner's session: a systemd user
// unit (or XDG autostart) on Linux, a LaunchAgent on macOS, and on Windows a
// per-user Run entry or — with "install --system" from the installer — a
// Windows service that launches the agent into the active user session.
package service

import (
	"fmt"
	"os"
	"strings"
)

const (
	Label    = "com.jagentdesk.device-agent"
	UnitName = "jagentdesk-device-agent.service"
)

func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return exe, nil
}

// SystemdUnit is the user unit text.
func SystemdUnit(exe, home string) string {
	return fmt.Sprintf(`[Unit]
Description=JAgentDesk Device Agent
After=graphical-session.target
PartOf=graphical-session.target

[Service]
ExecStart=%s --home %s run
Restart=always
RestartSec=3

[Install]
WantedBy=graphical-session.target
`, systemdQuote(exe), systemdQuote(home))
}

func systemdQuote(s string) string {
	if !strings.ContainsAny(s, " \t\"'\\") {
		return s
	}
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// DesktopAutostart is the XDG autostart entry for desktops without systemd --user.
func DesktopAutostart(exe, home string) string {
	return fmt.Sprintf(`[Desktop Entry]
Type=Application
Name=JAgentDesk Device Agent
Exec=%s --home %s run
X-GNOME-Autostart-enabled=true
NoDisplay=true
`, desktopQuote(exe), desktopQuote(home))
}

func desktopQuote(s string) string {
	if !strings.ContainsAny(s, " \t\"'\\$`") {
		return s
	}
	return `"` + strings.NewReplacer(`\`, `\\\\`, `"`, `\"`, "`", "\\`", `$`, `\$`).Replace(s) + `"`
}

// LaunchAgentPlist is the macOS per-user launchd job (GUI session only, so
// screen capture and input run in the owner's session).
func LaunchAgentPlist(exe, home string) string {
	esc := func(s string) string {
		return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
	}
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>%s</string>
  <key>ProgramArguments</key>
  <array><string>%s</string><string>--home</string><string>%s</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
`, Label, esc(exe), esc(home))
}
