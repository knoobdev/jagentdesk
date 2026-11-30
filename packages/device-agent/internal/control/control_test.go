package control

import (
	"bytes"
	"context"
	"image/jpeg"
	"reflect"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/platform"
)

func newTest(w, h int) (*Controller, *platform.Fake) {
	f := platform.NewFake(w, h)
	c := New(f.Backend())
	c.Sleep = func(context.Context, time.Duration) error { return nil }
	return c, f
}

func TestScreenshotDownscalesToLongSide1280(t *testing.T) {
	c, _ := newTest(2880, 1800)
	shot, err := c.Screenshot(context.Background(), ShotOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if shot.Width != 1280 || shot.Height != 800 {
		t.Fatalf("got %dx%d", shot.Width, shot.Height)
	}
	if shot.Scale != 2.25 {
		t.Fatalf("scale %v", shot.Scale)
	}
	img, err := jpeg.Decode(bytes.NewReader(shot.JPEG))
	if err != nil || img.Bounds().Dx() != 1280 {
		t.Fatalf("jpeg decode %v", err)
	}
	x, y := shot.Point(640, 400)
	if x != 1440 || y != 900 {
		t.Fatalf("point %d,%d", x, y)
	}
}

func TestScreenshotRegionKeepsOrigin(t *testing.T) {
	c, _ := newTest(1920, 1080)
	shot, err := c.Screenshot(context.Background(), ShotOptions{Region: &platform.Rect{X: 100, Y: 50, W: 400, H: 300}})
	if err != nil {
		t.Fatal(err)
	}
	if shot.Width != 400 || shot.Scale != 1 || shot.OriginX != 100 || shot.OriginY != 50 {
		t.Fatalf("%+v", shot)
	}
	if _, err := c.Screenshot(context.Background(), ShotOptions{Region: &platform.Rect{X: 5000, Y: 0, W: 10, H: 10}}); err == nil {
		t.Fatal("out-of-display region accepted")
	}
}

func TestSmallScreenNotUpscaled(t *testing.T) {
	c, _ := newTest(800, 600)
	shot, _ := c.Screenshot(context.Background(), ShotOptions{})
	if shot.Width != 800 || shot.Scale != 1 {
		t.Fatalf("%+v", shot)
	}
}

func TestDoubleRightClick(t *testing.T) {
	c, f := newTest(100, 100)
	if err := c.Click(context.Background(), 10, 20, platform.ButtonRight, 2); err != nil {
		t.Fatal(err)
	}
	want := []string{"move 10,20", "right down", "right up", "right down", "right up"}
	if !reflect.DeepEqual(f.Log(), want) {
		t.Fatalf("%v", f.Log())
	}
}

func TestKeyComboReleasesInReverse(t *testing.T) {
	c, f := newTest(100, 100)
	if err := c.Keys(context.Background(), "ctrl+shift+T", 1); err != nil {
		t.Fatal(err)
	}
	want := []string{"key ctrl down", "key shift down", "key t down", "key t up", "key shift up", "key ctrl up"}
	if !reflect.DeepEqual(f.Log(), want) {
		t.Fatalf("%v", f.Log())
	}
}

func TestKeyComboReleasesAfterFailure(t *testing.T) {
	c, f := newTest(100, 100)
	// The fake fails the third event (the main key press); modifiers still come up.
	calls := 0
	in := &failingInput{Fake: f, failAt: 3, calls: &calls}
	c.B.Input = in
	if err := c.Keys(context.Background(), "cmd+alt+q", 1); err == nil {
		t.Fatal("expected error")
	}
	want := []string{"key meta down", "key alt down", "key alt up", "key meta up"}
	if !reflect.DeepEqual(f.Log(), want) {
		t.Fatalf("%v", f.Log())
	}
}

type failingInput struct {
	*platform.Fake
	failAt int
	calls  *int
}

func (f *failingInput) Key(ctx context.Context, k platform.Key, down bool) error {
	*f.calls++
	if *f.calls == f.failAt {
		return context.DeadlineExceeded
	}
	return f.Fake.Key(ctx, k, down)
}

func TestDragPath(t *testing.T) {
	c, f := newTest(100, 100)
	if err := c.Drag(context.Background(), []Point{{0, 0}, {100, 50}}, "", time.Millisecond); err != nil {
		t.Fatal(err)
	}
	log := f.Log()
	if log[0] != "move 0,0" || log[1] != "left down" || log[len(log)-2] != "move 100,50" || log[len(log)-1] != "left up" {
		t.Fatalf("%v", log)
	}
}

func TestTypeVietnameseInSlices(t *testing.T) {
	c, f := newTest(100, 100)
	text := "Xin chào, tôi là trợ lý ảo — đây là một dòng tiếng Việt có dấu ữ ỹ 🙂"
	if err := c.Type(context.Background(), text); err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, e := range f.Log() {
		got += e[len("type "):]
	}
	if got != text {
		t.Fatalf("%q", got)
	}
}

func TestParseCombos(t *testing.T) {
	cases := map[string]string{"ctrl++": "ctrl,+", "Return": "enter", "cmd+S": "meta,s", "F5": "f5", "super+space": "meta,space"}
	for in, want := range cases {
		keys, err := platform.ParseCombo(in)
		if err != nil {
			t.Fatalf("%s: %v", in, err)
		}
		got := ""
		for i, k := range keys {
			if i > 0 {
				got += ","
			}
			got += k.String()
		}
		if got != want {
			t.Fatalf("%s: got %s want %s", in, got, want)
		}
	}
	if _, err := platform.ParseCombo("ctrl+bogus"); err == nil {
		t.Fatal("unknown key accepted")
	}
}
