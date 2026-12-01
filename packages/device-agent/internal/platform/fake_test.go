package platform

import "testing"

func TestParseFakeMonitors(t *testing.T) {
	ms, err := ParseFakeMonitors("1920x1080+0+0, 1280x1024-1280+56")
	if err != nil {
		t.Fatal(err)
	}
	if len(ms) != 2 || ms[0].ID != "0" || !ms[0].Primary || ms[1].Primary ||
		ms[1].Bounds != (Rect{X: -1280, Y: 56, W: 1280, H: 1024}) {
		t.Fatalf("%+v", ms)
	}
	for _, bad := range []string{"", "1920x1080", "0x10+0+0", "axb+0+0"} {
		if _, err := ParseFakeMonitors(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}
