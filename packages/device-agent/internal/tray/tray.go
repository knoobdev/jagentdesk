//go:build !notray

package tray

import (
	"fmt"
	"sync"

	"fyne.io/systray"
)

// Actions are what the menu does.
type Actions struct {
	Stop         func()
	Pause        func(paused bool)
	OpenSettings func()
	OpenActivity func()
	Quit         func()
}

// Tray implements agent.Indicator.
type Tray struct {
	mu         sync.Mutex
	ready      bool
	controlled bool
	who        string
	conn       string
	paused     bool
	status     *systray.MenuItem
	stop       *systray.MenuItem
	pause      *systray.MenuItem
}

// Run blocks on the UI thread (macOS requires the main goroutine) until Quit.
func (t *Tray) Run(a Actions, onReady func()) {
	systray.Run(func() {
		systray.SetIcon(icon(false))
		systray.SetTooltip("JAgentDesk Device Agent")
		t.mu.Lock()
		t.status = systray.AddMenuItem("Starting…", "")
		t.status.Disable()
		systray.AddSeparator()
		t.stop = systray.AddMenuItem("Stop", "End remote control now")
		t.stop.Hide()
		t.pause = systray.AddMenuItemCheckbox("Pause control", "Refuse remote control until you resume", false)
		settings := systray.AddMenuItem("Settings…", "")
		activity := systray.AddMenuItem("Activity…", "")
		systray.AddSeparator()
		quit := systray.AddMenuItem("Quit", "")
		t.ready = true
		t.mu.Unlock()
		t.render()
		go func() {
			for {
				select {
				case <-t.stop.ClickedCh:
					a.Stop()
				case <-t.pause.ClickedCh:
					t.mu.Lock()
					p := !t.paused
					t.mu.Unlock()
					a.Pause(p)
					t.SetPaused(p)
				case <-settings.ClickedCh:
					a.OpenSettings()
				case <-activity.ClickedCh:
					a.OpenActivity()
				case <-quit.ClickedCh:
					a.Quit()
					systray.Quit()
					return
				}
			}
		}()
		if onReady != nil {
			onReady()
		}
	}, func() {})
}

func (t *Tray) Quit() { systray.Quit() }

func (t *Tray) SetControlled(active bool, who string) {
	t.mu.Lock()
	t.controlled, t.who = active, who
	t.mu.Unlock()
	t.render()
}

func (t *Tray) SetConnection(state string) {
	t.mu.Lock()
	t.conn = state
	t.mu.Unlock()
	t.render()
}

func (t *Tray) SetPaused(p bool) {
	t.mu.Lock()
	t.paused = p
	t.mu.Unlock()
	t.render()
}

func (t *Tray) render() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.ready {
		return
	}
	systray.SetIcon(icon(t.controlled))
	switch {
	case t.controlled:
		who := t.who
		if who == "" {
			who = "JAgentDesk"
		}
		t.status.SetTitle(fmt.Sprintf("● Being controlled by %s", who))
		systray.SetTooltip("JAgentDesk: being controlled by " + who)
		t.stop.Show()
	default:
		t.status.SetTitle(t.conn)
		systray.SetTooltip("JAgentDesk Device Agent — " + t.conn)
		t.stop.Hide()
	}
	if t.paused {
		t.pause.Check()
	} else {
		t.pause.Uncheck()
	}
}

// Available reports whether this build has a tray.
const Available = true
