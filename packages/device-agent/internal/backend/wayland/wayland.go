//go:build linux

// Package wayland controls a Wayland session through xdg-desktop-portal:
// RemoteDesktop (pointer + keyboard) combined with ScreenCast (one monitor),
// persisted with a restore_token so the owner approves once. Frames come from
// the portal's PipeWire stream through a GStreamer subprocess (gst-launch-1.0,
// a separate process, never linked), or from the Screenshot portal when
// GStreamer's PipeWire plugin is missing.
package wayland

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"

	"jagentdesk/device-agent/internal/backend/keysym"
	"jagentdesk/device-agent/internal/platform"
)

const (
	portalName      = "org.freedesktop.portal.Desktop"
	portalPath      = "/org/freedesktop/portal/desktop"
	ifRemoteDesktop = "org.freedesktop.portal.RemoteDesktop"
	ifScreenCast    = "org.freedesktop.portal.ScreenCast"
	ifScreenshot    = "org.freedesktop.portal.Screenshot"
	ifRequest       = "org.freedesktop.portal.Request"

	devKeyboard    = 1
	devPointer     = 2
	sourceMonitor  = 1
	cursorEmbedded = 2
	persistForever = 2

	btnLeft   = 0x110
	btnRight  = 0x111
	btnMiddle = 0x112
)

// TokenStore keeps the portal restore token between runs.
type TokenStore interface {
	LoadToken() string
	SaveToken(string)
}

type fileToken struct{ path string }

func (f fileToken) LoadToken() string {
	b, _ := os.ReadFile(f.path)
	return string(bytes.TrimSpace(b))
}

func (f fileToken) SaveToken(t string) { _ = os.WriteFile(f.path, []byte(t), 0o600) }

// FileTokenStore stores the token in dir/wayland-restore-token.
func FileTokenStore(dir string) TokenStore {
	return fileToken{filepath.Join(dir, "wayland-restore-token")}
}

// DefaultTokens is set by the app before Open (state dir).
var DefaultTokens TokenStore

type W struct {
	mu      sync.Mutex
	conn    *dbus.Conn
	portal  dbus.BusObject
	session dbus.ObjectPath
	stream  uint32
	width   int
	height  int
	posX    int
	posY    int
	pwFD    *os.File
	tokens  TokenStore
	seq     int
}

// Open starts the portal session; the first time the desktop asks the owner.
func Open() (*W, error) {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return nil, fmt.Errorf("wayland: session bus: %w", err)
	}
	w := &W{conn: conn, portal: conn.Object(portalName, portalPath), tokens: DefaultTokens}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	if err := w.start(ctx); err != nil {
		conn.Close()
		return nil, err
	}
	return w, nil
}

func (w *W) Backend() platform.Backend {
	return platform.Backend{Name: "wayland", Screen: w, Input: w, Close: w.Close}
}

func (w *W) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.session != "" {
		_ = w.conn.Object(portalName, w.session).Call("org.freedesktop.portal.Session.Close", 0).Err
	}
	if w.pwFD != nil {
		w.pwFD.Close()
	}
	return w.conn.Close()
}

func (w *W) token() string {
	w.seq++
	return "jad" + strconv.Itoa(os.Getpid()) + "_" + strconv.Itoa(w.seq)
}

// request calls a portal method that answers through a Request object.
func (w *W) request(ctx context.Context, method string, opts map[string]dbus.Variant, args ...any) (map[string]dbus.Variant, error) {
	tok := w.token()
	opts["handle_token"] = dbus.MakeVariant(tok)
	sender := w.conn.Names()[0]
	path := dbus.ObjectPath(fmt.Sprintf("/org/freedesktop/portal/desktop/request/%s/%s", escapeSender(sender), tok))
	if err := w.conn.AddMatchSignal(dbus.WithMatchObjectPath(path), dbus.WithMatchInterface(ifRequest), dbus.WithMatchMember("Response")); err != nil {
		return nil, err
	}
	defer w.conn.RemoveMatchSignal(dbus.WithMatchObjectPath(path), dbus.WithMatchInterface(ifRequest), dbus.WithMatchMember("Response"))
	sig := make(chan *dbus.Signal, 4)
	w.conn.Signal(sig)
	defer w.conn.RemoveSignal(sig)
	call := w.portal.CallWithContext(ctx, method, 0, append(args, opts)...)
	if call.Err != nil {
		return nil, fmt.Errorf("wayland: %s: %w", method, call.Err)
	}
	for {
		select {
		case s := <-sig:
			if s.Path != path || len(s.Body) < 2 {
				continue
			}
			code, _ := s.Body[0].(uint32)
			results, _ := s.Body[1].(map[string]dbus.Variant)
			switch code {
			case 0:
				return results, nil
			case 1:
				return nil, fmt.Errorf("wayland: the owner did not allow screen sharing (%s)", method)
			default:
				return nil, fmt.Errorf("wayland: %s failed", method)
			}
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func escapeSender(s string) string {
	b := []byte(s)
	if len(b) > 0 && b[0] == ':' {
		b = b[1:]
	}
	for i := range b {
		if b[i] == '.' {
			b[i] = '_'
		}
	}
	return string(b)
}

func (w *W) start(ctx context.Context) error {
	res, err := w.request(ctx, ifRemoteDesktop+".CreateSession", map[string]dbus.Variant{"session_handle_token": dbus.MakeVariant(w.token())})
	if err != nil {
		return err
	}
	sh, _ := res["session_handle"].Value().(string)
	if sh == "" {
		return errors.New("wayland: no session handle")
	}
	w.session = dbus.ObjectPath(sh)
	devOpts := map[string]dbus.Variant{"types": dbus.MakeVariant(uint32(devKeyboard | devPointer)), "persist_mode": dbus.MakeVariant(uint32(persistForever))}
	if w.tokens != nil {
		if t := w.tokens.LoadToken(); t != "" {
			devOpts["restore_token"] = dbus.MakeVariant(t)
		}
	}
	if _, err := w.request(ctx, ifRemoteDesktop+".SelectDevices", devOpts, w.session); err != nil {
		return err
	}
	if _, err := w.request(ctx, ifScreenCast+".SelectSources", map[string]dbus.Variant{
		"types": dbus.MakeVariant(uint32(sourceMonitor)), "multiple": dbus.MakeVariant(false), "cursor_mode": dbus.MakeVariant(uint32(cursorEmbedded)),
	}, w.session); err != nil {
		return err
	}
	res, err = w.request(ctx, ifRemoteDesktop+".Start", map[string]dbus.Variant{}, w.session, "")
	if err != nil {
		return err
	}
	if t, ok := res["restore_token"].Value().(string); ok && t != "" && w.tokens != nil {
		w.tokens.SaveToken(t)
	}
	// streams is a(ua{sv}); godbus decodes each struct as []any.
	var first []any
	switch v := res["streams"].Value().(type) {
	case [][]any:
		if len(v) > 0 {
			first = v[0]
		}
	case []any:
		if len(v) > 0 {
			first, _ = v[0].([]any)
		}
	}
	if len(first) < 2 {
		return errors.New("wayland: the portal returned no screen stream")
	}
	node, _ := first[0].(uint32)
	props, _ := first[1].(map[string]dbus.Variant)
	w.stream = node
	w.width, w.height = pair(props["size"])
	w.posX, w.posY = pair(props["position"])
	var fd dbus.UnixFD
	if err := w.conn.Object(portalName, portalPath).CallWithContext(ctx, ifScreenCast+".OpenPipeWireRemote", 0, w.session, map[string]dbus.Variant{}).Store(&fd); err == nil {
		w.pwFD = os.NewFile(uintptr(fd), "pipewire")
	}
	return nil
}

// pair reads an (ii) struct property.
func pair(v dbus.Variant) (int, int) {
	if a, ok := v.Value().([]any); ok && len(a) == 2 {
		x, _ := a[0].(int32)
		y, _ := a[1].(int32)
		return int(x), int(y)
	}
	return 0, 0
}

// ---------------------------------------------------------------- screen

func (w *W) Displays(context.Context) ([]platform.Display, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.width == 0 {
		return nil, errors.New("wayland: unknown stream size")
	}
	return []platform.Display{{ID: "0", Name: "portal", Primary: true, Scale: 1,
		Bounds: platform.Rect{X: 0, Y: 0, W: w.width, H: w.height}}}, nil
}

func (w *W) Capture(ctx context.Context, displayID string, region *platform.Rect) (image.Image, error) {
	img, err := w.grab(ctx)
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	w.mu.Lock()
	if b.Dx() != w.width || b.Dy() != w.height {
		w.width, w.height = b.Dx(), b.Dy()
	}
	w.mu.Unlock()
	if region == nil {
		return img, nil
	}
	r := region.Intersect(platform.Rect{W: b.Dx(), H: b.Dy()})
	if sub, ok := img.(interface {
		SubImage(image.Rectangle) image.Image
	}); ok {
		return sub.SubImage(image.Rect(b.Min.X+r.X, b.Min.Y+r.Y, b.Min.X+r.X+r.W, b.Min.Y+r.Y+r.H)), nil
	}
	return nil, errors.New("wayland: cannot crop frame")
}

func (w *W) grab(ctx context.Context) (image.Image, error) {
	if gst, err := exec.LookPath("gst-launch-1.0"); err == nil && w.pwFD != nil {
		img, err := w.grabPipeWire(ctx, gst)
		if err == nil {
			return img, nil
		}
	}
	return w.grabScreenshotPortal(ctx)
}

// grabPipeWire reads one frame of the portal stream as PNG via GStreamer.
func (w *W) grabPipeWire(ctx context.Context, gst string) (image.Image, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, gst, "-q", "pipewiresrc", "fd=3", "path="+strconv.Itoa(int(w.stream)), "num-buffers=1", "do-timestamp=true",
		"!", "videoconvert", "!", "pngenc", "snapshot=true", "!", "fdsink", "fd=1")
	cmd.ExtraFiles = []*os.File{w.pwFD}
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("wayland: gstreamer frame: %w", err)
	}
	return png.Decode(bytes.NewReader(out))
}

// grabScreenshotPortal asks the Screenshot portal (non-interactive) and deletes the file.
func (w *W) grabScreenshotPortal(ctx context.Context) (image.Image, error) {
	res, err := w.request(ctx, ifScreenshot+".Screenshot", map[string]dbus.Variant{"interactive": dbus.MakeVariant(false)}, "")
	if err != nil {
		return nil, fmt.Errorf("%w: %v", platform.ErrPermission, err)
	}
	uri, _ := res["uri"].Value().(string)
	u, err := url.Parse(uri)
	if err != nil || u.Scheme != "file" {
		return nil, errors.New("wayland: screenshot portal returned no file")
	}
	defer os.Remove(u.Path)
	f, err := os.Open(u.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	return img, err
}

// ---------------------------------------------------------------- input

func (w *W) notify(method string, args ...any) error {
	w.mu.Lock()
	session := w.session
	w.mu.Unlock()
	all := append([]any{session, map[string]dbus.Variant{}}, args...)
	return w.portal.Call(ifRemoteDesktop+"."+method, 0, all...).Err
}

func (w *W) MoveTo(_ context.Context, x, y int) error {
	return w.notify("NotifyPointerMotionAbsolute", w.stream, float64(x-w.posX), float64(y-w.posY))
}

func (w *W) Button(_ context.Context, b platform.Button, down bool) error {
	code := int32(btnLeft)
	switch b {
	case platform.ButtonRight:
		code = btnRight
	case platform.ButtonMiddle:
		code = btnMiddle
	}
	state := uint32(0)
	if down {
		state = 1
	}
	return w.notify("NotifyPointerButton", code, state)
}

func (w *W) Scroll(_ context.Context, dx, dy int) error {
	if dy != 0 {
		if err := w.notify("NotifyPointerAxisDiscrete", uint32(0), int32(dy)); err != nil {
			return err
		}
	}
	if dx != 0 {
		return w.notify("NotifyPointerAxisDiscrete", uint32(1), int32(dx))
	}
	return nil
}

func (w *W) Key(_ context.Context, k platform.Key, down bool) error {
	ks, err := keysym.Of(k)
	if err != nil {
		return err
	}
	state := uint32(0)
	if down {
		state = 1
	}
	return w.notify("NotifyKeyboardKeysym", int32(ks), state)
}

func (w *W) TypeText(ctx context.Context, text string) error {
	for _, r := range text {
		if err := ctx.Err(); err != nil {
			return err
		}
		ks := keysym.Rune(r)
		if err := w.notify("NotifyKeyboardKeysym", int32(ks), uint32(1)); err != nil {
			return err
		}
		if err := w.notify("NotifyKeyboardKeysym", int32(ks), uint32(0)); err != nil {
			return err
		}
	}
	return nil
}
