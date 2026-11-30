//go:build linux

package wayland

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/godbus/dbus/v5"

	"jagentdesk/device-agent/internal/platform"
)

// fakePortal implements the parts of xdg-desktop-portal the backend uses and
// answers every request through a Request.Response signal, as the real one does.
type fakePortal struct {
	conn        *dbus.Conn
	mu          sync.Mutex
	calls       []string
	shot        string
	seenRestore string
}

func (p *fakePortal) respond(sender dbus.Sender, opts map[string]dbus.Variant, results map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	tok, _ := opts["handle_token"].Value().(string)
	path := dbus.ObjectPath(fmt.Sprintf("/org/freedesktop/portal/desktop/request/%s/%s", escapeSender(string(sender)), tok))
	go func() {
		time.Sleep(20 * time.Millisecond)
		_ = p.conn.Emit(path, ifRequest+".Response", uint32(0), results)
	}()
	return path, nil
}

func (p *fakePortal) log(s string) {
	p.mu.Lock()
	p.calls = append(p.calls, s)
	p.mu.Unlock()
}

type rd struct{ p *fakePortal }

func (r rd) CreateSession(sender dbus.Sender, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	r.p.log("CreateSession")
	return r.p.respond(sender, opts, map[string]dbus.Variant{"session_handle": dbus.MakeVariant("/org/freedesktop/portal/desktop/session/1/s1")})
}

func (r rd) SelectDevices(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	if t, ok := opts["restore_token"].Value().(string); ok {
		r.p.mu.Lock()
		r.p.seenRestore = t
		r.p.mu.Unlock()
	}
	r.p.log(fmt.Sprintf("SelectDevices types=%v persist=%v", opts["types"].Value(), opts["persist_mode"].Value()))
	return r.p.respond(sender, opts, map[string]dbus.Variant{})
}

func (r rd) Start(sender dbus.Sender, s dbus.ObjectPath, parent string, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	r.p.log("Start")
	type pair struct{ A, B int32 }
	type stream struct {
		Node  uint32
		Props map[string]dbus.Variant
	}
	streams := []stream{{42, map[string]dbus.Variant{"size": dbus.MakeVariant(pair{1280, 800}), "position": dbus.MakeVariant(pair{0, 0})}}} // a(ua{sv})
	return r.p.respond(sender, opts, map[string]dbus.Variant{"devices": dbus.MakeVariant(uint32(3)), "streams": dbus.MakeVariant(streams), "restore_token": dbus.MakeVariant("tok-123")})
}

func (r rd) NotifyPointerMotionAbsolute(s dbus.ObjectPath, o map[string]dbus.Variant, stream uint32, x, y float64) *dbus.Error {
	r.p.log(fmt.Sprintf("motion %d %.0f,%.0f", stream, x, y))
	return nil
}

func (r rd) NotifyPointerButton(s dbus.ObjectPath, o map[string]dbus.Variant, button int32, state uint32) *dbus.Error {
	r.p.log(fmt.Sprintf("button %#x %d", button, state))
	return nil
}

func (r rd) NotifyPointerAxisDiscrete(s dbus.ObjectPath, o map[string]dbus.Variant, axis uint32, steps int32) *dbus.Error {
	r.p.log(fmt.Sprintf("axis %d %d", axis, steps))
	return nil
}

func (r rd) NotifyKeyboardKeysym(s dbus.ObjectPath, o map[string]dbus.Variant, keysym int32, state uint32) *dbus.Error {
	r.p.log(fmt.Sprintf("keysym %#x %d", keysym, state))
	return nil
}

type sc struct{ p *fakePortal }

func (c sc) SelectSources(sender dbus.Sender, s dbus.ObjectPath, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	c.p.log(fmt.Sprintf("SelectSources types=%v", opts["types"].Value()))
	return c.p.respond(sender, opts, map[string]dbus.Variant{})
}

func (c sc) OpenPipeWireRemote(s dbus.ObjectPath, opts map[string]dbus.Variant) (dbus.UnixFD, *dbus.Error) {
	return 0, dbus.MakeFailedError(fmt.Errorf("no pipewire in the test"))
}

type ss struct{ p *fakePortal }

func (x ss) Screenshot(sender dbus.Sender, parent string, opts map[string]dbus.Variant) (dbus.ObjectPath, *dbus.Error) {
	x.p.log(fmt.Sprintf("Screenshot interactive=%v", opts["interactive"].Value()))
	return x.p.respond(sender, opts, map[string]dbus.Variant{"uri": dbus.MakeVariant("file://" + x.p.shot)})
}

func startBus(t *testing.T) string {
	if _, err := exec.LookPath("dbus-daemon"); err != nil {
		t.Skip("dbus-daemon not installed")
	}
	cmd := exec.Command("dbus-daemon", "--session", "--nofork", "--print-address")
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	buf := make([]byte, 512)
	n, _ := out.Read(buf)
	return strings.TrimSpace(string(buf[:n]))
}

func TestPortalSessionInputAndScreenshot(t *testing.T) {
	addr := startBus(t)
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", addr)
	pconn, err := dbus.Connect(addr)
	if err != nil {
		t.Fatal(err)
	}
	defer pconn.Close()
	p := &fakePortal{conn: pconn}
	dir := t.TempDir()
	p.shot = filepath.Join(dir, "shot.png")
	img := image.NewRGBA(image.Rect(0, 0, 1280, 800))
	img.Set(10, 10, color.RGBA{255, 0, 0, 255})
	f, _ := os.Create(p.shot)
	_ = png.Encode(f, img)
	f.Close()
	_ = pconn.Export(rd{p}, portalPath, ifRemoteDesktop)
	_ = pconn.Export(sc{p}, portalPath, ifScreenCast)
	_ = pconn.Export(ss{p}, portalPath, ifScreenshot)
	if r, err := pconn.RequestName(portalName, dbus.NameFlagDoNotQueue); err != nil || r != dbus.RequestNameReplyPrimaryOwner {
		t.Fatal("name", err)
	}
	tokens := FileTokenStore(dir)
	DefaultTokens = tokens
	w, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if tokens.LoadToken() != "tok-123" {
		t.Fatal("restore token not saved")
	}
	ctx := context.Background()
	ds, _ := w.Displays(ctx)
	if len(ds) != 1 || ds[0].Bounds.W != 1280 {
		t.Fatalf("%+v", ds)
	}
	_ = w.MoveTo(ctx, 100, 200)
	_ = w.Button(ctx, platform.ButtonRight, true)
	_ = w.Button(ctx, platform.ButtonRight, false)
	_ = w.Scroll(ctx, 0, 3)
	k, _ := platform.ParseKey("ctrl")
	_ = w.Key(ctx, k, true)
	_ = w.TypeText(ctx, "ữ")
	shot, err := w.Capture(ctx, "0", &platform.Rect{X: 0, Y: 0, W: 64, H: 64})
	if err != nil || shot.Bounds().Dx() != 64 {
		t.Fatalf("capture %v", err)
	}
	p.mu.Lock()
	got := strings.Join(p.calls, "|")
	p.mu.Unlock()
	for _, want := range []string{"CreateSession", "SelectDevices types=3 persist=2", "SelectSources types=1", "Start",
		"motion 42 100,200", "button 0x111 1", "button 0x111 0", "axis 0 3", "keysym 0xffe3 1", "keysym 0x1001eef 1", "Screenshot interactive=false"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
	if _, err := os.Stat(p.shot); !os.IsNotExist(err) {
		t.Fatal("screenshot file left behind")
	}
	// A second start sends the saved token so the owner is not asked again.
	w2, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	w2.Close()
	p.mu.Lock()
	seenRestore := p.seenRestore
	p.mu.Unlock()
	if seenRestore != "tok-123" {
		t.Fatalf("restore token not sent: %q", seenRestore)
	}
}
