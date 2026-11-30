// Package control turns device commands into platform calls: scaled JPEG
// screenshots, clicks with counts, drags, scrolls, key combos and typing.
// It is OS-independent; every OS difference sits behind platform.Backend.
package control

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"time"

	"golang.org/x/image/draw"

	"jagentdesk/device-agent/internal/platform"
)

// MaxLongSide is the spec 45.3 limit for screenshots sent to a model.
const MaxLongSide = 1280

// Controller drives one backend.
type Controller struct {
	B platform.Backend
	// Sleep is replaced in tests.
	Sleep func(ctx context.Context, d time.Duration) error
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
	img, err := s.Capture(ctx, d.ID, &region)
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
