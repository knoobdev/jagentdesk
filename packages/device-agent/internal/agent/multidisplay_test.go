package agent

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
)

type shotSink struct {
	mu      sync.Mutex
	headers []map[string]any
}

func (s *shotSink) SendJSON(any) error { return nil }
func (s *shotSink) SendBinary(header any, _ []byte) error {
	b, _ := json.Marshal(header)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	s.mu.Lock()
	s.headers = append(s.headers, m)
	s.mu.Unlock()
	return nil
}

// Primary 1920×1080 at 0,0 and a 1280×1024 monitor on its left (A45.18 mirrored to negative x).
func twoMonitorLocal(t *testing.T) (*Local, *platform.Fake) {
	t.Helper()
	fake := platform.NewFake(1920, 1080)
	fake.Monitors = []platform.Display{
		{ID: "0", Name: "DP-1", Bounds: platform.Rect{X: 0, Y: 0, W: 1920, H: 1080}, Scale: 1, Primary: true},
		{ID: "1", Name: "HDMI-1", Bounds: platform.Rect{X: -1280, Y: 0, W: 1280, H: 1024}, Scale: 1},
	}
	ctl := control.New(fake.Backend())
	ctl.Sleep = func(context.Context, time.Duration) error { return nil }
	return NewLocal(ctl, nil, nil), fake
}

func handle(t *testing.T, l *Local, typ string, body map[string]any, sink Sink) error {
	t.Helper()
	body["type"] = typ
	raw, _ := json.Marshal(body)
	_, werr := l.Handle(context.Background(), typ, raw, sink)
	if werr != nil {
		return werr
	}
	return nil
}

func TestHelloAnnouncesDisplaysAndAllDisplays(t *testing.T) {
	l, _ := twoMonitorLocal(t)
	ds := l.Displays(context.Background())
	if len(ds) != 2 || ds[1].X != -1280 || ds[1].Name != "HDMI-1" || !ds[0].Primary {
		t.Fatalf("%+v", ds)
	}
	f := l.Features(context.Background())
	if !f.Displays || !f.AllDisplays {
		t.Fatalf("%+v", f)
	}
}

func TestInputGoesToTheChosenDisplay(t *testing.T) {
	l, fake := twoMonitorLocal(t)
	click := func(display string, x, y float64) error {
		body := map[string]any{"action": map[string]any{"kind": "click", "x": x, "y": y, "button": "left", "count": 1}}
		if display != "" {
			body["display"] = display
		}
		fake.Reset()
		return handle(t, l, "device.input.request", body, &shotSink{})
	}
	cases := []struct {
		display string
		x, y    float64
		move    string
	}{
		{"", 100, 100, "move 100,100"},        // primary by default
		{"0", 100, 100, "move 100,100"},       // primary by id
		{"1", 100, 100, "move -1180,100"},     // left monitor: its own pixels
		{"all", 100, 100, "move -1180,100"},   // stitched picture: left monitor first
		{"all", 1380, 100, "move 100,100"},    // stitched picture: primary after 1280 px
		{"all", 3199, 1079, "move 1919,1079"}, // bottom-right corner of the primary
	}
	for _, tc := range cases {
		if err := click(tc.display, tc.x, tc.y); err != nil {
			t.Fatalf("%s %v,%v: %v", tc.display, tc.x, tc.y, err)
		}
		if log := fake.Log(); len(log) == 0 || log[0] != tc.move {
			t.Errorf("display %q click %v,%v: %v, want %s", tc.display, tc.x, tc.y, log, tc.move)
		}
	}
	// Under the shorter left monitor: no screen there.
	if err := click("all", 100, 1050); err == nil {
		t.Fatal("a click between displays was accepted")
	}
	// Outside the chosen monitor.
	if err := click("1", 1500, 10); err == nil {
		t.Fatal("a click outside display 1 was accepted")
	}
	if err := click("7", 10, 10); err == nil {
		t.Fatal("an unknown display was accepted")
	}
}

func TestTypingIsNotTiedToADisplay(t *testing.T) {
	l, fake := twoMonitorLocal(t)
	if err := handle(t, l, "device.input.request", map[string]any{"display": "all", "action": map[string]any{"kind": "type", "text": "xin chào"}}, &shotSink{}); err != nil {
		t.Fatal(err)
	}
	if log := fake.Log(); len(log) != 1 || log[0] != "type xin chào" {
		t.Fatalf("%v", log)
	}
}

func TestScreenshotReportsTheStitchedArea(t *testing.T) {
	l, _ := twoMonitorLocal(t)
	for _, tc := range []struct {
		display      string
		w, h, sx, sy int
	}{
		{"all", 3200, 1080, 0, 0},
		{"1", 1280, 1024, 0, 0},
		{"", 1920, 1080, 0, 0},
	} {
		sink := &shotSink{}
		body := map[string]any{"requestId": "r", "maxEdge": 1280, "quality": 70}
		if tc.display != "" {
			body["display"] = tc.display
		}
		if err := handle(t, l, "device.screenshot.request", body, sink); err != nil {
			t.Fatal(err)
		}
		p := sink.headers[0]["payload"].(map[string]any)
		if int(p["sourceWidth"].(float64)) != tc.w || int(p["sourceHeight"].(float64)) != tc.h ||
			int(p["sourceX"].(float64)) != tc.sx || int(p["sourceY"].(float64)) != tc.sy {
			t.Errorf("display %q: %v", tc.display, p)
		}
	}
}
