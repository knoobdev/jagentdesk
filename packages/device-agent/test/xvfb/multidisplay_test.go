//go:build xvfb

// ADR-0082 on a real X server: Xvfb with a 3200×1080 root split into two RandR monitors
// (1920×1080 at 0,0 and 1280×1024 at 1920,0, A45.18), the Linux agent running in that session.
// The agent announces both displays and allDisplays; screenshots of display "1" and "all" cover
// the right pixels; clicks on display "1" and on the stitched picture move the real X pointer to
// the right desktop pixel.
//
//	docker build -t jagentdesk-devdesktop-xvfb:test test/xvfb
//	go test -tags xvfb -run XvfbMultiDisplay -v -timeout 10m ./test/xvfb/
package xvfb

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"strings"
	"testing"
	"time"
)

func TestXvfbMultiDisplay(t *testing.T) {
	b, d, endpoint := startWith(t, "XVFB_SCREEN=3200x1080x24", "XVFB_MONITORS=1920x1080+0+0,1280x1024+1920+0")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	t.Logf("monitors in the session:\n%s", b.must("xrandr", "--display", ":99", "--listmonitors"))

	if out, err := b.agent("pair", "--link", d.Offer(endpoint), "--yes"); err != nil {
		t.Fatalf("pair: %v\n%s", err, out)
	}
	dc, err := d.WaitConn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	h := dc.Hello
	if len(h.Displays) != 2 || h.Features == nil || !h.Features.Displays || !h.Features.AllDisplays {
		t.Fatalf("hello displays %+v features %+v", h.Displays, h.Features)
	}
	got := fmt.Sprintf("%dx%d+%d+%d %dx%d+%d+%d", h.Displays[0].Width, h.Displays[0].Height, h.Displays[0].X, h.Displays[0].Y,
		h.Displays[1].Width, h.Displays[1].Height, h.Displays[1].X, h.Displays[1].Y)
	if got != "1920x1080+0+0 1280x1024+1920+0" || !h.Displays[0].Primary {
		t.Fatalf("displays %s (primary %v)", got, h.Displays[0].Primary)
	}
	if h.Screen == nil || h.Screen.Width != 1920 || h.Screen.Height != 1080 {
		t.Fatalf("hello screen %+v, want the primary 1920×1080", h.Screen)
	}
	second := h.Displays[1].ID
	t.Logf("hello: %d displays (%s), ids %q/%q, allDisplays", len(h.Displays), got, h.Displays[0].ID, second)

	// Settings say "ask"; allow from the device's CLI as the owner would.
	ch := make(chan string, 1)
	go func() {
		id, r, err := dc.OpenSession(ctx, []string{"screen", "input"}, time.Minute)
		if err != nil || !r.Granted {
			ch <- ""
			return
		}
		ch <- id
	}()
	for i := 0; i < 100; i++ {
		raw, _ := b.agent("consent", "list")
		var list []struct{ SessionID string }
		_ = json.Unmarshal([]byte(raw), &list)
		if len(list) > 0 {
			b.must(agent, "--home", home, "consent", "allow", list[0].SessionID)
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	sid := <-ch
	if sid == "" {
		t.Fatal("session not granted")
	}

	shot := func(name string, params map[string]any) map[string]any {
		t.Helper()
		params["maxEdge"], params["quality"] = 1280, 80
		r, err := dc.Request(ctx, sid, "device.screenshot.request", params)
		if err != nil || r.Error != nil {
			t.Fatalf("screenshot %v: %v %+v", params, err, r.Error)
		}
		img, err := jpeg.Decode(bytes.NewReader(r.Binary))
		if err != nil {
			t.Fatal(err)
		}
		save(name, r.Binary)
		t.Logf("screenshot %v → %v image, covers %v×%v", params["display"], img.Bounds().Size(), r.Payload["sourceWidth"], r.Payload["sourceHeight"])
		return r.Payload
	}
	if p := shot("md-display2.jpg", map[string]any{"display": second}); p["sourceWidth"] != 1280.0 || p["sourceHeight"] != 1024.0 {
		t.Fatalf("display 2 covers %v×%v", p["sourceWidth"], p["sourceHeight"])
	}
	if p := shot("md-all.jpg", map[string]any{"display": "all"}); p["sourceWidth"] != 3200.0 || p["sourceHeight"] != 1080.0 || p["width"] != 1280.0 {
		t.Fatalf("all displays %v", p)
	}

	pointer := func() string {
		out := b.must("sh", "-c", "DISPLAY=:99 xdotool getmouselocation")
		f := strings.Fields(out) // x:2020 y:100 screen:0 window:…
		return f[0] + " " + f[1]
	}
	click := func(display string, x, y int) {
		t.Helper()
		params := map[string]any{"action": map[string]any{"kind": "click", "x": x, "y": y, "button": "left", "count": 1}}
		if display != "" {
			params["display"] = display
		}
		if r, err := dc.Request(ctx, sid, "device.input.request", params); err != nil || r.Error != nil {
			t.Fatalf("click %s %d,%d: %v %+v", display, x, y, err, r.Error)
		}
	}
	cases := []struct {
		display string
		x, y    int
		want    string
	}{
		{second, 100, 100, "x:2020 y:100"}, // display 2's own pixels
		{"", 100, 100, "x:100 y:100"},      // the primary by default
		{"all", 2100, 50, "x:2100 y:50"},   // the stitched picture: display 2
		{"all", 300, 900, "x:300 y:900"},   // the stitched picture: display 1
	}
	for _, tc := range cases {
		click(tc.display, tc.x, tc.y)
		if got := pointer(); got != tc.want {
			t.Fatalf("click %q at %d,%d: X pointer %s, want %s", tc.display, tc.x, tc.y, got, tc.want)
		}
		t.Logf("click display %q at %d,%d → X pointer %s", tc.display, tc.x, tc.y, tc.want)
	}
	// Below the 1024-px-high display 2: no screen there.
	r, err := dc.Request(ctx, sid, "device.input.request", map[string]any{"display": "all",
		"action": map[string]any{"kind": "click", "x": 2100, "y": 1050, "button": "left", "count": 1}})
	if err != nil || r.Error == nil {
		t.Fatalf("a click between displays was accepted: %v %+v", err, r)
	}
	t.Logf("click in the gap → %s: %s", r.Error.Code, r.Error.Message)
}
