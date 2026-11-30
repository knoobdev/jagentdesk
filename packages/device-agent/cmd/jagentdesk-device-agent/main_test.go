package main

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"jagentdesk/device-agent/internal/openh264"
)

func TestParseRelay(t *testing.T) {
	for in, want := range map[string]struct {
		ep  string
		tls bool
	}{"": {DefaultRelay, true}, "relay.example": {"relay.example", true}, "http://host.docker.internal:8981": {"host.docker.internal:8981", false}, "https://r.example:8443/": {"r.example:8443", true}} {
		got := ParseRelay(in)
		if got.Endpoint != want.ep || got.UseTLS != want.tls {
			t.Fatalf("%q: %+v", in, got)
		}
	}
}

type fakeCodec struct {
	need     bool
	enabled  []bool
	on       bool
	disabled int
}

func (f *fakeCodec) status() (openh264.Status, error) {
	return openh264.Status{Supported: true, Enabled: f.on, Attribution: openh264.Attribution}, nil
}
func (f *fakeCodec) needsDownload() (bool, error) { return f.need, nil }
func (f *fakeCodec) enable(consent bool) error {
	f.enabled = append(f.enabled, consent)
	f.on = true
	return nil
}
func (f *fakeCodec) disable() error { f.disabled++; f.on = false; return nil }
func (f *fakeCodec) remove() error  { return f.disable() }

func TestOpenH264EnableWithoutATerminalNeedsYes(t *testing.T) {
	f := &fakeCodec{need: true}
	var out bytes.Buffer
	err := runOpenH264(f, "enable", false, strings.NewReader(""), &out, false)
	var usage errUsage
	if !errors.As(err, &usage) || !strings.Contains(err.Error(), "--yes") || len(f.enabled) != 0 {
		t.Fatalf("err %v, enable calls %v", err, f.enabled)
	}
	if !strings.Contains(out.String(), openh264.ConsentQuestion) || !strings.Contains(out.String(), openh264.Attribution) {
		t.Fatalf("notice not printed: %q", out.String())
	}
	if err := runOpenH264(f, "enable", true, strings.NewReader(""), &out, false); err != nil || len(f.enabled) != 1 || !f.enabled[0] {
		t.Fatalf("--yes: %v %v", err, f.enabled)
	}
}

func TestOpenH264EnableAsksOnATerminal(t *testing.T) {
	f := &fakeCodec{need: true}
	var out bytes.Buffer
	if err := runOpenH264(f, "enable", false, strings.NewReader("n\n"), &out, true); err != nil || len(f.enabled) != 0 {
		t.Fatalf("declined: %v %v", err, f.enabled)
	}
	if err := runOpenH264(f, "enable", false, strings.NewReader("y\n"), &out, true); err != nil || len(f.enabled) != 1 || !f.enabled[0] {
		t.Fatalf("accepted: %v %v", err, f.enabled)
	}
	// Turning on again with the file on disk downloads nothing, so it needs no answer.
	f.need = false
	if err := runOpenH264(f, "enable", false, strings.NewReader(""), &out, false); err != nil || len(f.enabled) != 2 || f.enabled[1] {
		t.Fatalf("re-enable: %v %v", err, f.enabled)
	}
	if err := runOpenH264(f, "disable", false, nil, &out, false); err != nil || f.disabled != 1 {
		t.Fatalf("disable: %v", err)
	}
	if err := runOpenH264(f, "bogus", false, nil, &out, false); !errors.As(err, new(errUsage)) {
		t.Fatalf("bogus: %v", err)
	}
}
