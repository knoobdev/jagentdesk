//go:build windows

package service

import (
	"fmt"
	"os"
	"strings"

	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc/mgr"
)

const (
	runKey      = `Software\Microsoft\Windows\CurrentVersion\Run`
	runValue    = "JAgentDesk Device Agent"
	ServiceName = "JAgentDeskDeviceAgent"
)

func quote(s string) string { return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"` }

// Install adds a per-user Run entry (no admin needed). With --system the
// installer registers the service instead (see InstallSystem).
func Install(home string) error {
	if len(os.Args) > 2 && os.Args[len(os.Args)-1] == "--system" {
		return InstallSystem()
	}
	exe, err := executable()
	if err != nil {
		return err
	}
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	return k.SetStringValue(runValue, fmt.Sprintf("%s --home %s run", quote(exe), quote(home)))
}

// InstallSystem registers the session-launcher service (admin).
func InstallSystem() error {
	exe, err := executable()
	if err != nil {
		return err
	}
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("open the service manager (run as administrator): %w", err)
	}
	defer m.Disconnect()
	if s, err := m.OpenService(ServiceName); err == nil {
		s.Close()
		return nil
	}
	s, err := m.CreateService(ServiceName, exe, mgr.Config{
		DisplayName: "JAgentDesk Device Agent", StartType: mgr.StartAutomatic,
		Description: "Starts the JAgentDesk Device Agent in the signed-in user's session.",
	}, "service")
	if err != nil {
		return err
	}
	defer s.Close()
	_ = s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: 5_000_000_000}}, 86400)
	return s.Start()
}

func Uninstall() error {
	if k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.SET_VALUE); err == nil {
		_ = k.DeleteValue(runValue)
		k.Close()
	}
	m, err := mgr.Connect()
	if err != nil {
		return nil
	}
	defer m.Disconnect()
	if s, err := m.OpenService(ServiceName); err == nil {
		_, _ = s.Control(1) // stop
		_ = s.Delete()
		s.Close()
	}
	return nil
}
