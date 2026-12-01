package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/files"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/shell"
	"jagentdesk/device-agent/internal/video"
	"jagentdesk/device-agent/internal/wire"
)

// pixelsPerNotch converts `scroll` with `unit: "pixel"` to wheel notches on backends that only
// scroll by notches (X11 buttons 4–7): browsers scroll about 100 px per notch.
const pixelsPerNotch = 100

// wheelAccumulator keeps the fraction of a notch that was not sent yet, so a trackpad's many
// small deltas add up instead of being truncated to zero.
type wheelAccumulator struct{ x, y float64 }

func (w *wheelAccumulator) add(dx, dy float64, pixels bool) (int, int) {
	if pixels {
		dx, dy = dx/pixelsPerNotch, dy/pixelsPerNotch
	}
	w.x += dx
	w.y += dy
	ix, iy := int(w.x), int(w.y)
	w.x -= float64(ix)
	w.y -= float64(iy)
	return ix, iy
}

// Local executes commands on this computer. Wire coordinates are pixels of
// the controlled (primary) display; desktop coordinates add its origin.
type Local struct {
	Ctl    *control.Controller
	Files  *files.Manager
	Shells *shell.Manager

	inputMu sync.Mutex // one input action at a time, never interleaved
	liveMu  sync.Mutex
	live    map[string]*liveStream

	// ClipboardAllowed reports the owner's clipboard setting (set by the Agent).
	ClipboardAllowed func() bool
	clip             clipboardState
	// held are mouse buttons a person pressed with button_down and has not released; the
	// session's end releases them. wheel keeps sub-notch scroll remainders. Both under inputMu.
	held  map[platform.Button]bool
	wheel wheelAccumulator
	// jpegRestarts restart an H.264 stream as JPEG under the same id (live_codec.go). Under liveMu.
	jpegRestarts map[string]jpegRestart
}

// Features are the ADR-0076 abilities for device.hello / device.update.
func (l *Local) Features(ctx context.Context) *wire.Features {
	b := l.Ctl.B
	f := &wire.Features{}
	if b.Screen != nil {
		for _, c := range video.Available(LiveLog) {
			f.VideoEncoders = append(f.VideoEncoders, wire.VideoEncoder{Codec: c.Codec, API: c.API, Hardware: c.Hardware,
				Profiles: c.Profiles, MaxWidth: c.MaxWidth, MaxHeight: c.MaxHeight, MaxFPS: c.MaxFPS})
		}
		f.Displays = true
		f.AllDisplays = true
	}
	f.Cursor = b.Cursor != nil
	if b.Clipboard != nil {
		f.ClipboardText = true
		_, f.ClipboardImage = b.Clipboard.(platform.ClipboardImages)
	}
	f.PointerButtons = b.Input != nil
	f.PixelScroll = b.Input != nil
	return f
}

// Displays lists monitors when there is more than one.
func (l *Local) Displays(ctx context.Context) []wire.Display {
	if l.Ctl.B.Screen == nil {
		return nil
	}
	ds, err := l.Ctl.B.Screen.Displays(ctx)
	if err != nil || len(ds) < 2 {
		return nil
	}
	out := make([]wire.Display, 0, len(ds))
	for _, d := range ds {
		out = append(out, wire.Display{ID: d.ID, Name: d.Name, X: d.Bounds.X, Y: d.Bounds.Y, Width: d.Bounds.W, Height: d.Bounds.H, Scale: d.Scale, Primary: d.Primary})
	}
	return out
}

type displayKey struct{}

// withDisplay makes every capture and input of this request (and a live stream it starts) use
// the given display; "" = the primary one.
func withDisplay(ctx context.Context, id string) context.Context {
	if id == "" {
		return ctx
	}
	return context.WithValue(ctx, displayKey{}, id)
}

func displayOf(ctx context.Context) string {
	id, _ := ctx.Value(displayKey{}).(string)
	return id
}

// ReleaseButtons lets go of buttons held with button_down (session end, owner Stop).
func (l *Local) ReleaseButtons(ctx context.Context) {
	l.inputMu.Lock()
	defer l.inputMu.Unlock()
	if l.Ctl.B.Input == nil {
		return
	}
	for b := range l.held {
		_ = l.Ctl.B.Input.Button(ctx, b, false)
	}
	l.held = nil
}

func NewLocal(ctl *control.Controller, fm *files.Manager, sm *shell.Manager) *Local {
	return &Local{Ctl: ctl, Files: fm, Shells: sm, live: map[string]*liveStream{}}
}

// Capabilities advertised in device.hello.
func (l *Local) Capabilities() []string {
	var caps []string
	b := l.Ctl.B
	if b.Screen != nil {
		caps = append(caps, "screen", "live")
	}
	if b.Input != nil {
		caps = append(caps, "input")
	}
	if b.A11y != nil {
		caps = append(caps, "a11y_tree", "wait_for")
	}
	if b.Opener != nil {
		caps = append(caps, "open")
	}
	if l.Shells != nil {
		caps = append(caps, "shell")
	}
	if l.Files != nil {
		caps = append(caps, "files")
	}
	return caps
}

// Screen is the controlled display for device.hello.
func (l *Local) Screen(ctx context.Context) (*wire.Screen, error) {
	d, err := l.Ctl.ResolveDisplay(ctx, "")
	if err != nil {
		return nil, err
	}
	return &wire.Screen{Width: d.Bounds.W, Height: d.Bounds.H, Scale: d.Scale}, nil
}

func bad(format string, a ...any) *wire.Error { return wire.Errorf(wire.ErrBadRequest, format, a...) }

func platformErr(err error) *wire.Error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, context.Canceled):
		return wire.Errorf(wire.ErrCancelled, "cancelled")
	case errors.Is(err, context.DeadlineExceeded):
		return wire.Errorf(wire.ErrTimeout, "timed out")
	case errors.Is(err, platform.ErrUnsupported):
		return wire.Errorf(wire.ErrNotSupported, "%v", err)
	case errors.Is(err, platform.ErrPermission):
		return wire.Errorf(wire.ErrScreenUnavailable, "%v", err)
	}
	var we *wire.Error
	if errors.As(err, &we) {
		return we
	}
	return wire.Errorf(wire.ErrInternal, "%v", err)
}

func (l *Local) origin(ctx context.Context) (platform.Display, *wire.Error) {
	d, err := l.Ctl.ResolveDisplay(ctx, displayOf(ctx))
	if err != nil {
		return d, wire.Errorf(wire.ErrScreenUnavailable, "%v", err)
	}
	return d, nil
}

func (l *Local) Handle(ctx context.Context, typ string, raw json.RawMessage, sink Sink) (map[string]any, *wire.Error) {
	var env wire.Envelope
	_ = json.Unmarshal(raw, &env)
	var sel struct {
		Display string `json:"display"`
	}
	_ = json.Unmarshal(raw, &sel)
	ctx = withDisplay(ctx, sel.Display)
	switch typ {
	case "device.screenshot.request":
		var p struct {
			MaxEdge int        `json:"maxEdge"`
			Region  *wire.Rect `json:"region"`
			Quality int        `json:"quality"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, bad("%v", err)
		}
		shot, werr := l.capture(ctx, p.MaxEdge, p.Region, p.Quality)
		if werr != nil {
			return nil, werr
		}
		header := map[string]any{"type": "device.screenshot.response", "payload": map[string]any{
			"requestId": env.RequestID, "error": nil, "mime": "image/jpeg", "width": shot.Width, "height": shot.Height,
			"sourceWidth": shot.SourceWidth, "sourceHeight": shot.SourceHeight, "sourceX": shot.sourceX, "sourceY": shot.sourceY}}
		if err := sink.SendBinary(header, shot.JPEG); err != nil {
			return nil, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		return map[string]any{BinarySent: true}, nil

	case "device.input.request":
		var p struct {
			Action wire.InputAction `json:"action"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, bad("%v", err)
		}
		return nil, l.input(ctx, p.Action)

	case "device.ui_tree.request":
		var p struct {
			Filter   string `json:"filter"`
			MaxNodes int    `json:"maxNodes"`
		}
		_ = json.Unmarshal(raw, &p)
		nodes, truncated, werr := l.uiTree(ctx, p.Filter, p.MaxNodes)
		if werr != nil {
			return nil, werr
		}
		scr, _ := l.Screen(ctx)
		return map[string]any{"nodes": nodes, "truncated": truncated, "screen": scr}, nil

	case "device.wait_for.request":
		var p struct {
			Text      string `json:"text"`
			TimeoutMs int    `json:"timeoutMs"`
		}
		_ = json.Unmarshal(raw, &p)
		if p.Text == "" {
			return nil, bad("text is required")
		}
		deadline := time.Now().Add(time.Duration(p.TimeoutMs) * time.Millisecond)
		for {
			nodes, _, werr := l.uiTree(ctx, p.Text, 500)
			if werr != nil {
				return nil, werr
			}
			for _, n := range nodes {
				if containsFold(n.Text, p.Text) || containsFold(n.Label, p.Text) || containsFold(n.Value, p.Text) {
					return map[string]any{"found": true, "node": n}, nil
				}
			}
			if time.Now().After(deadline) {
				return map[string]any{"found": false}, nil
			}
			select {
			case <-ctx.Done():
				return nil, platformErr(ctx.Err())
			case <-time.After(400 * time.Millisecond):
			}
		}

	case "device.open.request":
		var p struct {
			App string `json:"app"`
			URL string `json:"url"`
		}
		_ = json.Unmarshal(raw, &p)
		if l.Ctl.B.Opener == nil {
			return nil, wire.Errorf(wire.ErrNotSupported, "open is not available")
		}
		switch {
		case p.URL != "":
			return nil, platformErr(l.Ctl.B.Opener.OpenURL(ctx, p.URL))
		case p.App != "":
			return nil, platformErr(l.Ctl.B.Opener.OpenApp(ctx, p.App))
		}
		return nil, bad("app or url is required")

	case "device.button.request":
		return nil, wire.Errorf(wire.ErrNotSupported, "a computer has no hardware buttons; use device.input key")

	case "device.live.start.request":
		var p struct {
			StreamID string  `json:"streamId"`
			MaxFps   float64 `json:"maxFps"`
			MaxEdge  int     `json:"maxEdge"`
			Quality  int     `json:"quality"`
		}
		var o liveVideoOptions
		if err := json.Unmarshal(raw, &p); err != nil || p.StreamID == "" {
			return nil, bad("streamId is required")
		}
		_ = json.Unmarshal(raw, &o)
		startJPEG := func() {
			l.startLive(SessionOf(ctx), ctx, p.StreamID, min(p.MaxFps, wire.LiveMaxFPS), p.MaxEdge, p.Quality, sink)
			if o.Cursor || o.Clipboard {
				if d, werr := l.origin(ctx); werr == nil {
					l.liveMu.Lock()
					ls := l.live[p.StreamID]
					l.liveMu.Unlock()
					if ls != nil {
						l.startExtras(ls.ctx, p.StreamID, d, o, sink)
					}
				}
			}
		}
		if o.Codec == "h264" && !video.Disabled {
			if result, ok := l.startVideo(SessionOf(ctx), ctx, p.StreamID, o, sink); ok {
				l.rememberJPEG(ctx, p.StreamID, startJPEG)
				return result, nil
			}
		}
		startJPEG()
		return map[string]any{"codec": "jpeg"}, nil
	case "device.clipboard.set.request", "device.clipboard.get.request":
		return l.handleClipboard(ctx, typ, raw)
	case "device.live.stop.request":
		var p struct {
			StreamID string `json:"streamId"`
		}
		_ = json.Unmarshal(raw, &p)
		l.stopLive(p.StreamID)
		return nil, nil
	}
	if strings.HasPrefix(typ, "device.shell.") {
		return l.handleShell(typ, raw, sink, env)
	}
	if strings.HasPrefix(typ, "device.file.") {
		return l.handleFile(ctx, typ, raw, sink)
	}
	return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported", typ)
}

func containsFold(s, sub string) bool {
	return s != "" && strings.Contains(strings.ToLower(s), strings.ToLower(sub))
}

type localShot struct {
	*control.Shot
	sourceX, sourceY int
}

func (l *Local) capture(ctx context.Context, maxEdge int, region *wire.Rect, quality int) (*localShot, *wire.Error) {
	d, werr := l.origin(ctx)
	if werr != nil {
		return nil, werr
	}
	var r *platform.Rect
	if region != nil {
		r = &platform.Rect{X: int(region.X), Y: int(region.Y), W: int(region.Width), H: int(region.Height)}
	}
	shot, err := l.Ctl.Screenshot(ctx, control.ShotOptions{DisplayID: d.ID, Region: r, MaxLongSide: maxEdge, Quality: quality})
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return nil, platformErr(err)
		}
		return nil, wire.Errorf(wire.ErrScreenUnavailable, "%v", err)
	}
	return &localShot{Shot: shot, sourceX: shot.OriginX - d.Bounds.X, sourceY: shot.OriginY - d.Bounds.Y}, nil
}

func (l *Local) input(ctx context.Context, a wire.InputAction) *wire.Error {
	d, werr := l.origin(ctx)
	if werr != nil {
		return werr
	}
	var members []platform.Display
	if d.ID == control.AllDisplays {
		ms, err := l.Ctl.Members(ctx)
		if err != nil {
			return wire.Errorf(wire.ErrScreenUnavailable, "%v", err)
		}
		members = ms
	}
	inside := func(x, y float64) (int, int, *wire.Error) {
		if x < 0 || y < 0 || x >= float64(d.Bounds.W) || y >= float64(d.Bounds.H) {
			return 0, 0, bad("point %.0f,%.0f is outside the %dx%d screen", x, y, d.Bounds.W, d.Bounds.H)
		}
		dx, dy := d.Bounds.X+int(x+0.5), d.Bounds.Y+int(y+0.5)
		// All displays: a point in the gap between monitors that do not touch reaches no screen.
		if members != nil {
			if _, ok := control.DisplayAt(members, dx, dy); !ok {
				return 0, 0, bad("point %.0f,%.0f is between displays", x, y)
			}
		}
		return dx, dy, nil
	}
	l.inputMu.Lock()
	defer l.inputMu.Unlock()
	switch a.Kind {
	case "click":
		x, y, werr := inside(a.X, a.Y)
		if werr != nil {
			return werr
		}
		return platformErr(l.Ctl.Click(ctx, x, y, platform.Button(a.Button), a.Count))
	case "move":
		x, y, werr := inside(a.X, a.Y)
		if werr != nil {
			return werr
		}
		if l.Ctl.B.Input == nil {
			return wire.Errorf(wire.ErrNotSupported, "input is not available")
		}
		return platformErr(l.Ctl.B.Input.MoveTo(ctx, x, y))
	case "drag":
		if a.From == nil || a.To == nil {
			return bad("drag needs from and to")
		}
		fx, fy, werr := inside(a.From.X, a.From.Y)
		if werr != nil {
			return werr
		}
		tx, ty, werr := inside(a.To.X, a.To.Y)
		if werr != nil {
			return werr
		}
		return platformErr(l.Ctl.Drag(ctx, []control.Point{{X: fx, Y: fy}, {X: tx, Y: ty}}, platform.Button(a.Button), time.Duration(a.DurationMs)*time.Millisecond))
	case "scroll":
		x, y, werr := inside(a.X, a.Y)
		if werr != nil {
			return werr
		}
		if a.Unit == "pixel" {
			if ps, ok := l.Ctl.B.Input.(platform.PixelScroller); ok {
				if err := l.Ctl.B.Input.MoveTo(ctx, x, y); err != nil {
					return platformErr(err)
				}
				return platformErr(ps.ScrollPixels(ctx, a.DX, a.DY))
			}
		}
		dx, dy := l.wheel.add(a.DX, a.DY, a.Unit == "pixel")
		if dx == 0 && dy == 0 {
			if l.Ctl.B.Input == nil {
				return wire.Errorf(wire.ErrNotSupported, "input is not available")
			}
			return platformErr(l.Ctl.B.Input.MoveTo(ctx, x, y))
		}
		return platformErr(l.Ctl.Scroll(ctx, &control.Point{X: x, Y: y}, dx, dy))
	case "button_down", "button_up":
		x, y, werr := inside(a.X, a.Y)
		if werr != nil {
			return werr
		}
		in := l.Ctl.B.Input
		if in == nil {
			return wire.Errorf(wire.ErrNotSupported, "input is not available")
		}
		b := platform.Button(a.Button)
		if b != platform.ButtonLeft && b != platform.ButtonRight && b != platform.ButtonMiddle {
			return bad("unknown button %q", a.Button)
		}
		if err := in.MoveTo(ctx, x, y); err != nil {
			return platformErr(err)
		}
		down := a.Kind == "button_down"
		if err := in.Button(ctx, b, down); err != nil {
			return platformErr(err)
		}
		if down {
			if l.held == nil {
				l.held = map[platform.Button]bool{}
			}
			l.held[b] = true
		} else {
			delete(l.held, b)
		}
		return nil
	case "type":
		return platformErr(l.Ctl.Type(ctx, a.Text))
	case "key":
		for _, chord := range a.Keys {
			if _, err := platform.ParseCombo(chord); err != nil {
				return bad("%v", err)
			}
		}
		for _, chord := range a.Keys {
			if err := l.Ctl.Keys(ctx, chord, 1); err != nil {
				return platformErr(err)
			}
		}
		return nil
	case "tap", "long_press", "swipe":
		return wire.Errorf(wire.ErrNotSupported, "%s is a touch action; use click/drag on a computer", a.Kind)
	}
	return bad("unknown input kind %q", a.Kind)
}

func (l *Local) uiTree(ctx context.Context, filter string, maxNodes int) ([]wire.UINode, bool, *wire.Error) {
	if l.Ctl.B.A11y == nil {
		return nil, false, wire.Errorf(wire.ErrNotSupported, "the accessibility tree is not available on this device")
	}
	if maxNodes <= 0 || maxNodes > 5000 {
		maxNodes = 5000
	}
	d, werr := l.origin(ctx)
	if werr != nil {
		return nil, false, werr
	}
	root, err := l.Ctl.B.A11y.Tree(ctx, platform.TreeOptions{Filter: filter, MaxNodes: maxNodes * 4})
	if err != nil {
		return nil, false, platformErr(err)
	}
	nodes, truncated := Flatten(root, d.Bounds, filter, maxNodes)
	return nodes, truncated, nil
}

// Flatten turns the platform tree into wire nodes with display-relative
// bounds. A filter keeps matching nodes and their ancestors.
func Flatten(root *platform.Node, display platform.Rect, filter string, maxNodes int) ([]wire.UINode, bool) {
	if root == nil {
		return nil, false
	}
	keep := map[*platform.Node]bool{}
	if filter != "" {
		var mark func(n *platform.Node) bool
		mark = func(n *platform.Node) bool {
			hit := containsFold(n.Name, filter) || containsFold(n.Value, filter)
			for _, c := range n.Children {
				if mark(c) {
					hit = true
				}
			}
			if hit {
				keep[n] = true
			}
			return hit
		}
		mark(root)
	}
	var out []wire.UINode
	truncated := false
	var walk func(n *platform.Node, parent *string, depth int)
	walk = func(n *platform.Node, parent *string, depth int) {
		if filter != "" && !keep[n] {
			return
		}
		if len(out) >= maxNodes {
			truncated = true
			return
		}
		id := fmt.Sprintf("n%d", len(out))
		node := wire.UINode{ID: id, ParentID: parent, Depth: depth, Role: n.Role, Label: n.Name, Value: n.Value, App: n.App}
		if n.Bounds != nil {
			node.Bounds = wire.Rect{X: float64(n.Bounds.X - display.X), Y: float64(n.Bounds.Y - display.Y), Width: float64(max(0, n.Bounds.W)), Height: float64(max(0, n.Bounds.H))}
		}
		if n.Focused {
			t := true
			node.Focused = &t
		}
		node.Enabled = n.Enabled
		if clickableRole(n.Role) {
			t := true
			node.Clickable = &t
		}
		if len(node.Role) > 64 {
			node.Role = node.Role[:64]
		}
		node.Label = clip(node.Label, 2000)
		node.Value = clip(node.Value, 2000)
		out = append(out, node)
		for _, c := range n.Children {
			walk(c, &id, depth+1)
		}
	}
	walk(root, nil, 0)
	return out, truncated
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func clickableRole(role string) bool {
	switch strings.ToLower(strings.ReplaceAll(role, " ", "_")) {
	case "push_button", "button", "toggle_button", "check_box", "checkbox", "radio_button", "menu_item", "link",
		"page_tab", "tab", "combo_box", "list_item", "menu", "axbutton", "axmenuitem", "axlink", "axcheckbox", "axradiobutton",
		"axpopupbutton", "axmenubaritem", "axtab", "hyperlink", "menuitem", "tabitem", "radiobutton", "splitbutton":
		return true
	}
	return false
}

// ---------------------------------------------------------------- shell / files

func (l *Local) handleShell(typ string, raw json.RawMessage, sink Sink, env wire.Envelope) (map[string]any, *wire.Error) {
	if l.Shells == nil {
		return nil, wire.Errorf(wire.ErrNotSupported, "shell is not available")
	}
	var p struct {
		ShellID string            `json:"shellId"`
		Command string            `json:"command"`
		Cwd     string            `json:"cwd"`
		Env     map[string]string `json:"env"`
		PTY     *struct {
			Cols int `json:"cols"`
			Rows int `json:"rows"`
		} `json:"pty"`
		Data   string `json:"data"`
		Cols   int    `json:"cols"`
		Rows   int    `json:"rows"`
		Signal string `json:"signal"`
		Offset int64  `json:"offset"`
		Limit  int    `json:"limit"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, bad("%v", err)
	}
	switch typ {
	case "device.shell.start.request":
		o := shell.StartOptions{ShellID: p.ShellID, Command: p.Command, Cwd: p.Cwd, Env: p.Env}
		if o.Cwd == "" && l.Files != nil {
			if roots := l.Files.Roots(); len(roots) > 0 {
				o.Cwd = roots[0].Path
			}
		}
		if p.PTY != nil {
			o.PTY = &struct{ Cols, Rows int }{p.PTY.Cols, p.PTY.Rows}
		}
		pid, werr := l.Shells.Start(o)
		if werr != nil {
			return nil, werr
		}
		return map[string]any{"pid": pid}, nil
	case "device.shell.input.request":
		return nil, l.Shells.Input(p.ShellID, p.Data)
	case "device.shell.resize.request":
		return nil, l.Shells.Resize(p.ShellID, p.Cols, p.Rows)
	case "device.shell.kill.request":
		return nil, l.Shells.Kill(p.ShellID, p.Signal)
	case "device.shell.list.request":
		return map[string]any{"shells": l.Shells.List()}, nil
	case "device.shell.read.request":
		if p.Limit <= 0 || p.Limit > wire.FileChunkBytes {
			p.Limit = wire.FileChunkBytes
		}
		r, werr := l.Shells.Read(p.ShellID, p.Offset, p.Limit)
		if werr != nil {
			return nil, werr
		}
		header := map[string]any{"type": "device.shell.read.response", "payload": map[string]any{
			"requestId": env.RequestID, "error": nil, "shellId": p.ShellID, "offset": r.Offset, "totalBytes": r.TotalBytes,
			"firstRetainedOffset": r.FirstRetained, "running": r.Running, "exitCode": r.ExitCode}}
		if err := sink.SendBinary(header, r.Data); err != nil {
			return nil, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		return map[string]any{BinarySent: true}, nil
	}
	return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported", typ)
}

func (l *Local) handleFile(ctx context.Context, typ string, raw json.RawMessage, sink Sink) (map[string]any, *wire.Error) {
	if l.Files == nil {
		return nil, wire.Errorf(wire.ErrNotSupported, "file transfer is not available")
	}
	var p struct {
		Path       string `json:"path"`
		TransferID string `json:"transferId"`
		Size       int64  `json:"size"`
		SHA256     string `json:"sha256"`
		Overwrite  bool   `json:"overwrite"`
		Offset     int64  `json:"offset"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, bad("%v", err)
	}
	switch typ {
	case "device.file.list.request":
		entries, truncated, werr := l.Files.List(p.Path)
		if werr != nil {
			return nil, werr
		}
		return map[string]any{"entries": entries, "truncated": truncated}, nil
	case "device.file.stat.request":
		exists, entry, werr := l.Files.Stat(p.Path)
		if werr != nil {
			return nil, werr
		}
		res := map[string]any{"exists": exists}
		if entry != nil {
			res["entry"] = entry
		}
		return res, nil
	case "device.file.mkdir.request":
		return nil, l.Files.Mkdir(p.Path)
	case "device.file.push.begin.request":
		off, werr := l.Files.PushBegin(p.TransferID, p.Path, p.Size, p.SHA256, p.Overwrite)
		if werr != nil {
			return nil, werr
		}
		return map[string]any{"offset": off}, nil
	case "device.file.push.commit.request":
		n, sum, werr := l.Files.PushCommit(p.TransferID)
		if werr != nil {
			return nil, werr
		}
		return map[string]any{"size": n, "sha256": sum}, nil
	case "device.file.pull.begin.request":
		info, werr := l.Files.PullBegin(p.Path)
		if werr != nil {
			return nil, werr
		}
		if p.Offset > info.Size {
			p.Offset = info.Size
		}
		// The begin response must precede the first chunk.
		var env wire.Envelope
		_ = json.Unmarshal(raw, &env)
		if err := sink.SendJSON(wire.Response(typ, env.RequestID, map[string]any{"size": info.Size, "sha256": info.SHA256, "mtimeMs": info.MtimeMs}, nil)); err != nil {
			return nil, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		l.Files.StartPull(ctx, p.TransferID, info, p.Offset, sink)
		return map[string]any{BinarySent: true}, nil
	case "device.file.cancel.request":
		l.Files.Cancel(p.TransferID)
		return nil, nil
	}
	return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported", typ)
}

// HandleFileChunk processes a daemon → device chunk and acks it.
func (l *Local) HandleFileChunk(transferID string, offset int64, data []byte, sink Sink) {
	if l.Files == nil {
		return
	}
	ack, werr := l.Files.PushChunk(transferID, offset, data)
	if werr != nil && werr.Code == wire.ErrNotFound {
		return
	}
	_ = sink.SendJSON(map[string]any{"type": "device.file.push.ack", "transferId": transferID, "offset": ack})
}
