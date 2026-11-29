//go:build linux

package service

import (
	"os"
	"os/exec"
	"path/filepath"
)

func userConfig() string {
	if d := os.Getenv("XDG_CONFIG_HOME"); d != "" {
		return d
	}
	h, _ := os.UserHomeDir()
	return filepath.Join(h, ".config")
}

func Install(home string) error {
	exe, err := executable()
	if err != nil {
		return err
	}
	if _, err := exec.LookPath("systemctl"); err == nil && exec.Command("systemctl", "--user", "show-environment").Run() == nil {
		dir := filepath.Join(userConfig(), "systemd", "user")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, UnitName), []byte(SystemdUnit(exe, home)), 0o644); err != nil {
			return err
		}
		_ = exec.Command("systemctl", "--user", "daemon-reload").Run()
		return exec.Command("systemctl", "--user", "enable", "--now", UnitName).Run()
	}
	dir := filepath.Join(userConfig(), "autostart")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "jagentdesk-device-agent.desktop"), []byte(DesktopAutostart(exe, home)), 0o644)
}

func Uninstall() error {
	_ = exec.Command("systemctl", "--user", "disable", "--now", UnitName).Run()
	_ = os.Remove(filepath.Join(userConfig(), "systemd", "user", UnitName))
	_ = os.Remove(filepath.Join(userConfig(), "autostart", "jagentdesk-device-agent.desktop"))
	return nil
}
