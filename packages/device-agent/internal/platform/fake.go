package platform

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"strings"
	"sync"
)

// Fake is an in-memory backend for tests and the --backend=fake simulation.
// It records every event and serves a deterministic gradient image.
type Fake struct {
	mu       sync.Mutex
	Events   []string
	W, H     int
	Root     *Node
	Opened   []string
	X, Y     int
	FailNext error
	// Clip is the clipboard text; ClipCount changes with every write.
	Clip      string
	ClipCount uint64
	// CursorShape is the pointer's shape id ("" = default arrow).
	CursorShape string
	// Monitors, when set, replace the single W×H display: a multi-monitor desktop (FakePixel).
	Monitors []Display
}

// Cursor reports the last MoveTo position; the image is a 2×2 square with its hotspot at 1,1.
func (f *Fake) Cursor(_ context.Context, withImage bool) (Cursor, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	shape := f.CursorShape
	if shape == "" {
		shape = "arrow"
	}
	c := Cursor{X: f.X, Y: f.Y, Visible: true, Shape: shape}
	if withImage {
		c.Image = image.NewRGBA(image.Rect(0, 0, 2, 2))
		for i := range c.Image.Pix {
			c.Image.Pix[i] = 0xff
		}
		c.HotX, c.HotY = 1, 1
	}
	return c, nil
}

func (f *Fake) ReadText(context.Context) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Clip, nil
}

func (f *Fake) WriteText(_ context.Context, text string) error {
	f.mu.Lock()
	f.Clip = text
	f.ClipCount++
	f.mu.Unlock()
	return f.record("clipboard-set")
}

func (f *Fake) ChangeCount(context.Context) (uint64, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.ClipCount, true, nil
}

// SetClipboard is the owner copying something on the device.
func (f *Fake) SetClipboard(text string) {
	f.mu.Lock()
	f.Clip = text
	f.ClipCount++
	f.mu.Unlock()
}

func NewFake(w, h int) *Fake { return &Fake{W: w, H: h} }

func (f *Fake) Backend() Backend {
	return Backend{Name: "fake", Screen: f, Input: f, A11y: f, Opener: f, Cursor: f, Clipboard: f, Close: func() error { return nil }}
}

func (f *Fake) record(e string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.FailNext != nil {
		err := f.FailNext
		f.FailNext = nil
		return err
	}
	f.Events = append(f.Events, e)
	return nil
}

// Log returns the recorded events.
func (f *Fake) Log() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.Events...)
}

func (f *Fake) Reset() {
	f.mu.Lock()
	f.Events = nil
	f.mu.Unlock()
}

func (f *Fake) Displays(context.Context) ([]Display, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.Monitors) > 0 {
		return append([]Display(nil), f.Monitors...), nil
	}
	return []Display{{ID: "0", Name: "fake", Bounds: Rect{0, 0, f.W, f.H}, Scale: 1, Primary: true}}, nil
}

// ParseFakeMonitors reads "WxH+X+Y,WxH+X+Y" (X/Y may be negative: "1280x1024-1280+0"); the
// first is the primary display. IDs are the 0-based positions.
func ParseFakeMonitors(spec string) ([]Display, error) {
	var out []Display
	for i, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		var w, h, x, y int
		if _, err := fmt.Sscanf(part, "%dx%d%d%d", &w, &h, &x, &y); err != nil || w <= 0 || h <= 0 {
			return nil, fmt.Errorf("fake monitor %q: want WxH+X+Y", part)
		}
		out = append(out, Display{ID: fmt.Sprint(i), Name: fmt.Sprintf("FAKE-%d", i+1), Bounds: Rect{x, y, w, h}, Scale: 1, Primary: i == 0})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("fake monitors: empty spec")
	}
	return out, nil
}

// Resize changes the display size, as a resolution change on the device would.
func (f *Fake) Resize(w, h int) {
	f.mu.Lock()
	f.W, f.H = w, h
	f.mu.Unlock()
}

func (f *Fake) Capture(_ context.Context, id string, region *Rect) (image.Image, error) {
	f.mu.Lock()
	d := Display{ID: "0", Bounds: Rect{0, 0, f.W, f.H}}
	found := id == "0" && len(f.Monitors) == 0
	for _, m := range f.Monitors {
		if m.ID == id {
			d, found = m, true
		}
	}
	f.mu.Unlock()
	if !found {
		return nil, fmt.Errorf("no display %q", id)
	}
	r := Rect{0, 0, d.Bounds.W, d.Bounds.H}
	if region != nil {
		r = region.Intersect(r)
	}
	img := image.NewRGBA(image.Rect(0, 0, r.W, r.H))
	// The display's blue is parsed once per capture: per pixel it made a 1920×1080 capture too
	// slow for the live-view tests under -race.
	blue := fakeBlue(d)
	for y := 0; y < r.H; y++ {
		for x := 0; x < r.W; x++ {
			img.Set(x, y, fakePixel(d, blue, r.X+x, r.Y+y))
		}
	}
	return img, nil
}

// FakePixel is the colour of display pixel (x, y) of d: red follows the x position within the
// display, green the y position, blue tells the displays apart (128 for "0", +40 per display).
func FakePixel(d Display, x, y int) color.RGBA {
	return fakePixel(d, fakeBlue(d), x, y)
}

func fakeBlue(d Display) uint8 {
	var n int
	_, _ = fmt.Sscan(d.ID, &n)
	return uint8(128 + 40*n)
}

func fakePixel(d Display, blue uint8, x, y int) color.RGBA {
	return color.RGBA{uint8(x * 255 / max(1, d.Bounds.W)), uint8(y * 255 / max(1, d.Bounds.H)), blue, 255}
}

func (f *Fake) MoveTo(_ context.Context, x, y int) error {
	f.mu.Lock()
	f.X, f.Y = x, y
	f.mu.Unlock()
	return f.record(fmt.Sprintf("move %d,%d", x, y))
}

func (f *Fake) Button(_ context.Context, b Button, down bool) error {
	return f.record(fmt.Sprintf("%s %s", b, updown(down)))
}

func (f *Fake) Scroll(_ context.Context, dx, dy int) error {
	return f.record(fmt.Sprintf("scroll %d,%d", dx, dy))
}

func (f *Fake) Key(_ context.Context, k Key, down bool) error {
	return f.record(fmt.Sprintf("key %s %s", k, updown(down)))
}

func (f *Fake) TypeText(_ context.Context, text string) error {
	return f.record("type " + text)
}

func (f *Fake) Tree(_ context.Context, opts TreeOptions) (*Node, error) {
	if f.Root == nil {
		return &Node{Role: "desktop"}, nil
	}
	return FilterTree(f.Root, opts), nil
}

func (f *Fake) OpenURL(_ context.Context, u string) error {
	f.mu.Lock()
	f.Opened = append(f.Opened, u)
	f.mu.Unlock()
	return f.record("open-url " + u)
}

func (f *Fake) OpenApp(_ context.Context, a string) error {
	f.mu.Lock()
	f.Opened = append(f.Opened, a)
	f.mu.Unlock()
	return f.record("open-app " + a)
}

func updown(down bool) string {
	if down {
		return "down"
	}
	return "up"
}

// FilterTree keeps nodes matching opts.Filter plus their ancestors, and caps depth/count.
func FilterTree(root *Node, opts TreeOptions) *Node {
	if root == nil {
		return nil
	}
	maxNodes := opts.MaxNodes
	if maxNodes <= 0 {
		maxNodes = 2000
	}
	count := 0
	needle := strings.ToLower(strings.TrimSpace(opts.Filter))
	var walk func(n *Node, depth int) *Node
	walk = func(n *Node, depth int) *Node {
		if count >= maxNodes || (opts.MaxDepth > 0 && depth > opts.MaxDepth) {
			return nil
		}
		cp := *n
		cp.Children = nil
		count++
		for _, c := range n.Children {
			if k := walk(c, depth+1); k != nil {
				cp.Children = append(cp.Children, k)
			}
		}
		if needle != "" && len(cp.Children) == 0 && !matches(n, needle) && depth > 0 {
			count--
			return nil
		}
		return &cp
	}
	return walk(root, 0)
}

func matches(n *Node, needle string) bool {
	return strings.Contains(strings.ToLower(n.Name), needle) ||
		strings.Contains(strings.ToLower(n.Value), needle) ||
		strings.Contains(strings.ToLower(n.Role), needle)
}
