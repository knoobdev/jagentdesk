package agent

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image/png"
	"sync"
	"time"
	"unicode/utf16"

	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/wire"
)

// Cursor and clipboard next to a live stream (ADR-0076 §2, docs/remote-devices-protocol.md
// § Cursor and clipboard).

const (
	cursorPoll       = 16 * time.Millisecond // ≤ 60 Hz
	cursorShapeCache = 64
	clipboardPoll    = 500 * time.Millisecond
	clipboardMaxText = 1_000_000
	clipboardMaxPNG  = 4 * 1024 * 1024
)

// cursorStream remembers which shapes the viewer has, so each image crosses the link once.
type cursorStream struct {
	mu    sync.Mutex
	sent  map[string]bool
	force bool
	pngs  map[string]cursorImage
}

type cursorImage struct {
	png              []byte
	w, h, hotX, hotY int
	scale            float64
}

// resend forgets what the viewer has (it asked for a keyframe: it may have lost everything).
func (c *cursorStream) resend() {
	c.mu.Lock()
	c.sent = map[string]bool{}
	c.force = true
	c.mu.Unlock()
}

// startExtras starts the cursor and clipboard companions of a stream; both end with ctx.
func (l *Local) startExtras(ctx context.Context, id string, d platform.Display, o liveVideoOptions, sink Sink) {
	if o.Cursor && l.Ctl.B.Cursor != nil {
		cs := &cursorStream{sent: map[string]bool{}, pngs: map[string]cursorImage{}, force: true}
		l.liveMu.Lock()
		if ls := l.live[id]; ls != nil {
			ls.cursor = cs
		}
		l.liveMu.Unlock()
		go l.runCursor(ctx, id, cs, sink)
	}
	if o.Clipboard && l.Ctl.B.Clipboard != nil {
		go l.runClipboard(ctx, id, sink)
	}
}

func (l *Local) runCursor(ctx context.Context, id string, cs *cursorStream, sink Sink) {
	src := l.Ctl.B.Cursor
	live, async := sink.(LiveSink)
	slot := id + "#cursor"
	var (
		last     platform.Cursor
		display  platform.Display
		resolved time.Time
		inFlight bool
		mu       sync.Mutex
	)
	t := time.NewTicker(cursorPoll)
	defer t.Stop()
	defer func() {
		if async {
			live.DropLive(slot)
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if time.Since(resolved) > time.Second {
			d, werr := l.origin(ctx)
			if werr != nil {
				continue
			}
			display, resolved = d, time.Now()
		}
		cur, err := src.Cursor(ctx, false)
		if err != nil {
			continue
		}
		cs.mu.Lock()
		force := cs.force
		needImage := cur.Shape != "" && cur.Visible && !cs.sent[cur.Shape]
		cs.mu.Unlock()
		if !force && !needImage && cur.X == last.X && cur.Y == last.Y && cur.Visible == last.Visible && cur.Shape == last.Shape {
			continue
		}
		mu.Lock()
		busy := inFlight && needImage
		mu.Unlock()
		if busy {
			// The image is on its way; positions wait for it so the viewer never sees a shape
			// id it has no image for.
			continue
		}
		x, y := cur.X-display.Bounds.X, cur.Y-display.Bounds.Y
		visible := cur.Visible && x >= 0 && y >= 0 && x < display.Bounds.W && y < display.Bounds.H
		header := map[string]any{"type": "device.live.cursor", "streamId": id, "x": x, "y": y, "visible": visible}
		if cur.Shape != "" {
			header["shapeId"] = cur.Shape
		}
		var payload []byte
		if needImage {
			img, ok := l.cursorImage(ctx, cs, cur.Shape)
			if ok {
				payload = img.png
				header["width"], header["height"], header["hotX"], header["hotY"] = img.w, img.h, img.hotX, img.hotY
				if img.scale > 0 {
					header["scale"] = img.scale
				}
			}
		}
		last = cur
		cs.mu.Lock()
		cs.force = false
		cs.mu.Unlock()
		shape := cur.Shape
		withImage := len(payload) > 0
		if !async {
			if sink.SendBinary(header, payload) == nil && withImage {
				cs.mu.Lock()
				cs.sent[shape] = true
				cs.mu.Unlock()
			}
			continue
		}
		mu.Lock()
		inFlight = withImage
		mu.Unlock()
		// Newest wins in the cursor's own slot: a waiting position is replaced by a newer one.
		live.SendLiveFrame(slot, header, payload, func() bool { return ctx.Err() == nil }, func(_ time.Time, err error) {
			if withImage {
				mu.Lock()
				inFlight = false
				mu.Unlock()
				if err == nil {
					cs.mu.Lock()
					cs.sent[shape] = true
					cs.mu.Unlock()
				}
			}
		})
	}
}

// cursorImage returns the PNG of a shape, from the cache or the OS.
func (l *Local) cursorImage(ctx context.Context, cs *cursorStream, shape string) (cursorImage, bool) {
	cs.mu.Lock()
	img, ok := cs.pngs[shape]
	cs.mu.Unlock()
	if ok {
		return img, true
	}
	cur, err := l.Ctl.B.Cursor.Cursor(ctx, true)
	if err != nil || cur.Image == nil || cur.Shape != shape {
		return cursorImage{}, false
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, cur.Image); err != nil {
		return cursorImage{}, false
	}
	b := cur.Image.Rect
	img = cursorImage{png: buf.Bytes(), w: b.Dx(), h: b.Dy(), hotX: cur.HotX, hotY: cur.HotY, scale: cur.Scale}
	cs.mu.Lock()
	if len(cs.pngs) >= cursorShapeCache {
		cs.pngs = map[string]cursorImage{}
	}
	cs.pngs[shape] = img
	cs.mu.Unlock()
	return img, true
}

// clipboardState is shared by the watcher and device.clipboard.set so a value the daemon just
// set is not sent back as a change.
type clipboardState struct {
	mu      sync.Mutex
	setText string
	setAt   time.Time
}

func (c *clipboardState) markSet(text string) {
	c.mu.Lock()
	c.setText, c.setAt = text, time.Now()
	c.mu.Unlock()
}

func (c *clipboardState) isEcho(text string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return text == c.setText && time.Since(c.setAt) < time.Minute
}

func (l *Local) clipboardAllowed() bool {
	return l.ClipboardAllowed != nil && l.ClipboardAllowed()
}

// truncateUTF16 caps text at n UTF-16 code units (the protocol limit counts JavaScript length).
func truncateUTF16(s string, n int) string {
	units := 0
	for i, r := range s {
		units += len(utf16.Encode([]rune{r}))
		if units > n {
			return s[:i]
		}
	}
	return s
}

func (l *Local) runClipboard(ctx context.Context, id string, sink Sink) {
	cb := l.Ctl.B.Clipboard
	images, _ := cb.(platform.ClipboardImages)
	t := time.NewTicker(clipboardPoll)
	defer t.Stop()
	var (
		lastN    uint64
		haveN    bool
		lastText string
		primed   bool
	)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if !l.clipboardAllowed() {
			primed = false
			continue
		}
		n, ok, err := cb.ChangeCount(ctx)
		if err != nil {
			continue
		}
		if ok && haveN && n == lastN {
			continue
		}
		text, err := cb.ReadText(ctx)
		if err != nil {
			continue
		}
		lastN, haveN = n, ok
		if !primed {
			// What was on the clipboard before the person started watching stays on the device.
			lastText, primed = text, true
			continue
		}
		if !ok && text == lastText {
			continue
		}
		lastText = text
		if l.clip.isEcho(text) {
			continue
		}
		msg := map[string]any{"type": "device.clipboard.changed", "streamId": id}
		switch {
		case text != "":
			msg["text"] = truncateUTF16(text, clipboardMaxText)
		case images != nil:
			p, err := images.ReadImagePNG(ctx)
			if err != nil || len(p) == 0 || len(p) > clipboardMaxPNG {
				continue
			}
			msg["imagePngBase64"] = base64.StdEncoding.EncodeToString(p)
		default:
			continue
		}
		_ = sink.SendJSON(msg)
	}
}

// handleClipboard runs device.clipboard.set / .get (permission checked by the agent).
func (l *Local) handleClipboard(ctx context.Context, typ string, raw []byte) (map[string]any, *wire.Error) {
	cb := l.Ctl.B.Clipboard
	if cb == nil {
		return nil, wire.Errorf(wire.ErrNotSupported, "the clipboard is not available on this device")
	}
	images, _ := cb.(platform.ClipboardImages)
	switch typ {
	case "device.clipboard.set.request":
		var p struct {
			Text           *string `json:"text"`
			ImagePngBase64 string  `json:"imagePngBase64"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, bad("%v", err)
		}
		switch {
		case p.Text != nil:
			if len(*p.Text) > 4*clipboardMaxText {
				return nil, bad("text is too long")
			}
			l.clip.markSet(*p.Text)
			return nil, platformErr(cb.WriteText(ctx, *p.Text))
		case p.ImagePngBase64 != "":
			if images == nil {
				return nil, wire.Errorf(wire.ErrNotSupported, "images on the clipboard are not supported here")
			}
			data, err := base64.StdEncoding.DecodeString(p.ImagePngBase64)
			if err != nil || len(data) > clipboardMaxPNG {
				return nil, bad("imagePngBase64 must be a PNG of at most 4 MiB")
			}
			return nil, platformErr(images.WriteImagePNG(ctx, data))
		}
		return nil, bad("text or imagePngBase64 is required")
	case "device.clipboard.get.request":
		text, err := cb.ReadText(ctx)
		if err != nil {
			return nil, platformErr(err)
		}
		if text != "" || images == nil {
			return map[string]any{"text": truncateUTF16(text, clipboardMaxText)}, nil
		}
		p, err := images.ReadImagePNG(ctx)
		if err != nil || len(p) == 0 || len(p) > clipboardMaxPNG {
			return map[string]any{"text": ""}, nil
		}
		return map[string]any{"imagePngBase64": base64.StdEncoding.EncodeToString(p)}, nil
	}
	return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported", typ)
}
