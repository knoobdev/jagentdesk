package x11

import (
	"context"
	"errors"
	"fmt"
	"image"
	"strconv"
	"sync"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xfixes"
	"github.com/jezek/xgb/xproto"

	"jagentdesk/device-agent/internal/platform"
)

// Pointer and clipboard for the live view (ADR-0076 §2). Each has its own X connection so their
// events (XFixes cursor changes, selection requests) never mix with the input/capture
// connection. Both are opened on first use and need XFixes ≥ 2 (every X server since 2004).

// cursorConn follows the pointer: position by QueryPointer, shape changes by XFixes
// CursorNotify events (so a 60 Hz poll does not fetch the image), image by GetCursorImage.
type cursorConn struct {
	once   sync.Once
	err    error
	mu     sync.Mutex
	conn   *xgb.Conn
	root   xproto.Window
	serial uint32
}

func (x *X) cursorConn() (*cursorConn, error) {
	c := &x.cursor
	c.once.Do(func() {
		conn, err := xgb.NewConnDisplay(x.display)
		if err != nil {
			c.err = err
			return
		}
		if err := xfixes.Init(conn); err != nil {
			conn.Close()
			c.err = fmt.Errorf("x11: XFixes missing: %w", err)
			return
		}
		if _, err := xfixes.QueryVersion(conn, 4, 0).Reply(); err != nil {
			conn.Close()
			c.err = err
			return
		}
		c.conn, c.root = conn, xproto.Setup(conn).DefaultScreen(conn).Root
		if err := xfixes.SelectCursorInputChecked(conn, c.root, xfixes.CursorNotifyMaskDisplayCursor).Check(); err != nil {
			conn.Close()
			c.err = err
			return
		}
		if r, err := xfixes.GetCursorImage(conn).Reply(); err == nil {
			c.serial = r.CursorSerial
		}
	})
	return c, c.err
}

// Cursor implements platform.CursorSource.
func (x *X) Cursor(_ context.Context, withImage bool) (platform.Cursor, error) {
	c, err := x.cursorConn()
	if err != nil {
		return platform.Cursor{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for {
		ev, xerr := c.conn.PollForEvent()
		if ev == nil && xerr == nil {
			break
		}
		if n, ok := ev.(xfixes.CursorNotifyEvent); ok {
			c.serial = n.CursorSerial
		}
	}
	q, err := xproto.QueryPointer(c.conn, c.root).Reply()
	if err != nil {
		return platform.Cursor{}, err
	}
	cur := platform.Cursor{X: int(q.RootX), Y: int(q.RootY), Visible: true, Shape: strconv.FormatUint(uint64(c.serial), 10)}
	if !withImage {
		return cur, nil
	}
	r, err := xfixes.GetCursorImage(c.conn).Reply()
	if err != nil {
		return platform.Cursor{}, err
	}
	c.serial = r.CursorSerial
	cur.Shape = strconv.FormatUint(uint64(r.CursorSerial), 10)
	cur.Image = ARGBToRGBA(r.CursorImage, int(r.Width), int(r.Height))
	cur.HotX, cur.HotY = int(r.Xhot), int(r.Yhot)
	return cur, nil
}

// ARGBToRGBA turns XFixes cursor pixels (premultiplied ARGB, one uint32 each) into straight-alpha
// RGBA.
func ARGBToRGBA(px []uint32, w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < w*h && i < len(px); i++ {
		p := px[i]
		a := byte(p >> 24)
		r, g, b := byte(p>>16), byte(p>>8), byte(p)
		if a != 0 && a != 255 {
			r = byte(min(255, int(r)*255/int(a)))
			g = byte(min(255, int(g)*255/int(a)))
			b = byte(min(255, int(b)*255/int(a)))
		}
		img.Pix[i*4], img.Pix[i*4+1], img.Pix[i*4+2], img.Pix[i*4+3] = r, g, b, a
	}
	return img
}

// clipConn owns the CLIPBOARD selection when the host writes, and asks the current owner when
// it reads. One goroutine reads every event of this connection: it serves other programs'
// requests for our text, delivers replies to our own requests, and counts ownership changes
// (XFixes SelectionNotify) for ChangeCount. Text that the agent owns disappears when the agent
// exits, as with any X11 program without a clipboard manager.
type clipConn struct {
	once sync.Once
	err  error
	conn *xgb.Conn
	win  xproto.Window

	clipboard, utf8, targets, text, str, prop, incr xproto.Atom

	mu      sync.Mutex
	owned   *string
	changes uint64
	waiting chan xproto.SelectionNotifyEvent
	readMu  sync.Mutex // one read at a time: replies carry no request id
}

func (x *X) clipConn() (*clipConn, error) {
	c := &x.clip
	c.once.Do(func() {
		conn, err := xgb.NewConnDisplay(x.display)
		if err != nil {
			c.err = err
			return
		}
		if err := xfixes.Init(conn); err != nil {
			conn.Close()
			c.err = fmt.Errorf("x11: XFixes missing: %w", err)
			return
		}
		if _, err := xfixes.QueryVersion(conn, 4, 0).Reply(); err != nil {
			conn.Close()
			c.err = err
			return
		}
		screen := xproto.Setup(conn).DefaultScreen(conn)
		win, err := xproto.NewWindowId(conn)
		if err != nil {
			conn.Close()
			c.err = err
			return
		}
		if err := xproto.CreateWindowChecked(conn, 0, win, screen.Root, 0, 0, 1, 1, 0, xproto.WindowClassInputOnly,
			screen.RootVisual, 0, nil).Check(); err != nil {
			conn.Close()
			c.err = err
			return
		}
		atom := func(name string) xproto.Atom {
			r, err := xproto.InternAtom(conn, false, uint16(len(name)), name).Reply()
			if err != nil {
				return 0
			}
			return r.Atom
		}
		c.conn, c.win = conn, win
		c.clipboard, c.utf8, c.targets, c.text = atom("CLIPBOARD"), atom("UTF8_STRING"), atom("TARGETS"), atom("TEXT")
		c.str, c.prop, c.incr = xproto.AtomString, atom("JAGENTDESK_CLIPBOARD"), atom("INCR")
		if c.clipboard == 0 || c.utf8 == 0 || c.prop == 0 {
			conn.Close()
			c.err = errors.New("x11: clipboard atoms")
			return
		}
		_ = xfixes.SelectSelectionInputChecked(conn, win, c.clipboard, xfixes.SelectionEventMaskSetSelectionOwner|
			xfixes.SelectionEventMaskSelectionWindowDestroy|xfixes.SelectionEventMaskSelectionClientClose).Check()
		go c.events()
	})
	return c, c.err
}

func (c *clipConn) events() {
	for {
		ev, err := c.conn.WaitForEvent()
		if ev == nil && err == nil {
			return // connection closed
		}
		switch e := ev.(type) {
		case xfixes.SelectionNotifyEvent:
			c.mu.Lock()
			c.changes++
			c.mu.Unlock()
		case xproto.SelectionClearEvent:
			c.mu.Lock()
			c.owned = nil
			c.mu.Unlock()
		case xproto.SelectionRequestEvent:
			c.serve(e)
		case xproto.SelectionNotifyEvent:
			c.mu.Lock()
			w := c.waiting
			c.mu.Unlock()
			if w != nil {
				select {
				case w <- e:
				default:
				}
			}
		}
	}
}

// serve answers another program's paste of text we own.
func (c *clipConn) serve(e xproto.SelectionRequestEvent) {
	c.mu.Lock()
	owned := c.owned
	c.mu.Unlock()
	prop := e.Property
	if prop == 0 { // obsolete clients
		prop = e.Target
	}
	reply := xproto.SelectionNotifyEvent{Time: e.Time, Requestor: e.Requestor, Selection: e.Selection, Target: e.Target, Property: 0}
	if owned != nil && e.Selection == c.clipboard {
		switch e.Target {
		case c.targets:
			list := []xproto.Atom{c.targets, c.utf8, c.str, c.text}
			buf := make([]byte, 4*len(list))
			for i, a := range list {
				xgb.Put32(buf[i*4:], uint32(a))
			}
			if xproto.ChangePropertyChecked(c.conn, xproto.PropModeReplace, e.Requestor, prop, xproto.AtomAtom, 32, uint32(len(list)), buf).Check() == nil {
				reply.Property = prop
			}
		case c.utf8, c.str, c.text:
			data := []byte(*owned)
			if xproto.ChangePropertyChecked(c.conn, xproto.PropModeReplace, e.Requestor, prop, e.Target, 8, uint32(len(data)), data).Check() == nil {
				reply.Property = prop
			}
		}
	}
	_ = xproto.SendEventChecked(c.conn, false, e.Requestor, 0, string(reply.Bytes())).Check()
}

// ReadText implements platform.Clipboard.
func (x *X) ReadText(ctx context.Context) (string, error) {
	c, err := x.clipConn()
	if err != nil {
		return "", err
	}
	owner, err := xproto.GetSelectionOwner(c.conn, c.clipboard).Reply()
	if err != nil {
		return "", err
	}
	if owner.Owner == 0 {
		return "", nil
	}
	if owner.Owner == c.win {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.owned != nil {
			return *c.owned, nil
		}
		return "", nil
	}
	c.readMu.Lock()
	defer c.readMu.Unlock()
	ch := make(chan xproto.SelectionNotifyEvent, 1)
	c.mu.Lock()
	c.waiting = ch
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.waiting = nil
		c.mu.Unlock()
	}()
	if err := xproto.ConvertSelectionChecked(c.conn, c.win, c.clipboard, c.utf8, c.prop, xproto.TimeCurrentTime).Check(); err != nil {
		return "", err
	}
	var ev xproto.SelectionNotifyEvent
	select {
	case ev = <-ch:
	case <-time.After(time.Second):
		return "", errors.New("x11: the clipboard owner did not answer")
	case <-ctx.Done():
		return "", ctx.Err()
	}
	if ev.Property == 0 {
		return "", nil // the owner has no text
	}
	// Up to 4 MiB in one GetProperty (length is in 32-bit units).
	r, err := xproto.GetProperty(c.conn, true, c.win, c.prop, xproto.GetPropertyTypeAny, 0, 1<<20).Reply()
	if err != nil {
		return "", err
	}
	if r.Type == c.incr {
		return "", errors.New("x11: clipboard text too large (INCR transfer)")
	}
	return string(r.Value), nil
}

// WriteText implements platform.Clipboard: the agent becomes the CLIPBOARD owner.
func (x *X) WriteText(_ context.Context, text string) error {
	c, err := x.clipConn()
	if err != nil {
		return err
	}
	c.mu.Lock()
	c.owned = &text
	c.mu.Unlock()
	if err := xproto.SetSelectionOwnerChecked(c.conn, c.win, c.clipboard, xproto.TimeCurrentTime).Check(); err != nil {
		return err
	}
	owner, err := xproto.GetSelectionOwner(c.conn, c.clipboard).Reply()
	if err != nil {
		return err
	}
	if owner.Owner != c.win {
		return errors.New("x11: could not take the clipboard")
	}
	return nil
}

// ChangeCount implements platform.Clipboard with XFixes selection-owner events.
func (x *X) ChangeCount(context.Context) (uint64, bool, error) {
	c, err := x.clipConn()
	if err != nil {
		return 0, false, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.changes, true, nil
}

func (x *X) closeDesktop() {
	if x.cursor.conn != nil {
		x.cursor.conn.Close()
	}
	if x.clip.conn != nil {
		x.clip.conn.Close()
	}
}
