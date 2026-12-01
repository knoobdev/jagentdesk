// Package ioshost is the desktop agent's iPhone/iPad host mode: it runs
// iphone-control (MIT) as a sidecar with its own data dir and control socket
// (never a named iphone-control instance), drives each phone over MCP
// (`mcp --local`, stdio) and reads device state from the daemon's control
// socket. Each connected iPhone/iPad is a child device
// (docs/remote-devices-protocol.md § iOS host).
//
// The CLI, MCP tools and the control-socket answers were checked against the
// real iphone-control 0.3.3 with an unsigned iPhone attached; the recorded
// shapes are the contract fixtures in testdata/fake-iphone-control/contract.
package ioshost

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/mcpclient"
	"jagentdesk/device-agent/internal/wire"
)

type Config struct {
	Home string // agent state dir; sidecar lives in Home/ios
	// Binary overrides the sidecar path (tests: a fake iphone-control).
	Binary string
	// AutoInstall downloads the pinned release when no binary is present.
	AutoInstall bool
	Log         *slog.Logger
	Poll        time.Duration
}

type Host struct {
	cfg      Config
	mu       sync.Mutex
	mcp      *mcpclient.Client
	children map[string]*child
	onChange []func()
	callMu   sync.Mutex // iphone-control drives one selected device at a time
	selected string
	status   string
}

type child struct {
	info wire.Child
	udid string
}

func New(cfg Config) *Host {
	if cfg.Poll <= 0 {
		cfg.Poll = 5 * time.Second
	}
	if cfg.Log == nil {
		cfg.Log = slog.Default()
	}
	return &Host{cfg: cfg, children: map[string]*child{}}
}

func (h *Host) dir() string { return filepath.Join(h.cfg.Home, "ios") }

func (h *Host) binary() string {
	if h.cfg.Binary != "" {
		return h.cfg.Binary
	}
	if p := os.Getenv("JAGENTDESK_IPHONE_CONTROL"); p != "" {
		return p
	}
	return (&Installer{Dir: h.dir()}).BinPath()
}

func (h *Host) socket() string { return filepath.Join(h.dir(), "run", "ctl.sock") }

func (h *Host) dataDir() string { return filepath.Join(h.dir(), "data") }

// globalArgs are iphone-control's global options for every subcommand. No
// --instance: in iphone-control that names an instance registered with
// `instance add` (its own launchd/systemd service), and an unknown name fails.
func (h *Host) globalArgs() []string {
	return []string{"--data-dir", h.dataDir(), "--socket", h.socket()}
}

// OnChange registers a callback for child list/state changes (device.update).
func (h *Host) OnChange(f func()) {
	h.mu.Lock()
	h.onChange = append(h.onChange, f)
	h.mu.Unlock()
}

func (h *Host) fire() {
	h.mu.Lock()
	cbs := append([]func(){}, h.onChange...)
	h.mu.Unlock()
	for _, f := range cbs {
		f()
	}
}

// Status is a one-line state for the owner UI.
func (h *Host) Status() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.status
}

func (h *Host) setStatus(s string) {
	h.mu.Lock()
	h.status = s
	h.mu.Unlock()
}

// Run installs (if allowed), supervises the sidecar daemon and MCP client,
// and polls devices until ctx ends.
func (h *Host) Run(ctx context.Context) {
	for ctx.Err() == nil {
		err := h.runOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		h.setStatus(err.Error())
		h.cfg.Log.Warn("iOS host stopped; restarting", "err", err)
		h.clearChildren()
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}

func (h *Host) clearChildren() {
	h.mu.Lock()
	changed := len(h.children) > 0
	h.children = map[string]*child{}
	h.mu.Unlock()
	if changed {
		h.fire()
	}
}

func (h *Host) runOnce(ctx context.Context) error {
	bin := h.binary()
	if _, err := os.Stat(bin); err != nil {
		if !h.cfg.AutoInstall {
			return fmt.Errorf("iphone-control is not installed (%s)", bin)
		}
		h.setStatus("Installing iphone-control " + PinnedVersion + "…")
		if err := (&Installer{Dir: h.dir()}).Install(ctx); err != nil {
			return fmt.Errorf("install iphone-control: %w", err)
		}
	}
	for _, d := range []string{h.dataDir(), filepath.Dir(h.socket())} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return err
		}
	}
	dctx, stopDaemon := context.WithCancel(ctx)
	defer stopDaemon()
	logPath := filepath.Join(h.dir(), "daemon.log")
	daemon := h.sidecarCmd(dctx, "daemon")
	logf, _ := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if logf != nil {
		defer logf.Close()
		daemon.Stdout, daemon.Stderr = logf, logf
	}
	if err := daemon.Start(); err != nil {
		return fmt.Errorf("start iphone-control daemon: %w", err)
	}
	var daemonErr error
	daemonExited := make(chan struct{})
	go func() { daemonErr = daemon.Wait(); close(daemonExited) }()
	// Stop means stopped: the next start must not meet this daemon on the socket.
	defer func() { stopDaemon(); <-daemonExited }()
	exited := func() error {
		return fmt.Errorf("iphone-control daemon exited: %v%s", daemonErr, lastLine(logPath))
	}
	// Wait until the daemon answers on its socket (a stale socket file from a
	// killed run exists before that).
	for i := 0; ; i++ {
		pctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		_, err := h.daemonInfo(pctx)
		cancel()
		if err == nil {
			break
		}
		if i == 150 {
			return fmt.Errorf("iphone-control daemon is not answering on %s: %v%s", h.socket(), err, lastLine(logPath))
		}
		select {
		case <-daemonExited:
			return exited()
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	mcp, err := mcpclient.Start(dctx, h.sidecarCmd(dctx, "mcp", "--local"))
	if err != nil {
		return err
	}
	defer mcp.Close()
	h.mu.Lock()
	h.mcp = mcp
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		h.mcp = nil
		h.mu.Unlock()
	}()
	if err := checkTools(ctx, mcp); err != nil {
		return err
	}
	h.setStatus("Running")
	t := time.NewTicker(h.cfg.Poll)
	defer t.Stop()
	for {
		if err := h.refresh(ctx); err != nil {
			h.cfg.Log.Info("iOS device poll", "err", err)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-daemonExited:
			return exited()
		case <-mcp.Done():
			return errors.New("iphone-control MCP exited")
		case <-t.C:
		}
	}
}

func (h *Host) client() (*mcpclient.Client, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.mcp == nil {
		return nil, errors.New("iphone-control is not running")
	}
	return h.mcp, nil
}

// structured returns structuredContent, or JSON found in the text content.
func structured(r *mcpclient.ToolResult) map[string]any {
	var m map[string]any
	if len(r.StructuredContent) > 0 && json.Unmarshal(r.StructuredContent, &m) == nil {
		return m
	}
	if json.Unmarshal([]byte(r.Text()), &m) == nil {
		return m
	}
	return map[string]any{}
}

func str(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			switch t := v.(type) {
			case string:
				return t
			case float64:
				return fmt.Sprint(t)
			}
		}
	}
	return ""
}

func num(m map[string]any, keys ...string) (float64, bool) {
	for _, k := range keys {
		if v, ok := m[k].(float64); ok {
			return v, true
		}
	}
	return 0, false
}

func list(m map[string]any, keys ...string) []map[string]any {
	for _, k := range keys {
		if arr, ok := m[k].([]any); ok {
			out := make([]map[string]any, 0, len(arr))
			for _, x := range arr {
				if o, ok := x.(map[string]any); ok {
					out = append(out, o)
				}
			}
			return out
		}
	}
	return nil
}

func (h *Host) refresh(ctx context.Context) error {
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	info, err := h.daemonInfo(cctx)
	if err != nil {
		return err
	}
	h.setStatus(statusLine(info))
	next := map[string]*child{}
	for _, c := range childrenFromDaemon(info, time.Now()) {
		next[c.info.ChildID] = c
	}
	h.mu.Lock()
	changed := !sameChildren(h.children, next)
	for id, c := range next {
		if old := h.children[id]; old != nil && c.info.Screen == nil {
			c.info.Screen = old.info.Screen
		}
	}
	h.children = next
	h.mu.Unlock()
	if changed {
		h.fire()
	}
	return nil
}

// lastLine is the daemon log's last line, for error messages ("" if none).
func lastLine(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	if l := strings.TrimSpace(lines[len(lines)-1]); l != "" {
		return ": " + clip(l, 300)
	}
	return ""
}

func clip(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func childID(udid string) string {
	id := strings.ToLower(strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' {
			return r
		}
		return -1
	}, udid))
	return "ios-" + clip(id, 120)
}

func sameChildren(a, b map[string]*child) bool {
	if len(a) != len(b) {
		return false
	}
	for id, c := range a {
		d := b[id]
		if d == nil || d.info.State != c.info.State || d.info.StateDetail != c.info.StateDetail || d.info.Name != c.info.Name ||
			!sameInt(d.info.ResignDueInDays, c.info.ResignDueInDays) || d.info.OSVersion != c.info.OSVersion {
			return false
		}
	}
	return true
}

func sameInt(a, b *int) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }

// Children is the hello/update children list.
func (h *Host) Children() []wire.Child {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]wire.Child, 0, len(h.children))
	for _, c := range h.children {
		out = append(out, c.info)
	}
	return out
}

// Target returns the command target for a child, or nil.
func (h *Host) Target(childID string) agent.Target {
	h.mu.Lock()
	c := h.children[childID]
	h.mu.Unlock()
	if c == nil {
		return nil
	}
	return &phone{h: h, udid: c.udid, id: childID}
}

// call selects the device and runs one tool, serialized across children.
func (h *Host) call(ctx context.Context, udid, tool string, args map[string]any) (*mcpclient.ToolResult, error) {
	mcp, err := h.client()
	if err != nil {
		return nil, err
	}
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.selected != udid {
		if _, err := mcp.CallTool(ctx, "iphone_select_device", map[string]any{"device": udid}); err != nil {
			return nil, err
		}
		h.selected = udid
	}
	return mcp.CallTool(ctx, tool, args)
}
