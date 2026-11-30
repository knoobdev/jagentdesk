package main

import "testing"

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
