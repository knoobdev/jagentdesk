// Package atspi reads the Linux accessibility tree over the AT-SPI2 D-Bus
// (godbus, BSD-2). Works on X11 and Wayland for GTK, Qt, Firefox, Chromium
// and LibreOffice apps that have accessibility on.
package atspi

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"

	"jagentdesk/device-agent/internal/platform"
)

const (
	ifaceAccessible = "org.a11y.atspi.Accessible"
	ifaceComponent  = "org.a11y.atspi.Component"
	ifaceText       = "org.a11y.atspi.Text"
	registryName    = "org.a11y.atspi.Registry"
	rootPath        = "/org/a11y/atspi/accessible/root"

	stateEnabled  = 8
	stateFocused  = 12
	stateShowing  = 25
	stateDefunct  = 5
	coordsScreen  = 0
	callTimeout   = 2 * time.Second
	maxTextLength = 2000
)

type ref struct {
	Name string
	Path dbus.ObjectPath
}

// Tree is the AT-SPI accessibility reader.
type Tree struct {
	mu   sync.Mutex
	conn *dbus.Conn
}

func New() *Tree { return &Tree{} }

func (t *Tree) bus(ctx context.Context) (*dbus.Conn, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.conn != nil && t.conn.Connected() {
		return t.conn, nil
	}
	session, err := dbus.ConnectSessionBus()
	if err != nil {
		return nil, fmt.Errorf("atspi: session bus: %w", err)
	}
	defer session.Close()
	var addr string
	if err := session.Object("org.a11y.Bus", "/org/a11y/bus").CallWithContext(ctx, "org.a11y.Bus.GetAddress", 0).Store(&addr); err != nil {
		return nil, fmt.Errorf("atspi: accessibility bus not running: %w", err)
	}
	conn, err := dbus.Connect(addr)
	if err != nil {
		return nil, fmt.Errorf("atspi: connect %s: %w", addr, err)
	}
	t.conn = conn
	return conn, nil
}

func (t *Tree) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.conn != nil {
		return t.conn.Close()
	}
	return nil
}

type walker struct {
	ctx   context.Context
	conn  *dbus.Conn
	count int
	max   int
}

func (w *walker) call(r ref, method string, args ...any) *dbus.Call {
	ctx, cancel := context.WithTimeout(w.ctx, callTimeout)
	defer cancel()
	return w.conn.Object(r.Name, r.Path).CallWithContext(ctx, method, 0, args...)
}

func (w *walker) prop(r ref, iface, name string) (dbus.Variant, error) {
	var v dbus.Variant
	err := w.call(r, "org.freedesktop.DBus.Properties.Get", iface, name).Store(&v)
	return v, err
}

func (t *Tree) Tree(ctx context.Context, opts platform.TreeOptions) (*platform.Node, error) {
	conn, err := t.bus(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", platform.ErrUnsupported, err)
	}
	max := opts.MaxNodes
	if max <= 0 {
		max = 2000
	}
	w := &walker{ctx: ctx, conn: conn, max: max}
	root := &platform.Node{Role: "desktop", Name: "desktop"}
	var apps []ref
	if err := w.call(ref{registryName, rootPath}, ifaceAccessible+".GetChildren").Store(&apps); err != nil {
		return nil, fmt.Errorf("atspi: list applications: %w", err)
	}
	for _, app := range apps {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if w.count >= w.max {
			break
		}
		name := ""
		if v, err := w.prop(app, ifaceAccessible, "Name"); err == nil {
			name, _ = v.Value().(string)
		}
		n := &platform.Node{Role: "application", Name: name, App: name}
		w.count++
		w.children(app, n, name, 1, opts.MaxDepth)
		if len(n.Children) > 0 {
			root.Children = append(root.Children, n)
		}
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return nil, ctx.Err()
	}
	return platform.FilterTree(root, platform.TreeOptions{Filter: opts.Filter, MaxNodes: opts.MaxNodes}), nil
}

func (w *walker) children(r ref, parent *platform.Node, app string, depth, maxDepth int) {
	if maxDepth > 0 && depth >= maxDepth {
		return
	}
	var kids []ref
	if err := w.call(r, ifaceAccessible+".GetChildren").Store(&kids); err != nil {
		return
	}
	for _, k := range kids {
		if w.count >= w.max || w.ctx.Err() != nil {
			return
		}
		n, showing := w.node(k, app)
		if n == nil || !showing {
			continue
		}
		w.count++
		w.children(k, n, app, depth+1, maxDepth)
		parent.Children = append(parent.Children, n)
	}
}

func hasState(states []uint32, bit int) bool {
	word, b := bit/32, uint(bit%32)
	return word < len(states) && states[word]&(1<<b) != 0
}

func (w *walker) node(r ref, app string) (*platform.Node, bool) {
	var states []uint32
	if err := w.call(r, ifaceAccessible+".GetState").Store(&states); err != nil || hasState(states, stateDefunct) {
		return nil, false
	}
	if !hasState(states, stateShowing) {
		return nil, false
	}
	n := &platform.Node{App: app, Focused: hasState(states, stateFocused)}
	en := hasState(states, stateEnabled)
	n.Enabled = &en
	_ = w.call(r, ifaceAccessible+".GetRoleName").Store(&n.Role)
	n.Role = strings.ReplaceAll(n.Role, " ", "_")
	if v, err := w.prop(r, ifaceAccessible, "Name"); err == nil {
		n.Name, _ = v.Value().(string)
	}
	var ifaces []string
	_ = w.call(r, ifaceAccessible+".GetInterfaces").Store(&ifaces)
	for _, i := range ifaces {
		switch i {
		case ifaceComponent:
			var ext struct{ X, Y, W, H int32 } // (iiii)
			if err := w.call(r, ifaceComponent+".GetExtents", uint32(coordsScreen)).Store(&ext); err == nil {
				n.Bounds = &platform.Rect{X: int(ext.X), Y: int(ext.Y), W: int(ext.W), H: int(ext.H)}
			}
		case ifaceText:
			if n.Role == "text" || n.Role == "entry" || n.Role == "paragraph" || n.Role == "password_text" {
				if n.Role == "password_text" {
					n.Value = "••••"
					continue
				}
				var txt string
				if err := w.call(r, ifaceText+".GetText", int32(0), int32(maxTextLength)).Store(&txt); err == nil {
					n.Value = txt
				}
			}
		}
	}
	return n, true
}
