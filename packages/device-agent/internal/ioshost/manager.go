package ioshost

import (
	"context"
	"sync"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/wire"
)

// Supported is nil when this OS/arch can be an iPhone/iPad host.
func Supported() error {
	_, err := Target()
	return err
}

// Manager turns host mode on and off while the agent runs (tray "Add
// iPhone / iPad", `settings --ios-host`, the settings page), without an
// agent restart. One worker goroutine applies the latest wish, so a quick
// off→on never runs two sidecars on one socket.
type Manager struct {
	cfg       Config
	parent    context.Context
	kick      chan struct{}
	mu        sync.Mutex
	want      bool
	host      *Host
	cancel    context.CancelFunc
	done      chan struct{}
	listeners []func()
}

// NewManager starts the worker; host mode stays off until SetEnabled(true).
func NewManager(ctx context.Context, cfg Config) *Manager {
	cfg = New(cfg).cfg // defaults (log, poll)
	m := &Manager{cfg: cfg, parent: ctx, kick: make(chan struct{}, 1)}
	go m.loop()
	return m
}

// SetEnabled asks for host mode on or off; it is applied in the background.
// Ignored (stays off) where host mode is not supported.
func (m *Manager) SetEnabled(on bool) {
	if on && Supported() != nil {
		on = false
	}
	m.mu.Lock()
	m.want = on
	m.mu.Unlock()
	select {
	case m.kick <- struct{}{}:
	default:
	}
}

// Enabled is the owner's wish (on/off), not whether the sidecar runs yet.
func (m *Manager) Enabled() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.want
}

func (m *Manager) current() *Host {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.host
}

// Running reports whether a host is running (after SetEnabled took effect).
func (m *Manager) Running() bool { return m.current() != nil }

// Status is a one-line state for the tray and settings page.
func (m *Manager) Status() string {
	h := m.current()
	switch {
	case h == nil && m.Enabled():
		return "Starting…"
	case h == nil:
		return "Off"
	}
	if s := h.Status(); s != "" {
		return s
	}
	return "Starting…"
}

// Children is the hello/update children list (nil when off).
func (m *Manager) Children() []wire.Child {
	if h := m.current(); h != nil {
		return h.Children()
	}
	return nil
}

// Target returns the command target for a child, or nil.
func (m *Manager) Target(childID string) agent.Target {
	if h := m.current(); h != nil {
		return h.Target(childID)
	}
	return nil
}

// OnChange registers a callback for host on/off and child list/state changes.
func (m *Manager) OnChange(f func()) {
	m.mu.Lock()
	m.listeners = append(m.listeners, f)
	m.mu.Unlock()
}

func (m *Manager) fire() {
	m.mu.Lock()
	cbs := append([]func(){}, m.listeners...)
	m.mu.Unlock()
	for _, f := range cbs {
		f()
	}
}

// WriteSignInScript writes the "Sign in with Apple ID…" script (see Host.WriteSignInScript).
func (m *Manager) WriteSignInScript() (string, error) { return New(m.cfg).WriteSignInScript() }

func (m *Manager) loop() {
	for {
		select {
		case <-m.kick:
		case <-m.parent.Done():
			m.stop()
			return
		}
		m.mu.Lock()
		want, running := m.want, m.host != nil
		m.mu.Unlock()
		switch {
		case want && !running:
			m.start()
		case !want && running:
			m.stop()
		}
	}
}

func (m *Manager) start() {
	h := New(m.cfg)
	h.OnChange(m.fire)
	ctx, cancel := context.WithCancel(m.parent)
	done := make(chan struct{})
	go func() {
		h.Run(ctx)
		close(done)
	}()
	m.mu.Lock()
	m.host, m.cancel, m.done = h, cancel, done
	m.mu.Unlock()
	m.cfg.Log.Info("iPhone/iPad host mode on")
	m.fire()
}

// stop ends the sidecar and waits until its daemon has exited.
func (m *Manager) stop() {
	m.mu.Lock()
	cancel, done := m.cancel, m.done
	running := m.host != nil
	m.mu.Unlock()
	if !running {
		return
	}
	cancel()
	<-done
	m.mu.Lock()
	m.host, m.cancel, m.done = nil, nil, nil
	m.mu.Unlock()
	m.cfg.Log.Info("iPhone/iPad host mode off")
	m.fire()
}
