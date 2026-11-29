// Package x11 captures and controls an X11 display with the core protocol
// (GetImage) and the XTEST extension. Pure Go (jezek/xgb, BSD-3), no cgo, so
// the Linux build cross-compiles and runs against Xvfb in tests.
package x11

import (
	"context"
	"errors"
	"fmt"
	"image"
	"sync"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/randr"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"

	"jagentdesk/device-agent/internal/platform"
)

const (
	keyPress      = 2
	keyRelease    = 3
	buttonPress   = 4
	buttonRelease = 5
	motionNotify  = 6
	noSymbol      = 0
)

// X is one connection to an X server.
type X struct {
	mu     sync.Mutex
	conn   *xgb.Conn
	screen *xproto.ScreenInfo
	randr  bool

	minKC, maxKC xproto.Keycode
	perKC        int
	keysyms      []xproto.Keysym // (maxKC-minKC+1)*perKC
	scratch      xproto.Keycode  // spare keycode remapped for unmapped characters
	scratchSym   xproto.Keysym
}

// Open connects to display ("" = $DISPLAY) and checks XTEST.
func Open(display string) (*X, error) {
	conn, err := xgb.NewConnDisplay(display)
	if err != nil {
		return nil, fmt.Errorf("x11: connect %q: %w", display, err)
	}
	if err := xtest.Init(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("x11: XTEST extension missing: %w", err)
	}
	x := &X{conn: conn, screen: xproto.Setup(conn).DefaultScreen(conn)}
	x.randr = randr.Init(conn) == nil
	if err := x.loadKeymap(); err != nil {
		conn.Close()
		return nil, err
	}
	return x, nil
}

// Backend returns the platform backend for this connection.
func (x *X) Backend() platform.Backend {
	return platform.Backend{Name: "x11", Screen: x, Input: x, Close: x.Close}
}

func (x *X) Close() error {
	x.mu.Lock()
	defer x.mu.Unlock()
	x.restoreScratch()
	x.conn.Close()
	return nil
}

func (x *X) loadKeymap() error {
	setup := xproto.Setup(x.conn)
	x.minKC, x.maxKC = setup.MinKeycode, setup.MaxKeycode
	count := byte(int(x.maxKC) - int(x.minKC) + 1)
	r, err := xproto.GetKeyboardMapping(x.conn, x.minKC, count).Reply()
	if err != nil {
		return fmt.Errorf("x11: keyboard mapping: %w", err)
	}
	x.perKC = int(r.KeysymsPerKeycode)
	x.keysyms = r.Keysyms
	// Highest keycode with no symbols is the scratch key (xdotool's approach).
	for kc := int(x.maxKC); kc >= int(x.minKC); kc-- {
		empty := true
		for i := 0; i < x.perKC; i++ {
			if x.keysyms[(kc-int(x.minKC))*x.perKC+i] != noSymbol {
				empty = false
				break
			}
		}
		if empty {
			x.scratch = xproto.Keycode(kc)
			break
		}
	}
	return nil
}

// ---------------------------------------------------------------- screen

func (x *X) Displays(context.Context) ([]platform.Display, error) {
	x.mu.Lock()
	defer x.mu.Unlock()
	root := x.screen.Root
	if x.randr {
		if r, err := randr.GetMonitors(x.conn, root, true).Reply(); err == nil && len(r.Monitors) > 0 {
			out := make([]platform.Display, 0, len(r.Monitors))
			for i, m := range r.Monitors {
				name := ""
				if a, err := xproto.GetAtomName(x.conn, m.Name).Reply(); err == nil {
					name = a.Name
				}
				out = append(out, platform.Display{
					ID: fmt.Sprint(i), Name: name, Scale: 1, Primary: m.Primary || (i == 0 && !anyPrimary(r.Monitors)),
					Bounds: platform.Rect{X: int(m.X), Y: int(m.Y), W: int(m.Width), H: int(m.Height)},
				})
			}
			return out, nil
		}
	}
	return []platform.Display{{ID: "0", Name: "screen", Scale: 1, Primary: true,
		Bounds: platform.Rect{W: int(x.screen.WidthInPixels), H: int(x.screen.HeightInPixels)}}}, nil
}

func anyPrimary(ms []randr.MonitorInfo) bool {
	for _, m := range ms {
		if m.Primary {
			return true
		}
	}
	return false
}

func (x *X) Capture(ctx context.Context, displayID string, region *platform.Rect) (image.Image, error) {
	ds, err := x.Displays(ctx)
	if err != nil {
		return nil, err
	}
	var d *platform.Display
	for i := range ds {
		if ds[i].ID == displayID {
			d = &ds[i]
		}
	}
	if d == nil {
		return nil, fmt.Errorf("x11: display %q not found", displayID)
	}
	r := platform.Rect{W: d.Bounds.W, H: d.Bounds.H}
	if region != nil {
		r = region.Intersect(r)
	}
	if r.Empty() {
		return nil, errors.New("x11: empty capture region")
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	reply, err := xproto.GetImage(x.conn, xproto.ImageFormatZPixmap, xproto.Drawable(x.screen.Root),
		int16(d.Bounds.X+r.X), int16(d.Bounds.Y+r.Y), uint16(r.W), uint16(r.H), 0xffffffff).Reply()
	if err != nil {
		return nil, fmt.Errorf("x11: GetImage: %w", err)
	}
	return x.toRGBA(reply.Data, r.W, r.H)
}

func (x *X) toRGBA(data []byte, w, h int) (image.Image, error) {
	setup := xproto.Setup(x.conn)
	bpp := 0
	pad := 32
	for _, f := range setup.PixmapFormats {
		if f.Depth == x.screen.RootDepth {
			bpp, pad = int(f.BitsPerPixel), int(f.ScanlinePad)
		}
	}
	if bpp != 32 {
		return nil, fmt.Errorf("x11: unsupported root depth %d (%d bpp)", x.screen.RootDepth, bpp)
	}
	stride := ((w*bpp + pad - 1) / pad) * pad / 8
	if len(data) < stride*h {
		return nil, fmt.Errorf("x11: short image (%d < %d)", len(data), stride*h)
	}
	lsb := setup.ImageByteOrder == xproto.ImageOrderLSBFirst
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		src := data[y*stride : y*stride+w*4]
		dst := img.Pix[y*img.Stride : y*img.Stride+w*4]
		for i := 0; i < w*4; i += 4 {
			if lsb { // B G R X
				dst[i], dst[i+1], dst[i+2] = src[i+2], src[i+1], src[i]
			} else { // X R G B
				dst[i], dst[i+1], dst[i+2] = src[i+1], src[i+2], src[i+3]
			}
			dst[i+3] = 0xff
		}
	}
	return img, nil
}

// ---------------------------------------------------------------- input

func (x *X) fake(typ, detail byte, rx, ry int16) error {
	return xtest.FakeInputChecked(x.conn, typ, detail, 0, x.screen.Root, rx, ry, 0).Check()
}

func (x *X) MoveTo(_ context.Context, px, py int) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.fake(motionNotify, 0, int16(px), int16(py))
}

func buttonCode(b platform.Button) (byte, error) {
	switch b {
	case platform.ButtonLeft, "":
		return 1, nil
	case platform.ButtonMiddle:
		return 2, nil
	case platform.ButtonRight:
		return 3, nil
	}
	return 0, fmt.Errorf("unknown button %q", b)
}

func (x *X) Button(_ context.Context, b platform.Button, down bool) error {
	code, err := buttonCode(b)
	if err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	typ := byte(buttonRelease)
	if down {
		typ = buttonPress
	}
	return x.fake(typ, code, 0, 0)
}

func (x *X) Scroll(ctx context.Context, dx, dy int) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	tick := func(btn byte, n int) error {
		for i := 0; i < n; i++ {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := x.fake(buttonPress, btn, 0, 0); err != nil {
				return err
			}
			if err := x.fake(buttonRelease, btn, 0, 0); err != nil {
				return err
			}
		}
		return nil
	}
	if dy > 0 {
		if err := tick(5, dy); err != nil {
			return err
		}
	} else if dy < 0 {
		if err := tick(4, -dy); err != nil {
			return err
		}
	}
	if dx > 0 {
		return tick(7, dx)
	} else if dx < 0 {
		return tick(6, -dx)
	}
	return nil
}

var namedKeysyms = map[string]xproto.Keysym{
	platform.KeyCtrl: 0xffe3, platform.KeyShift: 0xffe1, platform.KeyAlt: 0xffe9, platform.KeyMeta: 0xffeb,
	platform.KeyEnter: 0xff0d, platform.KeyTab: 0xff09, platform.KeyEscape: 0xff1b, platform.KeyBackspace: 0xff08,
	platform.KeyDelete: 0xffff, platform.KeySpace: 0x20, platform.KeyUp: 0xff52, platform.KeyDown: 0xff54,
	platform.KeyLeft: 0xff51, platform.KeyRight: 0xff53, platform.KeyHome: 0xff50, platform.KeyEnd: 0xff57,
	platform.KeyPageUp: 0xff55, platform.KeyPageDown: 0xff56, platform.KeyInsert: 0xff63,
	platform.KeyCapsLock: 0xffe5, platform.KeyPrintScr: 0xff61, platform.KeyMenu: 0xff67,
	platform.KeyVolUp: 0x1008ff13, platform.KeyVolDown: 0x1008ff11, platform.KeyMute: 0x1008ff12,
}

// RuneKeysym maps a character to its X keysym (Latin-1 direct, else 0x01000000+U).
func RuneKeysym(r rune) xproto.Keysym {
	switch r {
	case '\n', '\r':
		return 0xff0d
	case '\t':
		return 0xff09
	case '\b':
		return 0xff08
	}
	if (r >= 0x20 && r <= 0x7e) || (r >= 0xa0 && r <= 0xff) {
		return xproto.Keysym(r)
	}
	return xproto.Keysym(0x01000000 | uint32(r))
}

func keyKeysym(k platform.Key) (xproto.Keysym, error) {
	if k.Name == "" {
		return RuneKeysym(k.Rune), nil
	}
	if ks, ok := namedKeysyms[k.Name]; ok {
		return ks, nil
	}
	var n int
	if _, err := fmt.Sscanf(k.Name, "f%d", &n); err == nil && n >= 1 && n <= 24 {
		return xproto.Keysym(0xffbe + n - 1), nil
	}
	return 0, fmt.Errorf("x11: no keysym for %q", k)
}

// lookup finds the keycode and shift level producing ks.
func (x *X) lookup(ks xproto.Keysym) (xproto.Keycode, int, bool) {
	for level := 0; level < min(2, x.perKC); level++ {
		for kc := int(x.minKC); kc <= int(x.maxKC); kc++ {
			if x.keysyms[(kc-int(x.minKC))*x.perKC+level] == ks {
				return xproto.Keycode(kc), level, true
			}
		}
	}
	return 0, 0, false
}

const shiftKeysym = 0xffe1

func (x *X) Key(_ context.Context, k platform.Key, down bool) error {
	ks, err := keyKeysym(k)
	if err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	kc, _, ok := x.lookup(ks)
	if !ok {
		if kc, err = x.mapScratch(ks); err != nil {
			return err
		}
	}
	typ := byte(keyRelease)
	if down {
		typ = keyPress
	}
	return x.fake(typ, byte(kc), 0, 0)
}

// mapScratch points the spare keycode at ks. Callers hold x.mu.
func (x *X) mapScratch(ks xproto.Keysym) (xproto.Keycode, error) {
	if x.scratch == 0 {
		return 0, fmt.Errorf("x11: no spare keycode to type keysym %#x", ks)
	}
	if x.scratchSym == ks {
		return x.scratch, nil
	}
	syms := make([]xproto.Keysym, x.perKC)
	syms[0] = ks
	if x.perKC > 1 {
		syms[1] = ks
	}
	if err := xproto.ChangeKeyboardMappingChecked(x.conn, 1, x.scratch, byte(x.perKC), syms).Check(); err != nil {
		return 0, fmt.Errorf("x11: remap spare keycode: %w", err)
	}
	x.scratchSym = ks
	// Clients reload their keymap on MappingNotify; give them a moment so
	// the press is not interpreted with the previous symbol.
	time.Sleep(25 * time.Millisecond)
	return x.scratch, nil
}

func (x *X) restoreScratch() {
	if x.scratch == 0 || x.scratchSym == 0 {
		return
	}
	syms := make([]xproto.Keysym, x.perKC)
	_ = xproto.ChangeKeyboardMappingChecked(x.conn, 1, x.scratch, byte(x.perKC), syms).Check()
	x.scratchSym = 0
}

func (x *X) tap(kc xproto.Keycode, shift bool) error {
	var shiftKC xproto.Keycode
	if shift {
		var ok bool
		if shiftKC, _, ok = x.lookup(shiftKeysym); !ok {
			return errors.New("x11: no Shift key in keymap")
		}
		if err := x.fake(keyPress, byte(shiftKC), 0, 0); err != nil {
			return err
		}
	}
	err := x.fake(keyPress, byte(kc), 0, 0)
	if err == nil {
		err = x.fake(keyRelease, byte(kc), 0, 0)
	}
	if shift {
		if e := x.fake(keyRelease, byte(shiftKC), 0, 0); err == nil {
			err = e
		}
	}
	return err
}

func (x *X) TypeText(ctx context.Context, text string) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	defer x.restoreScratchLater()
	for _, r := range text {
		if err := ctx.Err(); err != nil {
			return err
		}
		ks := RuneKeysym(r)
		kc, level, ok := x.lookup(ks)
		if !ok || level > 1 {
			var err error
			if kc, err = x.mapScratch(ks); err != nil {
				return err
			}
			level = 0
		}
		if err := x.tap(kc, level == 1); err != nil {
			return err
		}
		// Keep the X server's event queue paced so editors do not drop keys.
		time.Sleep(2 * time.Millisecond)
	}
	return nil
}

// restoreScratchLater clears the spare keycode after clients consumed the last
// remapped press; restoring immediately can turn that press into NoSymbol.
func (x *X) restoreScratchLater() {
	if x.scratchSym == 0 {
		return
	}
	time.Sleep(50 * time.Millisecond)
	x.restoreScratch()
}
