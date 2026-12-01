// Package control turns device commands into platform calls: scaled JPEG
// screenshots, clicks with counts, drags, scrolls, key combos and typing.
// It is OS-independent; every OS difference sits behind platform.Backend.
package control

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	"image/jpeg"
	"math"
	"runtime"
	"sync"
	"time"

	"golang.org/x/image/draw"

	"jagentdesk/device-agent/internal/platform"
)

// MaxLongSide is the spec 45.3 limit for screenshots sent to a model.
const MaxLongSide = 1280

// MaxVideoLongSide bounds the H.264 live view (DEVICE_VIDEO_MAX_EDGE); JPEG frames and
// screenshots stay at MaxLongSide.
const MaxVideoLongSide = 3840

// AllDisplays is the display id of the whole virtual desktop (ADR-0082): every monitor drawn at
// its desktop position in one picture, input in the same pixels. Monitors that do not touch
// leave gaps, which are black and take no input.
const AllDisplays = "all"

// Controller drives one backend.
type Controller struct {
	B platform.Backend
	// Sleep is replaced in tests.
	Sleep func(ctx context.Context, d time.Duration) error

	// members are the monitors behind the last AllDisplays resolve: a live stream resolves about
	// once a second and stitches every frame from these.
	membersMu sync.Mutex
	members   []platform.Display
}

func New(b platform.Backend) *Controller {
	return &Controller{B: b, Sleep: sleepCtx}
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (c *Controller) screen() (platform.Screen, error) {
	if c.B.Screen == nil {
		return nil, fmt.Errorf("screen capture: %w", platform.ErrUnsupported)
	}
	return c.B.Screen, nil
}

func (c *Controller) input() (platform.Input, error) {
	if c.B.Input == nil {
		return nil, fmt.Errorf("input: %w", platform.ErrUnsupported)
	}
	return c.B.Input, nil
}

// Shot is a captured, scaled screenshot. Image coordinates map back to
// physical desktop pixels as: physX = OriginX + imgX*Scale.
type Shot struct {
	JPEG      []byte  `json:"-"`
	Width     int     `json:"width"`
	Height    int     `json:"height"`
	Scale     float64 `json:"scale"`
	OriginX   int     `json:"originX"`
	OriginY   int     `json:"originY"`
	DisplayID string  `json:"displayId"`
	// Physical size of the captured area.
	SourceWidth  int `json:"sourceWidth"`
	SourceHeight int `json:"sourceHeight"`
}

type ShotOptions struct {
	DisplayID string
	// Region in physical pixels relative to the display; nil = whole display.
	Region      *platform.Rect
	MaxLongSide int
	Quality     int
}

// ResolveDisplay picks the requested display or the primary one.
func (c *Controller) ResolveDisplay(ctx context.Context, id string) (platform.Display, error) {
	s, err := c.screen()
	if err != nil {
		return platform.Display{}, err
	}
	ds, err := s.Displays(ctx)
	if err != nil {
		return platform.Display{}, err
	}
	if len(ds) == 0 {
		return platform.Display{}, errors.New("no display")
	}
	if id == AllDisplays {
		c.membersMu.Lock()
		c.members = ds
		c.membersMu.Unlock()
		return AllOf(ds), nil
	}
	for _, d := range ds {
		if (id == "" && d.Primary) || (id != "" && d.ID == id) {
			return d, nil
		}
	}
	if id == "" {
		return ds[0], nil
	}
	return platform.Display{}, fmt.Errorf("display %q not found", id)
}

// AllOf is the AllDisplays display of these monitors: their union, at the primary's scale.
func AllOf(ds []platform.Display) platform.Display {
	all := platform.Display{ID: AllDisplays, Name: "All displays", Bounds: UnionBounds(ds), Scale: 1}
	for _, d := range ds {
		if d.Primary && d.Scale > 0 {
			all.Scale = d.Scale
		}
	}
	return all
}

// UnionBounds is the smallest rectangle covering every display, in desktop pixels; X/Y are
// negative when a monitor sits left of or above the primary.
func UnionBounds(ds []platform.Display) platform.Rect {
	if len(ds) == 0 {
		return platform.Rect{}
	}
	b := ds[0].Bounds
	x0, y0, x1, y1 := b.X, b.Y, b.X+b.W, b.Y+b.H
	for _, d := range ds[1:] {
		x0, y0 = min(x0, d.Bounds.X), min(y0, d.Bounds.Y)
		x1, y1 = max(x1, d.Bounds.X+d.Bounds.W), max(y1, d.Bounds.Y+d.Bounds.H)
	}
	return platform.Rect{X: x0, Y: y0, W: x1 - x0, H: y1 - y0}
}

// DisplayAt is the monitor showing desktop pixel (x, y).
func DisplayAt(ds []platform.Display, x, y int) (platform.Display, bool) {
	for _, d := range ds {
		b := d.Bounds
		if x >= b.X && y >= b.Y && x < b.X+b.W && y < b.Y+b.H {
			return d, true
		}
	}
	return platform.Display{}, false
}

// Members are the monitors stitched into AllDisplays (enumerated now when none are known yet).
func (c *Controller) Members(ctx context.Context) ([]platform.Display, error) {
	c.membersMu.Lock()
	ds := c.members
	c.membersMu.Unlock()
	if len(ds) > 0 {
		return ds, nil
	}
	if _, err := c.ResolveDisplay(ctx, AllDisplays); err != nil {
		return nil, err
	}
	c.membersMu.Lock()
	defer c.membersMu.Unlock()
	return c.members, nil
}

// capture grabs region (relative to d's origin; nil = all of d) at physical resolution. For
// AllDisplays it grabs each monitor's part and places it at its desktop position.
func (c *Controller) capture(ctx context.Context, s platform.Screen, d platform.Display, region *platform.Rect) (image.Image, error) {
	if d.ID != AllDisplays {
		return s.Capture(ctx, d.ID, region)
	}
	r := platform.Rect{W: d.Bounds.W, H: d.Bounds.H}
	if region != nil {
		r = region.Intersect(r)
	}
	if r.Empty() {
		return nil, errors.New("region is outside the display")
	}
	ms, err := c.Members(ctx)
	if err != nil {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, r.W, r.H))
	fillOpaqueBlack(img)
	for _, m := range ms {
		// m in union-relative pixels, clipped to the wanted region.
		at := platform.Rect{X: m.Bounds.X - d.Bounds.X, Y: m.Bounds.Y - d.Bounds.Y, W: m.Bounds.W, H: m.Bounds.H}
		part := at.Intersect(r)
		if part.Empty() {
			continue
		}
		sub, err := s.Capture(ctx, m.ID, &platform.Rect{X: part.X - at.X, Y: part.Y - at.Y, W: part.W, H: part.H})
		if err != nil {
			return nil, err
		}
		draw.Copy(img, image.Point{X: part.X - r.X, Y: part.Y - r.Y}, sub, sub.Bounds(), draw.Src, nil)
	}
	return img, nil
}

func fillOpaqueBlack(img *image.RGBA) {
	for i := 0; i+3 < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = 0, 0, 0, 0xff
	}
}

// Screenshot captures and downsizes so the long side is ≤ MaxLongSide.
func (c *Controller) Screenshot(ctx context.Context, o ShotOptions) (*Shot, error) {
	s, err := c.screen()
	if err != nil {
		return nil, err
	}
	d, err := c.ResolveDisplay(ctx, o.DisplayID)
	if err != nil {
		return nil, err
	}
	region := platform.Rect{W: d.Bounds.W, H: d.Bounds.H}
	if o.Region != nil {
		region = o.Region.Intersect(region)
		if region.Empty() {
			return nil, errors.New("region is outside the display")
		}
	}
	if _, fast := s.(platform.ScaledScreen); fast && o.Region == nil {
		// The whole display: grab it scaled the way the live view does (MIT-SHM, StretchBlt).
		maxLong := o.MaxLongSide
		if maxLong <= 0 || maxLong > MaxLongSide {
			maxLong = MaxLongSide
		}
		f, err := c.LiveFrame(ctx, d, maxLong, nil)
		if err != nil {
			return nil, err
		}
		quality := o.Quality
		var buf bytes.Buffer
		jpegBytes, err := EncodeJPEG(f.Image, quality, &buf)
		if err != nil {
			return nil, err
		}
		b := f.Image.Rect
		return &Shot{
			JPEG: jpegBytes, Width: b.Dx(), Height: b.Dy(), Scale: float64(f.SourceWidth) / float64(b.Dx()),
			OriginX: f.OriginX, OriginY: f.OriginY, DisplayID: d.ID,
			SourceWidth: f.SourceWidth, SourceHeight: f.SourceHeight,
		}, nil
	}
	img, err := c.capture(ctx, s, d, &region)
	if err != nil {
		return nil, err
	}
	maxLong := o.MaxLongSide
	if maxLong <= 0 || maxLong > MaxLongSide {
		maxLong = MaxLongSide
	}
	quality := o.Quality
	if quality <= 0 || quality > 95 {
		quality = 70
	}
	scaled, scale := Downscale(img, maxLong)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, scaled, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	b := scaled.Bounds()
	return &Shot{
		JPEG: buf.Bytes(), Width: b.Dx(), Height: b.Dy(), Scale: scale,
		OriginX: d.Bounds.X + region.X, OriginY: d.Bounds.Y + region.Y, DisplayID: d.ID,
		SourceWidth: img.Bounds().Dx(), SourceHeight: img.Bounds().Dy(),
	}, nil
}

// Downscale returns img scaled so its long side is ≤ maxLong, and the factor
// physical/scaled (≥ 1).
func Downscale(img image.Image, maxLong int) (image.Image, float64) {
	b := img.Bounds()
	long := max(b.Dx(), b.Dy())
	if long <= maxLong {
		return img, 1
	}
	scale := float64(long) / float64(maxLong)
	w := max(1, int(float64(b.Dx())/scale+0.5))
	h := max(1, int(float64(b.Dy())/scale+0.5))
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), img, b, draw.Src, nil)
	return dst, float64(b.Dx()) / float64(w)
}

// Point maps image coordinates of a Shot back to physical desktop pixels.
func (s *Shot) Point(x, y float64) (int, int) {
	return s.OriginX + int(x*s.Scale+0.5), s.OriginY + int(y*s.Scale+0.5)
}

// Click moves to (x, y) and clicks count times (1 = click, 2 = double, 3 = triple).
func (c *Controller) Click(ctx context.Context, x, y int, b platform.Button, count int) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	if b == "" {
		b = platform.ButtonLeft
	}
	if count <= 0 {
		count = 1
	}
	if count > 3 {
		return errors.New("count must be 1–3")
	}
	if err := in.MoveTo(ctx, x, y); err != nil {
		return err
	}
	if err := c.Sleep(ctx, 15*time.Millisecond); err != nil {
		return err
	}
	for i := 0; i < count; i++ {
		if err := in.Button(ctx, b, true); err != nil {
			return err
		}
		if err := c.Sleep(ctx, 12*time.Millisecond); err != nil {
			return err
		}
		if err := in.Button(ctx, b, false); err != nil {
			return err
		}
		if i < count-1 {
			// Well inside every OS's double-click interval (≥ 200 ms).
			if err := c.Sleep(ctx, 40*time.Millisecond); err != nil {
				return err
			}
		}
	}
	return nil
}

// LongPress holds the button at (x, y).
func (c *Controller) LongPress(ctx context.Context, x, y int, b platform.Button, hold time.Duration) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	if b == "" {
		b = platform.ButtonLeft
	}
	if err := in.MoveTo(ctx, x, y); err != nil {
		return err
	}
	if err := in.Button(ctx, b, true); err != nil {
		return err
	}
	serr := c.Sleep(ctx, hold)
	if err := in.Button(ctx, b, false); err != nil {
		return err
	}
	return serr
}

type Point struct{ X, Y int }

// Drag presses at the first point, moves through the rest in steps, releases at the last.
func (c *Controller) Drag(ctx context.Context, path []Point, b platform.Button, duration time.Duration) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	if len(path) < 2 {
		return errors.New("drag needs at least two points")
	}
	if b == "" {
		b = platform.ButtonLeft
	}
	if duration <= 0 {
		duration = 300 * time.Millisecond
	}
	if err := in.MoveTo(ctx, path[0].X, path[0].Y); err != nil {
		return err
	}
	if err := in.Button(ctx, b, true); err != nil {
		return err
	}
	release := func() { _ = in.Button(context.WithoutCancel(ctx), b, false) }
	const stepsPerSegment = 10
	stepDelay := duration / time.Duration(stepsPerSegment*(len(path)-1))
	for i := 1; i < len(path); i++ {
		from, to := path[i-1], path[i]
		for s := 1; s <= stepsPerSegment; s++ {
			x := from.X + (to.X-from.X)*s/stepsPerSegment
			y := from.Y + (to.Y-from.Y)*s/stepsPerSegment
			if err := in.MoveTo(ctx, x, y); err != nil {
				release()
				return err
			}
			if err := c.Sleep(ctx, stepDelay); err != nil {
				release()
				return err
			}
		}
	}
	return in.Button(ctx, b, false)
}

// Scroll moves the pointer to (x, y) when given, then scrolls by ticks.
func (c *Controller) Scroll(ctx context.Context, at *Point, dx, dy int) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	if at != nil {
		if err := in.MoveTo(ctx, at.X, at.Y); err != nil {
			return err
		}
	}
	return in.Scroll(ctx, dx, dy)
}

// Keys presses a combo ("ctrl+s") repeat times: modifiers down, key tap, modifiers up in reverse.
func (c *Controller) Keys(ctx context.Context, combo string, repeat int) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	keys, err := platform.ParseCombo(combo)
	if err != nil {
		return err
	}
	if repeat <= 0 {
		repeat = 1
	}
	for r := 0; r < repeat; r++ {
		pressed := make([]platform.Key, 0, len(keys))
		var perr error
		for _, k := range keys {
			if perr = in.Key(ctx, k, true); perr != nil {
				break
			}
			pressed = append(pressed, k)
		}
		// Always release what was pressed, even after an error or cancel.
		for i := len(pressed) - 1; i >= 0; i-- {
			if err := in.Key(context.WithoutCancel(ctx), pressed[i], false); err != nil && perr == nil {
				perr = err
			}
		}
		if perr != nil {
			return perr
		}
		if err := c.Sleep(ctx, 10*time.Millisecond); err != nil {
			return err
		}
	}
	return nil
}

// Type enters text, in slices so a Stop between slices takes effect quickly.
func (c *Controller) Type(ctx context.Context, text string) error {
	in, err := c.input()
	if err != nil {
		return err
	}
	runes := []rune(text)
	const slice = 32
	for i := 0; i < len(runes); i += slice {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := in.TypeText(ctx, string(runes[i:min(len(runes), i+slice)])); err != nil {
			return err
		}
	}
	return nil
}

// Frame is one live-view capture before encoding: the display scaled so its long side is ≤ the
// requested edge, and the physical area it covers.
type Frame struct {
	Image        *image.RGBA
	OriginX      int
	OriginY      int
	SourceWidth  int
	SourceHeight int
}

// LiveFrame captures a display for the live view (ADR-0074 §2). reuse, when it has the right
// size, receives the scaled pixels so a running stream does not allocate a frame per tick. A
// backend that implements platform.ScaledScreen scales during the copy (Windows StretchBlt),
// which avoids copying the full-resolution desktop first.
//
// d is the display as resolved by the caller: a stream resolves it about once a second, not per
// frame (enumerating displays costs more than a frame on some systems).
func (c *Controller) LiveFrame(ctx context.Context, d platform.Display, maxLong int, reuse *image.RGBA) (*Frame, error) {
	s, err := c.screen()
	if err != nil {
		return nil, err
	}
	if maxLong <= 0 || maxLong > MaxVideoLongSide {
		maxLong = MaxLongSide
	}
	w, h := ScaledSize(d.Bounds.W, d.Bounds.H, maxLong)
	dst := reuse
	if dst == nil || dst.Rect.Dx() != w || dst.Rect.Dy() != h {
		dst = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	f := &Frame{Image: dst, OriginX: d.Bounds.X, OriginY: d.Bounds.Y, SourceWidth: d.Bounds.W, SourceHeight: d.Bounds.H}
	if d.ID == AllDisplays {
		return f, c.stitchScaled(ctx, d, dst)
	}
	if scaled, ok := s.(platform.ScaledScreen); ok {
		err := scaled.CaptureScaled(ctx, d, dst)
		if err == nil {
			return f, nil
		}
		if !errors.Is(err, platform.ErrUnsupported) {
			return nil, err
		}
	}
	img, err := c.capture(ctx, s, d, nil)
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	f.SourceWidth, f.SourceHeight = b.Dx(), b.Dy()
	if b.Dx() == w && b.Dy() == h {
		draw.Copy(dst, image.Point{}, img, b, draw.Src, nil)
	} else {
		scaleBands(dst, img)
	}
	return f, nil
}

// stitchScaled draws every monitor of the AllDisplays display all into dst (already the union
// scaled down) at its scaled desktop position, each grabbed the fastest way its backend has.
func (c *Controller) stitchScaled(ctx context.Context, all platform.Display, dst *image.RGBA) error {
	ms, err := c.Members(ctx)
	if err != nil {
		return err
	}
	fillOpaqueBlack(dst)
	fx := float64(dst.Rect.Dx()) / float64(all.Bounds.W)
	fy := float64(dst.Rect.Dy()) / float64(all.Bounds.H)
	for _, m := range ms {
		place := StitchRect(all.Bounds, m.Bounds, fx, fy)
		if place.Empty() {
			continue
		}
		part := image.NewRGBA(image.Rect(0, 0, place.Dx(), place.Dy()))
		f, err := c.LiveFrame(ctx, m, max(place.Dx(), place.Dy()), part)
		if err != nil {
			return err
		}
		src := f.Image
		if src.Rect.Dx() != place.Dx() || src.Rect.Dy() != place.Dy() {
			// ScaledSize rounded the other side one pixel off: fit it to the slot.
			draw.ApproxBiLinear.Scale(dst, place, src, src.Rect, draw.Src, nil)
			continue
		}
		draw.Copy(dst, place.Min, src, src.Rect, draw.Src, nil)
	}
	return nil
}

// StitchRect is where monitor m lands in a picture of the union scaled by fx, fy: its scaled
// offset from the union's top-left (which may be at negative desktop coordinates).
func StitchRect(union, m platform.Rect, fx, fy float64) image.Rectangle {
	x0 := int(math.Round(float64(m.X-union.X) * fx))
	y0 := int(math.Round(float64(m.Y-union.Y) * fy))
	x1 := int(math.Round(float64(m.X+m.W-union.X) * fx))
	y1 := int(math.Round(float64(m.Y+m.H-union.Y) * fy))
	return image.Rect(x0, y0, x1, y1)
}

// scaleBands scales src into dst in horizontal bands on several cores: scaling is about as costly
// as the JPEG encode and splits cleanly by rows.
func scaleBands(dst *image.RGBA, src image.Image) {
	sb := src.Bounds()
	h := dst.Rect.Dy()
	n := min(max(runtime.GOMAXPROCS(0)/2, 1), 4, max(h/64, 1))
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		y0, y1 := h*i/n, h*(i+1)/n
		sy0 := sb.Min.Y + sb.Dy()*y0/h
		sy1 := sb.Min.Y + sb.Dy()*y1/h
		wg.Add(1)
		go func() {
			defer wg.Done()
			band := image.Rect(0, y0, dst.Rect.Dx(), y1)
			draw.ApproxBiLinear.Scale(dst, band, src, image.Rect(sb.Min.X, sy0, sb.Max.X, sy1), draw.Src, nil)
		}()
	}
	wg.Wait()
}

// ScaledSize is the size of a w×h area scaled so its long side is ≤ maxLong.
func ScaledSize(w, h, maxLong int) (int, int) {
	long := max(w, h)
	if long <= maxLong {
		return w, h
	}
	scale := float64(long) / float64(maxLong)
	return max(1, int(float64(w)/scale+0.5)), max(1, int(float64(h)/scale+0.5))
}

// EncodeJPEG encodes a live frame.
func EncodeJPEG(img image.Image, quality int, buf *bytes.Buffer) ([]byte, error) {
	if quality <= 0 || quality > 95 {
		quality = 70
	}
	buf.Reset()
	if err := jpeg.Encode(buf, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	return append([]byte(nil), buf.Bytes()...), nil
}

var castagnoli = crc32.MakeTable(crc32.Castagnoli)

// PixelSum is a cheap fingerprint of a frame's pixels (hardware CRC32-C): equal sums mean an
// unchanged screen, so the live view skips the JPEG encode and the send.
func PixelSum(img *image.RGBA) uint32 {
	return crc32.Checksum(img.Pix, castagnoli)
}
