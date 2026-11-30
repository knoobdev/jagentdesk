//go:build darwin

package darwin

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=13.0
#cgo LDFLAGS: -mmacosx-version-min=13.0 -framework Foundation -framework AppKit -framework CoreGraphics -framework ApplicationServices -framework ScreenCaptureKit -framework CoreMedia
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"unicode/utf16"
	"unsafe"

	"jagentdesk/device-agent/internal/platform"
)

// Mac is the macOS backend. Input and the AX tree need the Accessibility
// grant; capture needs Screen Recording. Both are the owner's choice in
// System Settings → Privacy & Security.
type Mac struct {
	mu      sync.Mutex
	clicks  ClickCounter
	pressed map[platform.Button]bool
	flags   uint64
	lastX   float64
	lastY   float64
}

func New() *Mac { return &Mac{pressed: map[platform.Button]bool{}} }

func (m *Mac) Backend() platform.Backend {
	return platform.Backend{Name: "macos", Screen: m, Input: m, A11y: m, Opener: m, Cursor: m, Clipboard: m, Permissions: m.Permissions, RequestPermissions: m.RequestPermissions, Close: func() error { return nil }}
}

// Permissions reports the two grants the owner has to give.
func (m *Mac) Permissions() []platform.PermissionStatus {
	return []platform.PermissionStatus{
		{Name: "Screen Recording", Granted: bool(C.jad_screen_permission()), Hint: "System Settings → Privacy & Security → Screen & System Audio Recording → turn on JAgentDesk Device Agent"},
		{Name: "Accessibility", Granted: bool(C.jad_accessibility_permission()), Hint: "System Settings → Privacy & Security → Accessibility → turn on JAgentDesk Device Agent"},
	}
}

// RequestPermissions shows the system prompts (first run, owner present).
func (m *Mac) RequestPermissions() { C.jad_request_permissions() }

func monitors() []Monitor {
	var buf [16]C.jad_display
	n := int(C.jad_displays(&buf[0], 16))
	out := make([]Monitor, 0, n)
	for i := 0; i < n; i++ {
		d := buf[i]
		out = append(out, Monitor{ID: uint32(d.id), PtX: float64(d.x), PtY: float64(d.y), PtW: float64(d.w), PtH: float64(d.h),
			PixelW: int(d.pixelW), PixelH: int(d.pixelH), Main: d.main != 0})
	}
	return out
}

func (m *Mac) Displays(context.Context) ([]platform.Display, error) {
	ms := monitors()
	if len(ms) == 0 {
		return nil, errors.New("macos: no active display")
	}
	lay := Layout(ms)
	out := make([]platform.Display, len(ms))
	for i, mo := range ms {
		out[i] = platform.Display{ID: fmt.Sprint(mo.ID), Bounds: lay[i], Scale: mo.Scale(), Primary: mo.Main}
	}
	return out, nil
}

func (m *Mac) Capture(_ context.Context, displayID string, region *platform.Rect) (image.Image, error) {
	var id uint32
	var mon *Monitor
	ms := monitors()
	for i := range ms {
		if fmt.Sprint(ms[i].ID) == displayID {
			id, mon = ms[i].ID, &ms[i]
		}
	}
	if mon == nil {
		return nil, fmt.Errorf("macos: display %s not found", displayID)
	}
	r := platform.Rect{W: mon.PixelW, H: mon.PixelH}
	if region != nil {
		r = region.Intersect(r)
	}
	var buf *C.uchar
	var w, h, stride C.int
	switch C.jad_capture(C.uint32_t(id), C.int(r.X), C.int(r.Y), C.int(r.W), C.int(r.H), &buf, &w, &h, &stride) {
	case 0:
	case 1:
		return nil, fmt.Errorf("%w: Screen Recording is off for the device agent", platform.ErrPermission)
	default:
		return nil, errors.New("macos: screen capture failed")
	}
	defer C.free(unsafe.Pointer(buf))
	img := image.NewRGBA(image.Rect(0, 0, int(w), int(h)))
	copy(img.Pix, unsafe.Slice((*byte)(unsafe.Pointer(buf)), int(stride)*int(h)))
	return img, nil
}

func (m *Mac) requireAX() error {
	if !bool(C.jad_accessibility_permission()) {
		return fmt.Errorf("%w: Accessibility is off for the device agent", platform.ErrPermission)
	}
	return nil
}

// CGEventType values.
const (
	evLeftDown, evLeftUp, evRightDown, evRightUp, evMoved = 1, 2, 3, 4, 5
	evLeftDragged, evRightDragged                         = 6, 7
	evOtherDown, evOtherUp, evOtherDragged                = 25, 26, 27
)

func (m *Mac) MoveTo(_ context.Context, x, y int) error {
	if err := m.requireAX(); err != nil {
		return err
	}
	px, py, err := ToPoints(monitors(), x, y)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	typ, btn := evMoved, 0
	switch {
	case m.pressed[platform.ButtonLeft]:
		typ = evLeftDragged
	case m.pressed[platform.ButtonRight]:
		typ, btn = evRightDragged, 1
	case m.pressed[platform.ButtonMiddle]:
		typ, btn = evOtherDragged, 2
	}
	m.lastX, m.lastY = px, py
	C.jad_mouse(C.int(typ), C.double(px), C.double(py), C.int(btn), 0)
	return nil
}

func (m *Mac) Button(_ context.Context, b platform.Button, down bool) error {
	if err := m.requireAX(); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	var typ, btn int
	switch b {
	case platform.ButtonRight:
		typ, btn = evRightUp, 1
		if down {
			typ = evRightDown
		}
	case platform.ButtonMiddle:
		typ, btn = evOtherUp, 2
		if down {
			typ = evOtherDown
		}
	default:
		b = platform.ButtonLeft
		typ = evLeftUp
		if down {
			typ = evLeftDown
		}
	}
	state := m.clicks.count
	if down {
		state = m.clicks.Press(b, m.lastX, m.lastY)
	}
	m.pressed[b] = down
	C.jad_mouse(C.int(typ), C.double(m.lastX), C.double(m.lastY), C.int(btn), C.int(state))
	return nil
}

func (m *Mac) Scroll(_ context.Context, dx, dy int) error {
	if err := m.requireAX(); err != nil {
		return err
	}
	// CoreGraphics: positive wheel1 scrolls up/content down; the wire's positive dy is "down".
	C.jad_scroll(C.int(-dy), C.int(-dx))
	return nil
}

func (m *Mac) Key(_ context.Context, k platform.Key, down bool) error {
	if err := m.requireAX(); err != nil {
		return err
	}
	code, shift, err := KeyCode(k)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if f := ModifierFlag(k); f != 0 {
		if down {
			m.flags |= f
		} else {
			m.flags &^= f
		}
	}
	flags := m.flags
	if shift {
		flags |= FlagShift
	}
	C.jad_key(C.uint16_t(code), boolInt(down), C.uint64_t(flags))
	return nil
}

func boolInt(b bool) C.int {
	if b {
		return 1
	}
	return 0
}

// TypeText sends Unicode strings directly, independent of the keyboard layout.
func (m *Mac) TypeText(ctx context.Context, text string) error {
	if err := m.requireAX(); err != nil {
		return err
	}
	for _, line := range strings.SplitAfter(text, "\n") {
		if err := ctx.Err(); err != nil {
			return err
		}
		body := strings.TrimSuffix(line, "\n")
		if body != "" {
			u := utf16.Encode([]rune(body))
			C.jad_unicode((*C.uint16_t)(unsafe.Pointer(&u[0])), C.int(len(u)))
		}
		if strings.HasSuffix(line, "\n") {
			C.jad_key(0x24, 1, 0)
			C.jad_key(0x24, 0, 0)
		}
	}
	return nil
}

type axNode struct {
	Role     string    `json:"role"`
	Name     string    `json:"name"`
	Value    string    `json:"value"`
	App      string    `json:"app"`
	X        *float64  `json:"x"`
	Y        *float64  `json:"y"`
	W        *float64  `json:"w"`
	H        *float64  `json:"h"`
	Focused  bool      `json:"focused"`
	Enabled  *bool     `json:"enabled"`
	Children []*axNode `json:"children"`
}

func (m *Mac) Tree(_ context.Context, opts platform.TreeOptions) (*platform.Node, error) {
	if err := m.requireAX(); err != nil {
		return nil, err
	}
	max := opts.MaxNodes
	if max <= 0 {
		max = 2000
	}
	focused := 0
	if opts.FocusedAppOnly {
		focused = 1
	}
	cs := C.jad_ax_tree(C.int(max), C.int(focused))
	if cs == nil {
		return nil, errors.New("macos: accessibility tree unavailable")
	}
	defer C.free(unsafe.Pointer(cs))
	var apps []*axNode
	if err := json.Unmarshal([]byte(C.GoString(cs)), &apps); err != nil {
		return nil, err
	}
	ms := monitors()
	var conv func(a *axNode) *platform.Node
	conv = func(a *axNode) *platform.Node {
		n := &platform.Node{Role: a.Role, Name: a.Name, Value: a.Value, App: a.App, Focused: a.Focused, Enabled: a.Enabled}
		if a.X != nil && a.W != nil {
			x0, y0 := ToPixels(ms, *a.X, *a.Y)
			x1, y1 := ToPixels(ms, *a.X+*a.W, *a.Y+*a.H)
			n.Bounds = &platform.Rect{X: x0, Y: y0, W: x1 - x0, H: y1 - y0}
		}
		for _, c := range a.Children {
			n.Children = append(n.Children, conv(c))
		}
		return n
	}
	root := &platform.Node{Role: "desktop", Name: "desktop"}
	for _, a := range apps {
		root.Children = append(root.Children, conv(a))
	}
	return platform.FilterTree(root, platform.TreeOptions{Filter: opts.Filter, MaxNodes: max}), nil
}

func (m *Mac) OpenURL(ctx context.Context, raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto") {
		return fmt.Errorf("refusing to open %q", raw)
	}
	return exec.CommandContext(ctx, "/usr/bin/open", raw).Run()
}

func (m *Mac) OpenApp(ctx context.Context, app string) error {
	if strings.HasPrefix(app, "-") {
		return fmt.Errorf("invalid app name %q", app)
	}
	args := []string{"-a", app}
	if strings.Count(app, ".") >= 2 && !strings.Contains(app, "/") && !strings.Contains(app, " ") {
		args = []string{"-b", app} // bundle id, e.g. com.apple.TextEdit
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/open", args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("open %s: %s", app, strings.TrimSpace(string(out)))
	}
	return nil
}
