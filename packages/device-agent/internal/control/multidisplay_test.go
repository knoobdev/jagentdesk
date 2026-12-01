package control

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"testing"

	"jagentdesk/device-agent/internal/platform"
)

// A 1920×1080 primary at 0,0 with a 1280×1024 monitor on its left (negative desktop x) and a
// 1280×1024 monitor on its right, as RandR, EnumDisplayMonitors and the macOS layout report them.
func threeMonitors() []platform.Display {
	return []platform.Display{
		{ID: "0", Name: "primary", Bounds: platform.Rect{X: 0, Y: 0, W: 1920, H: 1080}, Scale: 1, Primary: true},
		{ID: "1", Name: "left", Bounds: platform.Rect{X: -1280, Y: 0, W: 1280, H: 1024}, Scale: 1},
		{ID: "2", Name: "right", Bounds: platform.Rect{X: 1920, Y: 56, W: 1280, H: 1024}, Scale: 1},
	}
}

func newMulti(ms []platform.Display) (*Controller, *platform.Fake) {
	c, f := newTest(1920, 1080)
	f.Monitors = ms
	return c, f
}

func TestUnionBoundsCoversMonitorsLeftOfPrimary(t *testing.T) {
	got := UnionBounds(threeMonitors())
	want := platform.Rect{X: -1280, Y: 0, W: 1280 + 1920 + 1280, H: 1080}
	if got != want {
		t.Fatalf("union %+v, want %+v", got, want)
	}
	if one := UnionBounds(threeMonitors()[:1]); one != (platform.Rect{W: 1920, H: 1080}) {
		t.Fatalf("one display %+v", one)
	}
}

func TestDisplayAtPicksTheMonitorUnderAPoint(t *testing.T) {
	ms := threeMonitors()
	cases := []struct {
		x, y int
		id   string
		ok   bool
	}{
		{-1280, 0, "1", true},
		{-1, 1023, "1", true},
		{0, 0, "0", true},
		{1919, 1079, "0", true},
		{1920, 56, "2", true},
		{3199, 1079, "2", true},
		{-1, 1050, "", false}, // under the shorter left monitor
		{1920, 10, "", false}, // above the right monitor
	}
	for _, tc := range cases {
		d, ok := DisplayAt(ms, tc.x, tc.y)
		if ok != tc.ok || d.ID != tc.id {
			t.Errorf("DisplayAt(%d,%d) = %q,%v want %q,%v", tc.x, tc.y, d.ID, ok, tc.id, tc.ok)
		}
	}
}

func TestStitchRectPlacesMonitorsAtTheirScaledOffsets(t *testing.T) {
	u := UnionBounds(threeMonitors())
	// 4480×1080 scaled to a 1280 long side: factor 1280/4480.
	f := 1280.0 / 4480.0
	want := map[string]image.Rectangle{
		"1": image.Rect(0, 0, 366, 293),
		"0": image.Rect(366, 0, 914, 309),
		"2": image.Rect(914, 16, 1280, 309),
	}
	for _, m := range threeMonitors() {
		if got := StitchRect(u, m.Bounds, f, f); got != want[m.ID] {
			t.Errorf("display %s at %v, want %v", m.ID, got, want[m.ID])
		}
	}
}

func TestResolveAllDisplaysIsTheUnion(t *testing.T) {
	c, _ := newMulti(threeMonitors())
	d, err := c.ResolveDisplay(context.Background(), AllDisplays)
	if err != nil {
		t.Fatal(err)
	}
	if d.ID != AllDisplays || d.Bounds != (platform.Rect{X: -1280, Y: 0, W: 4480, H: 1080}) {
		t.Fatalf("%+v", d)
	}
	ms, _ := c.Members(context.Background())
	if len(ms) != 3 {
		t.Fatalf("members %d", len(ms))
	}
	if _, err := c.ResolveDisplay(context.Background(), "9"); err == nil {
		t.Fatal("unknown display accepted")
	}
}

// blueAt reads the fake's display tag (blue: 128 + 40 × display number, 0 in a gap).
func blueAt(img image.Image, x, y int) int {
	_, _, b, _ := img.At(img.Bounds().Min.X+x, img.Bounds().Min.Y+y).RGBA()
	return int(b >> 8)
}

func near(a, b int) bool { return a-b < 14 && b-a < 14 }

func TestLiveFrameOfAllDisplaysStitchesByPosition(t *testing.T) {
	c, _ := newMulti(threeMonitors())
	ctx := context.Background()
	all, _ := c.ResolveDisplay(ctx, AllDisplays)
	f, err := c.LiveFrame(ctx, all, 1280, nil)
	if err != nil {
		t.Fatal(err)
	}
	if f.OriginX != -1280 || f.OriginY != 0 || f.SourceWidth != 4480 || f.SourceHeight != 1080 {
		t.Fatalf("frame covers %d,%d %dx%d", f.OriginX, f.OriginY, f.SourceWidth, f.SourceHeight)
	}
	if b := f.Image.Rect; b.Dx() != 1280 || b.Dy() != 309 {
		t.Fatalf("frame %v", b)
	}
	checks := []struct {
		x, y, blue int
	}{
		{100, 100, 168},  // left monitor ("1")
		{600, 100, 128},  // primary ("0")
		{1100, 100, 208}, // right monitor ("2")
		{100, 305, 0},    // gap under the left monitor
		{1100, 5, 0},     // gap above the right monitor
	}
	for _, ck := range checks {
		if got := blueAt(f.Image, ck.x, ck.y); got != ck.blue {
			t.Errorf("pixel %d,%d blue %d, want %d", ck.x, ck.y, got, ck.blue)
		}
	}
}

func TestScreenshotOfAllDisplaysRegionCrossesMonitors(t *testing.T) {
	c, _ := newMulti(threeMonitors())
	// 200 px either side of the left/primary edge (union x 1280).
	shot, err := c.Screenshot(context.Background(), ShotOptions{DisplayID: AllDisplays, Region: &platform.Rect{X: 1080, Y: 0, W: 400, H: 100}, Quality: 90})
	if err != nil {
		t.Fatal(err)
	}
	if shot.OriginX != -200 || shot.OriginY != 0 || shot.SourceWidth != 400 || shot.Scale != 1 {
		t.Fatalf("%+v", shot)
	}
	img, err := jpeg.Decode(bytes.NewReader(shot.JPEG))
	if err != nil {
		t.Fatal(err)
	}
	if !near(blueAt(img, 50, 50), 168) || !near(blueAt(img, 350, 50), 128) {
		t.Fatalf("blue %d | %d", blueAt(img, 50, 50), blueAt(img, 350, 50))
	}
	// Image point → desktop pixel: 50 px left of the edge is on the left monitor.
	if x, y := shot.Point(150, 10); x != -50 || y != 10 {
		t.Fatalf("point %d,%d", x, y)
	}
}

func TestScreenshotOfOneDisplayKeepsItsOwnPixels(t *testing.T) {
	c, _ := newMulti(threeMonitors())
	shot, err := c.Screenshot(context.Background(), ShotOptions{DisplayID: "2", Quality: 90})
	if err != nil {
		t.Fatal(err)
	}
	if shot.OriginX != 1920 || shot.OriginY != 56 || shot.SourceWidth != 1280 || shot.SourceHeight != 1024 {
		t.Fatalf("%+v", shot)
	}
	img, _ := jpeg.Decode(bytes.NewReader(shot.JPEG))
	if !near(blueAt(img, 10, 10), 208) {
		t.Fatalf("blue %d", blueAt(img, 10, 10))
	}
}
