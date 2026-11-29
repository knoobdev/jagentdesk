// Package ioshost is the desktop agent's iPhone/iPad host mode: it runs
// iphone-control (MIT) as a sidecar with its own data dir and control socket,
// talks to it over MCP (stdio, socket-only mode) and exposes each connected
// iPhone/iPad as a child device (docs/remote-devices-protocol.md § iOS host).
//
// iphone-control documents tool names and arguments but not full result
// shapes; parsing here is deliberately lenient and covered by a contract test
// against a fake sidecar. Not verified against a real iPhone.
package ioshost

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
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

func (h *Host) globalArgs() []string {
	return []string{"--data-dir", filepath.Join(h.dir(), "data"), "--socket", h.socket(), "--instance", "jagentdesk"}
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
	for _, d := range []string{filepath.Join(h.dir(), "data"), filepath.Dir(h.socket())} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return err
		}
	}
	dctx, stopDaemon := context.WithCancel(ctx)
	defer stopDaemon()
	daemon := exec.CommandContext(dctx, bin, append(h.globalArgs(), "daemon")...)
	logf, _ := os.OpenFile(filepath.Join(h.dir(), "daemon.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if logf != nil {
		defer logf.Close()
		daemon.Stdout, daemon.Stderr = logf, logf
	}
	if err := daemon.Start(); err != nil {
		return fmt.Errorf("start iphone-control daemon: %w", err)
	}
	daemonDone := make(chan error, 1)
	go func() { daemonDone <- daemon.Wait() }()
	// The socket appears once the daemon listens.
	for i := 0; i < 100; i++ {
		if _, err := os.Stat(h.socket()); err == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	mcp, err := mcpclient.Start(dctx, exec.CommandContext(dctx, bin, append(h.globalArgs(), "mcp", "--local")...))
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
		case err := <-daemonDone:
			return fmt.Errorf("iphone-control daemon exited: %v", err)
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

var resignRe = regexp.MustCompile(`(?i)(\d+)\s*day`)

func (h *Host) refresh(ctx context.Context) error {
	mcp, err := h.client()
	if err != nil {
		return err
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	r, err := mcp.CallTool(cctx, "iphone_list_devices", nil)
	if err != nil {
		return err
	}
	devs := list(structured(r), "devices", "items", "result")
	next := map[string]*child{}
	for _, d := range devs {
		udid := str(d, "udid", "UDID", "id")
		if udid == "" {
			continue
		}
		name := str(d, "name", "device_name")
		if name == "" {
			name = "iPhone"
		}
		model := str(d, "model", "product_type", "productType")
		form := "phone"
		if strings.Contains(strings.ToLower(model+name), "ipad") {
			form = "tablet"
		}
		state := "ready"
		lowState := strings.ToLower(str(d, "state", "status", "connection"))
		switch {
		case strings.Contains(lowState, "unlock") || strings.Contains(lowState, "passcode") || strings.Contains(lowState, "password"):
			state = "passcode_needed"
		case strings.Contains(lowState, "resign") || strings.Contains(lowState, "expired"):
			state = "resign_due"
		case strings.Contains(lowState, "unavailable") || strings.Contains(lowState, "disconnected") || strings.Contains(lowState, "offline"):
			state = "unavailable"
		}
		c := wire.Child{ChildID: childID(udid), Name: clip(name, 64), Platform: "ios", FormFactor: form,
			OSVersion: clip(str(d, "ios_version", "iosVersion", "os_version", "version"), 64), Model: clip(model, 64), State: state,
			Capabilities: []string{"screen", "touch", "a11y_tree", "open", "buttons", "wait_for"}}
		if days, ok := num(d, "resign_due_in_days", "resignDueInDays", "profile_days_left"); ok {
			n := int(days)
			c.ResignDueInDays = &n
			if n <= 2 && state == "ready" {
				c.State = "resign_due"
			}
		} else if m := resignRe.FindStringSubmatch(str(d, "signing", "profile")); m != nil {
			var n int
			fmt.Sscan(m[1], &n)
			c.ResignDueInDays = &n
		}
		if w, ok := num(d, "point_width", "width"); ok {
			if hgt, ok := num(d, "point_height", "height"); ok {
				c.Screen = &wire.Screen{Width: int(w), Height: int(hgt)}
				if s, ok := num(d, "scale", "coordinate_scale"); ok {
					c.Screen.Scale = s
				}
			}
		}
		next[c.ChildID] = &child{info: c, udid: udid}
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
		if d == nil || d.info.State != c.info.State || d.info.Name != c.info.Name {
			return false
		}
	}
	return true
}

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
