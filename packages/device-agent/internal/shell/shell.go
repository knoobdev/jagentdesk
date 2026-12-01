// Package shell runs device.shell.* commands: background jobs whose merged
// output streams to the daemon and is retained (last 4 MiB) for catch-up
// reads after a reconnect. Shells outlive sessions and relay drops.
package shell

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"runtime"
	"sort"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

// Sink receives live output and exits. It may be nil while disconnected.
type Sink interface {
	SendJSON(v any) error
	SendBinary(header any, payload []byte) error
}

type Manager struct {
	mu       sync.Mutex
	shells   map[string]*Shell
	sink     Sink
	retained int
	keep     time.Duration
	now      func() time.Time
}

type Shell struct {
	ID        string
	Command   string
	StartedAt time.Time
	cmd       *exec.Cmd
	stdin     io.WriteCloser
	pty       ptyHandle
	mu        sync.Mutex
	buf       []byte // retained tail
	first     int64  // offset of buf[0]
	total     int64
	running   bool
	exitCode  *int
	signal    string
	endedAt   time.Time
	done      chan struct{}
}

func NewManager() *Manager {
	return &Manager{shells: map[string]*Shell{}, retained: wire.ShellOutputRetainedBytes, keep: 24 * time.Hour, now: time.Now}
}

// SetSink attaches the live connection (nil when disconnected).
func (m *Manager) SetSink(s Sink) {
	m.mu.Lock()
	m.sink = s
	m.mu.Unlock()
}

func (m *Manager) currentSink() Sink {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sink
}

type StartOptions struct {
	ShellID string
	Command string
	Cwd     string
	Env     map[string]string
	PTY     *struct{ Cols, Rows int }
}

// Start launches the command through the platform shell.
func (m *Manager) Start(o StartOptions) (int, *wire.Error) {
	m.mu.Lock()
	m.gcLocked()
	if _, ok := m.shells[o.ShellID]; ok {
		m.mu.Unlock()
		return 0, wire.Errorf(wire.ErrExists, "shell %s already exists", o.ShellID)
	}
	m.mu.Unlock()

	cmd := jobCommand(o.Command)
	if o.PTY != nil {
		cmd = terminalCommand(o.Command)
	}
	if o.Cwd != "" {
		if fi, err := os.Stat(o.Cwd); err != nil || !fi.IsDir() {
			return 0, wire.Errorf(wire.ErrNotFound, "cwd does not exist")
		}
		cmd.Dir = o.Cwd
	}
	cmd.Env = os.Environ()
	for k, v := range o.Env {
		cmd.Env = append(cmd.Env, k+"="+v)
	}
	s := &Shell{ID: o.ShellID, Command: o.Command, StartedAt: m.now(), cmd: cmd, running: true, done: make(chan struct{})}
	var out io.Reader
	if o.PTY != nil {
		p, err := startPTY(cmd, o.PTY.Cols, o.PTY.Rows)
		if err != nil {
			return 0, wire.Errorf(wire.ErrNotSupported, "pty: %v", err)
		}
		s.pty = p
		s.stdin = p
		out = p
	} else {
		pr, pw := io.Pipe()
		cmd.Stdout = pw
		cmd.Stderr = pw // merged, in order of writes
		stdin, err := cmd.StdinPipe()
		if err != nil {
			return 0, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		s.stdin = stdin
		setProcessGroup(cmd)
		if err := cmd.Start(); err != nil {
			return 0, wire.Errorf(wire.ErrIO, "start: %v", err)
		}
		out = pr
		go func() {
			_ = cmd.Wait()
			pw.Close()
		}()
	}
	m.mu.Lock()
	m.shells[o.ShellID] = s
	m.mu.Unlock()
	go m.pump(s, out)
	return cmd.Process.Pid, nil
}

func (m *Manager) pump(s *Shell, r io.Reader) {
	buf := make([]byte, 64<<10)
	for {
		n, err := r.Read(buf)
		if n > 0 {
			s.mu.Lock()
			off := s.total
			s.buf = append(s.buf, buf[:n]...)
			s.total += int64(n)
			if over := len(s.buf) - m.retained; over > 0 {
				s.buf = append([]byte(nil), s.buf[over:]...)
				s.first += int64(over)
			}
			s.mu.Unlock()
			if sink := m.currentSink(); sink != nil {
				_ = sink.SendBinary(map[string]any{"type": "device.shell.output", "shellId": s.ID, "offset": off}, buf[:n])
			}
		}
		if err != nil {
			break
		}
	}
	if s.pty != nil {
		waitTerminal(s.cmd)
		s.pty.Close()
	}
	code, sig := exitStatus(s.cmd.ProcessState)
	s.mu.Lock()
	s.running = false
	s.exitCode = code
	s.signal = sig
	s.endedAt = m.now()
	total := s.total
	s.mu.Unlock()
	close(s.done)
	if sink := m.currentSink(); sink != nil {
		var sigp any
		if sig != "" {
			sigp = sig
		}
		_ = sink.SendJSON(map[string]any{"type": "device.shell.exited", "shellId": s.ID, "exitCode": code, "signal": sigp, "outputBytes": total})
	}
}

func (m *Manager) get(id string) (*Shell, *wire.Error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.shells[id]
	if s == nil {
		return nil, wire.Errorf(wire.ErrNotFound, "no shell %s", id)
	}
	return s, nil
}

func (m *Manager) Input(id, data string) *wire.Error {
	s, werr := m.get(id)
	if werr != nil {
		return werr
	}
	if _, err := io.WriteString(s.stdin, data); err != nil {
		return wire.Errorf(wire.ErrIO, "%v", err)
	}
	return nil
}

func (m *Manager) Resize(id string, cols, rows int) *wire.Error {
	s, werr := m.get(id)
	if werr != nil {
		return werr
	}
	if s.pty == nil {
		return wire.Errorf(wire.ErrBadRequest, "shell has no terminal")
	}
	if err := s.pty.Resize(cols, rows); err != nil {
		return wire.Errorf(wire.ErrIO, "%v", err)
	}
	return nil
}

func (m *Manager) Kill(id, signal string) *wire.Error {
	s, werr := m.get(id)
	if werr != nil {
		return werr
	}
	s.mu.Lock()
	running := s.running
	s.mu.Unlock()
	if !running {
		return nil
	}
	if err := s.kill(signal); err != nil {
		return wire.Errorf(wire.ErrIO, "%v", err)
	}
	return nil
}

func (s *Shell) kill(signal string) error {
	if s.pty != nil {
		return killTerminal(s.cmd, s.pty, signal)
	}
	return killProcess(s.cmd, signal)
}

// ReadResult is the device.shell.read.response header data.
type ReadResult struct {
	Offset, TotalBytes, FirstRetained int64
	Running                           bool
	ExitCode                          *int
	Data                              []byte
}

func (m *Manager) Read(id string, offset int64, limit int) (*ReadResult, *wire.Error) {
	s, werr := m.get(id)
	if werr != nil {
		return nil, werr
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	start := max(offset, s.first)
	if start > s.total {
		start = s.total
	}
	from := int(start - s.first)
	to := min(len(s.buf), from+limit)
	return &ReadResult{Offset: start, TotalBytes: s.total, FirstRetained: s.first, Running: s.running, ExitCode: s.exitCode,
		Data: append([]byte(nil), s.buf[from:to]...)}, nil
}

func (m *Manager) List() []wire.ShellInfo {
	m.mu.Lock()
	m.gcLocked()
	shells := make([]*Shell, 0, len(m.shells))
	for _, s := range m.shells {
		shells = append(shells, s)
	}
	m.mu.Unlock()
	sort.Slice(shells, func(i, j int) bool { return shells[i].StartedAt.Before(shells[j].StartedAt) })
	out := make([]wire.ShellInfo, 0, len(shells))
	for _, s := range shells {
		s.mu.Lock()
		out = append(out, wire.ShellInfo{ShellID: s.ID, Command: s.Command, Running: s.running, ExitCode: s.exitCode,
			OutputBytes: s.total, StartedAtMs: s.StartedAt.UnixMilli()})
		s.mu.Unlock()
	}
	return out
}

// Wait blocks until the shell exits (tests).
func (m *Manager) Wait(ctx context.Context, id string) error {
	s, werr := m.get(id)
	if werr != nil {
		return werr
	}
	select {
	case <-s.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (m *Manager) gcLocked() {
	cutoff := m.now().Add(-m.keep)
	for id, s := range m.shells {
		s.mu.Lock()
		old := !s.running && s.endedAt.Before(cutoff)
		s.mu.Unlock()
		if old {
			delete(m.shells, id)
		}
	}
}

// KillAll terminates running shells (agent shutdown).
func (m *Manager) KillAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.shells {
		s.mu.Lock()
		running := s.running
		s.mu.Unlock()
		if running {
			_ = s.kill("SIGTERM")
		}
	}
}

var errUnknownSignal = errors.New("unknown signal")

// jobCommand runs a command through the platform shell.
func jobCommand(command string) *exec.Cmd {
	if runtime.GOOS == "windows" {
		return exec.Command("cmd.exe", "/d", "/s", "/c", command)
	}
	sh := os.Getenv("SHELL")
	if sh == "" {
		sh = "/bin/sh"
	}
	return exec.Command(sh, "-c", command)
}

type ptyHandle interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
}

func exitStatus(ps *os.ProcessState) (*int, string) {
	if ps == nil {
		return nil, ""
	}
	if sig := signalOf(ps); sig != "" {
		return nil, sig
	}
	c := ps.ExitCode()
	return &c, ""
}
