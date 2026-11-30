// Package platform defines what the device agent needs from an operating
// system: screen capture, synthetic input, an accessibility tree and a way to
// open apps and URLs. Each OS backend lives in its own package; everything
// above this layer (scaling, click counts, drags, key combos, Unicode typing
// policy) is OS-independent and tested against the Fake backend.
package platform

import (
	"context"
	"errors"
	"image"
)

// Rect is in physical pixels of the virtual desktop (all displays).
type Rect struct {
	X, Y, W, H int
}

func (r Rect) Empty() bool { return r.W <= 0 || r.H <= 0 }

// Intersect clips r to o.
func (r Rect) Intersect(o Rect) Rect {
	x0, y0 := max(r.X, o.X), max(r.Y, o.Y)
	x1, y1 := min(r.X+r.W, o.X+o.W), min(r.Y+r.H, o.Y+o.H)
	if x1 <= x0 || y1 <= y0 {
		return Rect{}
	}
	return Rect{x0, y0, x1 - x0, y1 - y0}
}

// Display is one monitor. Bounds are physical pixels in desktop coordinates.
type Display struct {
	ID      string  `json:"id"`
	Name    string  `json:"name,omitempty"`
	Bounds  Rect    `json:"bounds"`
	Scale   float64 `json:"scale"` // physical pixels per logical point (macOS Retina = 2)
	Primary bool    `json:"primary"`
}

// Screen captures pixels.
type Screen interface {
	Displays(ctx context.Context) ([]Display, error)
	// Capture returns the given region of a display at physical resolution.
	// region is relative to the display's origin; nil means the whole display.
	Capture(ctx context.Context, displayID string, region *Rect) (image.Image, error)
}

// ScaledScreen is implemented by backends with a faster whole-display grab for the live view
// (X11 MIT-SHM, Windows StretchBlt). dst's size is the scaled size; d is the display as the caller
// resolved it (a stream resolves displays about once a second, not per frame). Answer
// ErrUnsupported to make the caller fall back to Capture.
type ScaledScreen interface {
	CaptureScaled(ctx context.Context, d Display, dst *image.RGBA) error
}

type Button string

const (
	ButtonLeft   Button = "left"
	ButtonRight  Button = "right"
	ButtonMiddle Button = "middle"
)

// Input synthesizes events. Coordinates are physical desktop pixels.
type Input interface {
	MoveTo(ctx context.Context, x, y int) error
	Button(ctx context.Context, b Button, down bool) error
	// Scroll by wheel ticks; positive dy scrolls down, positive dx scrolls right.
	Scroll(ctx context.Context, dx, dy int) error
	Key(ctx context.Context, k Key, down bool) error
	// TypeText enters text as the user would type it, including characters the
	// current keyboard layout has no key for (Vietnamese, emoji, CJK).
	TypeText(ctx context.Context, text string) error
}

// PixelScroller is implemented by Input backends that scroll by pixels (trackpads, smooth
// scrolling; `scroll` with `unit: "pixel"`). Others get wheel notches accumulated from pixels.
type PixelScroller interface {
	ScrollPixels(ctx context.Context, dx, dy float64) error
}

// Cursor is the pointer as the live view shows it (ADR-0076 §2). X/Y are physical desktop
// pixels. Shape identifies the image: it changes when the image does, so the stream sends an
// image only for a shape it has not sent yet.
type Cursor struct {
	X, Y    int
	Visible bool
	Shape   string
	// Image is set when the caller asked for it: straight-alpha RGBA, HotX/HotY in image pixels,
	// Scale image pixels per desktop pixel (0 = 1).
	Image      *image.RGBA
	HotX, HotY int
	Scale      float64
}

// CursorSource reads the pointer. withImage=false must be cheap (it runs up to 60 times a
// second); withImage=true runs once per new shape.
type CursorSource interface {
	Cursor(ctx context.Context, withImage bool) (Cursor, error)
}

// Clipboard reads and writes the system clipboard (ADR-0076 §2). The agent checks the owner's
// permission before any call.
type Clipboard interface {
	ReadText(ctx context.Context) (string, error)
	WriteText(ctx context.Context, text string) error
	// ChangeCount changes whenever the clipboard content changes (Windows sequence number, macOS
	// changeCount, X11 selection owner timestamp). ok=false: not available, the caller compares
	// the text instead.
	ChangeCount(ctx context.Context) (n uint64, ok bool, err error)
}

// ClipboardImages is implemented by clipboards that also carry PNG images.
type ClipboardImages interface {
	ReadImagePNG(ctx context.Context) ([]byte, error)
	WriteImagePNG(ctx context.Context, png []byte) error
}

// Node is one accessibility element. Bounds are physical desktop pixels.
type Node struct {
	Role     string  `json:"role"`
	Name     string  `json:"name,omitempty"`
	Value    string  `json:"value,omitempty"`
	Bounds   *Rect   `json:"bounds,omitempty"`
	Focused  bool    `json:"focused,omitempty"`
	Enabled  *bool   `json:"enabled,omitempty"`
	App      string  `json:"app,omitempty"`
	Children []*Node `json:"children,omitempty"`
}

type TreeOptions struct {
	// Filter keeps elements whose name/value/role contains it (case-insensitive) and their ancestors.
	Filter   string
	MaxDepth int
	MaxNodes int
	// FocusedAppOnly walks only the application that has keyboard focus.
	FocusedAppOnly bool
}

// Accessibility reads the UI tree.
type Accessibility interface {
	Tree(ctx context.Context, opts TreeOptions) (*Node, error)
}

// Opener launches apps and URLs.
type Opener interface {
	OpenURL(ctx context.Context, url string) error
	OpenApp(ctx context.Context, app string) error
}

// Backend bundles one OS's implementations. Any part may be nil when the
// platform or the current permissions do not provide it.
type Backend struct {
	Name   string
	Screen Screen
	Input  Input
	A11y   Accessibility
	Opener Opener
	// Cursor and Clipboard are optional (ADR-0076): nil = not on this OS / session type.
	Cursor    CursorSource
	Clipboard Clipboard
	// Permissions reports missing OS grants (macOS Screen Recording/Accessibility).
	Permissions func() []PermissionStatus
	// RequestPermissions shows the OS prompts for missing grants (macOS first run).
	RequestPermissions func()
	Close              func() error
}

type PermissionStatus struct {
	Name    string `json:"name"`
	Granted bool   `json:"granted"`
	Hint    string `json:"hint,omitempty"`
}

var (
	ErrUnsupported = errors.New("not supported on this platform")
	ErrPermission  = errors.New("the device owner has not granted the OS permission")
)
