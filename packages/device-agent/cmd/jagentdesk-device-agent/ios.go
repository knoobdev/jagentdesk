package main

import (
	"context"
	"log/slog"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/ioshost"
	"jagentdesk/device-agent/internal/tray"
)

// startIOSHost follows settings.iosHost while the agent runs: the tray, the
// settings page and `settings --ios-host` turn host mode on or off without a
// restart (macOS/Linux; it stays off elsewhere).
func startIOSHost(ctx context.Context, home string, ag *agent.Agent, log *slog.Logger) *ioshost.Manager {
	m := ioshost.NewManager(ctx, ioshost.Config{Home: home, AutoInstall: true, Log: log})
	m.SetEnabled(ag.Settings().IOSHost)
	ag.OnPolicyChange(func() { m.SetEnabled(ag.Settings().IOSHost) })
	return m
}

// iosMenu is the tray's iPhone/iPad host entry.
type iosMenu struct {
	m   *ioshost.Manager
	ag  *agent.Agent
	log *slog.Logger
}

func (i *iosMenu) State() tray.IOSState {
	return tray.IOSState{On: i.m.Enabled(), Status: i.m.Status()}
}

func (i *iosMenu) TurnOn()  { i.set(true) }
func (i *iosMenu) TurnOff() { i.set(false) }

func (i *iosMenu) set(on bool) {
	st := i.ag.Settings()
	st.IOSHost = on
	if err := i.ag.UpdateSettings(st); err != nil {
		i.log.Warn("iPhone/iPad host setting not saved", "err", err)
	}
}

// SignIn opens a terminal running iphone-control login, then sign, with the
// agent's data dir. The Apple ID is typed there; the agent never sees it.
func (i *iosMenu) SignIn() {
	p, err := i.m.WriteSignInScript()
	if err != nil {
		i.log.Warn("sign-in script", "err", err)
		return
	}
	if err := openTerminal(p); err != nil {
		i.log.Warn("could not open a terminal for Apple ID sign-in", "err", err, "run", "/bin/sh "+p)
	}
}
