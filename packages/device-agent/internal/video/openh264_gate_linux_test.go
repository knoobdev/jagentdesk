//go:build linux

package video

import (
	"errors"
	"testing"
)

// The owner's switch governs every OpenH264 (downloaded or installed by hand): off, the backend
// neither probes nor opens, even with the library already loaded; on again, it works without a
// restart. Runs against a real library when one is installed (the Docker test), else checks the
// off path only.
func TestOpenH264SwitchOffStopsUse(t *testing.T) {
	t.Cleanup(func() { SetOpenH264(true, "") })
	b := openH264Backend{}
	_, loadErr := b.Probe()
	SetOpenH264(false, "")
	if _, err := b.Probe(); !errors.Is(err, errOpenH264Off) {
		t.Fatalf("probe while off: %v", err)
	}
	if _, err := b.Open(Config{Width: 640, Height: 360, FPS: 30, Kbps: 800}); !errors.Is(err, errOpenH264Off) {
		t.Fatalf("open while off: %v", err)
	}
	if OpenH264Library() != "" {
		t.Fatalf("library reported while off: %s", OpenH264Library())
	}
	prev := ReplaceBackends(b)
	t.Cleanup(func() { ReplaceBackends(prev...) })
	if caps := Available(nil); len(caps) != 0 {
		t.Fatalf("offered while off: %+v", caps)
	}
	SetOpenH264(true, "")
	if loadErr != nil {
		t.Skipf("no OpenH264 installed for the on path: %v", loadErr)
	}
	if caps := Available(nil); len(caps) != 1 || caps[0].API != "openh264" {
		t.Fatalf("on again: %+v", caps)
	}
	enc, err := b.Open(Config{Width: 640, Height: 360, FPS: 30, Kbps: 800})
	if err != nil {
		t.Fatal(err)
	}
	_ = enc.Close()
}

// A missing library is not remembered: installing it later works without a restart.
func TestOpenH264LoadIsRetried(t *testing.T) {
	if oh264.create != 0 {
		t.Skip("a library is already loaded in this process")
	}
	t.Setenv("JAGENTDESK_OPENH264_LIB", "/nonexistent/libopenh264.so.7")
	if err := oh264.load(); err == nil {
		t.Fatal("loaded a missing library")
	}
	if c := openH264Candidates("/verified/libopenh264-2.5.1-linux64.7.so"); c[0] != "/verified/libopenh264-2.5.1-linux64.7.so" || c[1] != "/nonexistent/libopenh264.so.7" {
		t.Fatalf("candidates %v", c)
	}
}
