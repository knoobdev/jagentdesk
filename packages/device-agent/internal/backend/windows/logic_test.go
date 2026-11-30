package windows

import (
	"testing"

	"jagentdesk/device-agent/internal/platform"
)

func TestNormalize(t *testing.T) {
	x, y := Normalize(0, 0, 0, 0, 1920, 1080)
	if x != 0 || y != 0 {
		t.Fatal(x, y)
	}
	x, y = Normalize(1919, 1079, 0, 0, 1920, 1080)
	if x != 65535 || y != 65535 {
		t.Fatal(x, y)
	}
	// Second monitor left of the primary: virtual screen starts at -1280.
	x, _ = Normalize(-1280, 0, -1280, 0, 3200, 1080)
	if x != 0 {
		t.Fatal(x)
	}
}

func TestVKAndUnicode(t *testing.T) {
	for combo, want := range map[string]uint16{"ctrl": 0x11, "s": 'S', "f12": 0x7B, "left": 0x25, "cmd": 0x5B} {
		k, _ := platform.ParseKey(combo)
		vk, ok, err := VK(k)
		if err != nil || !ok || vk != want {
			t.Fatalf("%s: %#x %v %v", combo, vk, ok, err)
		}
	}
	if !IsExtended(0x25) || IsExtended(0x41) {
		t.Fatal("extended")
	}
	u := UTF16Units("ữ🙂\n")
	if len(u) != 4 || u[0] != 0x1EEF || u[1] != 0xD83D || u[3] != 0 {
		t.Fatalf("%x", u)
	}
}

func TestBGRAToRGBA(t *testing.T) {
	src := []byte{10, 20, 30, 0, 1, 2, 3, 99}
	dst := make([]byte, 8)
	BGRAToRGBA(dst, src)
	want := []byte{30, 20, 10, 0xff, 3, 2, 1, 0xff}
	for i := range want {
		if dst[i] != want[i] {
			t.Fatalf("got %v, want %v", dst, want)
		}
	}
}
