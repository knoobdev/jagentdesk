package conn

import (
	"context"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/state"
)

// ADR-0074 §5 / A45.14: Disconnect in the app keeps the device offline without redialing; the
// owner's Reconnect and the host's Reconnect both bring it back within 5 s; the pairing stays.

func waitPhase(t *testing.T, c *Client, phase string, within time.Duration) State {
	t.Helper()
	deadline := time.Now().Add(within)
	for {
		s := c.State()
		if s.Phase == phase {
			return s
		}
		if time.Now().After(deadline) {
			t.Fatalf("phase %q not reached in %s (now %q: %s)", phase, within, s.Phase, s.Detail)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func connects(r *rig) int { return r.d.ConnectCount() }

func TestHostDisconnectStaysOfflineUntilReconnect(t *testing.T) {
	r := newRig(t, state.Unattended)
	r.conn(t)
	waitPhase(t, r.client, "online", 5*time.Second)
	ctx := context.Background()

	r.d.Disconnect(ctx)
	s := waitPhase(t, r.client, "host_disconnected", 10*time.Second)
	if s.Detail != "Disconnected by sim-host" {
		t.Fatalf("detail %q", s.Detail)
	}
	// One redial lands on the parked socket; after that nothing redials.
	time.Sleep(3 * time.Second)
	parkedAt := connects(r)
	time.Sleep(5 * time.Second)
	if got := connects(r); got != parkedAt {
		t.Fatalf("the device redialed while disconnected: %d → %d connects", parkedAt, got)
	}
	if r.client.State().Phase != "host_disconnected" {
		t.Fatalf("phase %q", r.client.State().Phase)
	}

	// The owner presses Reconnect on the device.
	started := time.Now()
	r.client.Reconnect()
	r.conn(t)
	waitPhase(t, r.client, "online", 5*time.Second)
	d := time.Since(started)
	if d > 5*time.Second {
		t.Fatalf("owner reconnect took %s", d)
	}
	t.Logf("owner Reconnect → online in %s", d)
	if r.d.OwnerReconnectCount() != 1 {
		t.Fatalf("owner reconnects %d", r.d.OwnerReconnectCount())
	}
	if p, _ := r.client.Store.Pairing(); p == nil {
		t.Fatal("pairing lost")
	}

	// Disconnect again; this time the host reconnects it.
	r.d.Disconnect(ctx)
	waitPhase(t, r.client, "host_disconnected", 10*time.Second)
	time.Sleep(2 * time.Second)
	started = time.Now()
	r.d.Reconnect()
	r.conn(t)
	waitPhase(t, r.client, "online", 5*time.Second)
	d = time.Since(started)
	if d > 5*time.Second {
		t.Fatalf("host reconnect took %s", d)
	}
	t.Logf("host Reconnect → online in %s", d)
}
