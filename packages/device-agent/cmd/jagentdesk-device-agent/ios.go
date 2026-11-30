package main

import (
	"context"
	"log/slog"
	"runtime"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/ioshost"
	"jagentdesk/device-agent/internal/wire"
)

type iosHost struct{ h *ioshost.Host }

func (i *iosHost) Children() []wire.Child        { return i.h.Children() }
func (i *iosHost) Target(id string) agent.Target { return i.h.Target(id) }
func (i *iosHost) OnChange(f func())             { i.h.OnChange(f) }

// startIOSHost runs iPhone/iPad host mode when the owner turned it on (macOS/Linux).
func startIOSHost(ctx context.Context, home string, ag *agent.Agent, log *slog.Logger) *iosHost {
	if !ag.Settings().IOSHost || runtime.GOOS == "windows" {
		return nil
	}
	h := ioshost.New(ioshost.Config{Home: home, AutoInstall: true, Log: log})
	go h.Run(ctx)
	return &iosHost{h: h}
}
