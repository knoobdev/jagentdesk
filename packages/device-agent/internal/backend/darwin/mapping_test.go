package darwin

import (
	"testing"
	"time"

	"jagentdesk/device-agent/internal/platform"
)

func TestRetinaMapping(t *testing.T) {
	ms := []Monitor{
		{ID: 1, PtW: 1440, PtH: 900, PixelW: 2880, PixelH: 1800, Main: true},
		{ID: 2, PtX: 1440, PtW: 1920, PtH: 1080, PixelW: 1920, PixelH: 1080},
	}
	if b := ms[0].PixelBounds(); b.W != 2880 || ms[0].Scale() != 2 {
		t.Fatalf("%+v", b)
	}
	x, y, err := ToPoints(ms, 2880-2, 900)
	if err != nil || x != 1439 || y != 450 {
		t.Fatalf("%v %v %v", x, y, err)
	}
	// Second (1x) display starts at pixel 2880 (origin × the largest scale).
	lay := Layout(ms)
	if lay[1].X != 2880 || lay[1].W != 1920 {
		t.Fatalf("%+v", lay[1])
	}
	x, y, err = ToPoints(ms, 2880+100, 10)
	if err != nil || x != 1540 || y != 10 {
		t.Fatalf("%v %v %v", x, y, err)
	}
	px, py := ToPixels(ms, 720, 450)
	if px != 1440 || py != 900 {
		t.Fatalf("%d %d", px, py)
	}
}

func TestClickCounter(t *testing.T) {
	now := time.Unix(0, 0)
	c := &ClickCounter{Now: func() time.Time { return now }}
	if c.Press(platform.ButtonLeft, 10, 10) != 1 {
		t.Fatal()
	}
	now = now.Add(60 * time.Millisecond)
	if c.Press(platform.ButtonLeft, 11, 10) != 2 {
		t.Fatal("double click not counted")
	}
	now = now.Add(time.Second)
	if c.Press(platform.ButtonLeft, 11, 10) != 1 {
		t.Fatal("slow click counted as triple")
	}
	if c.Press(platform.ButtonRight, 11, 10) != 1 {
		t.Fatal("other button counted")
	}
}

func TestKeyCodes(t *testing.T) {
	for _, c := range []struct {
		combo string
		code  uint16
		shift bool
	}{{"s", 0x01, false}, {"enter", 0x24, false}, {"plus", 0x18, true}, {"f5", 0x60, false}, {"cmd", 0x37, false}} {
		keys, err := platform.ParseCombo(c.combo)
		if err != nil {
			t.Fatal(err)
		}
		code, shift, err := KeyCode(keys[0])
		if err != nil || code != c.code || shift != c.shift {
			t.Fatalf("%s: %#x %v %v", c.combo, code, shift, err)
		}
	}
	if ModifierFlag(platform.Key{Name: platform.KeyMeta}) != FlagCommand {
		t.Fatal()
	}
}
