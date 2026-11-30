package relay

import (
	"bytes"
	"context"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/noise"
)

func openPair(t *testing.T) (*Channel, *Channel) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	a, b := Pipe()
	static, _ := noise.GenerateKeyPair()
	type res struct {
		ch  *Channel
		err error
	}
	dc := make(chan res, 1)
	go func() { ch, err := AcceptDaemon(ctx, b, static); dc <- res{ch, err} }()
	client, err := OpenClient(ctx, a, static.Public[:])
	if err != nil {
		t.Fatal(err)
	}
	d := <-dc
	if d.err != nil {
		t.Fatal(d.err)
	}
	return client, d.ch
}

func TestSecureChannelRoundTrip(t *testing.T) {
	client, daemon := openPair(t)
	ctx := context.Background()
	if err := client.SendJSON(ctx, map[string]string{"type": "hello"}); err != nil {
		t.Fatal(err)
	}
	m, err := daemon.Recv(ctx)
	if err != nil || m.Binary || string(m.Data) != `{"type":"hello"}` {
		t.Fatalf("got %q %v", m.Data, err)
	}
	big := bytes.Repeat([]byte{7}, 3*noise.MaxChunkDataBytes+11)
	if err := daemon.Send(ctx, Message{Binary: true, Data: big}); err != nil {
		t.Fatal(err)
	}
	m, err = client.Recv(ctx)
	if err != nil || !m.Binary || !bytes.Equal(m.Data, big) {
		t.Fatalf("binary mismatch %v", err)
	}
}

func TestWrongDaemonKeyFails(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	a, b := Pipe()
	real, _ := noise.GenerateKeyPair()
	other, _ := noise.GenerateKeyPair()
	go func() { _, _ = AcceptDaemon(ctx, b, real) }()
	if _, err := OpenClient(ctx, a, other.Public[:]); err == nil {
		t.Fatal("handshake with wrong pinned key succeeded")
	}
}

func TestBuildURL(t *testing.T) {
	u, err := BuildURL(Endpoint{Endpoint: "desk-relay.jagents.workers.dev", UseTLS: true}, "srv_1", "client")
	if err != nil || u != "wss://desk-relay.jagents.workers.dev:443/ws?role=client&serverId=srv_1&v=2" {
		t.Fatalf("%s %v", u, err)
	}
	u, _ = BuildURL(Endpoint{Endpoint: "127.0.0.1:8787"}, "s", "client")
	if u != "ws://127.0.0.1:8787/ws?role=client&serverId=s&v=2" {
		t.Fatal(u)
	}
}
