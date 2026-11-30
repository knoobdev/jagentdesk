package conn

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/noise"
	"jagentdesk/device-agent/internal/relay"
	"jagentdesk/device-agent/internal/wire"
)

// A sink without its writer goroutine, to look at what it would write next.
func idleSink() *sink {
	return &sink{ctx: context.Background(), live: map[string]*outMsg{}, wake: make(chan struct{}, 1), done: make(chan struct{})}
}

func typeOf(t *testing.T, m *outMsg) string {
	t.Helper()
	if m == nil {
		return "<nil>"
	}
	if m.msg.Binary {
		raw, _, ok := wire.DecodeBinary(m.msg.Data)
		if !ok {
			t.Fatal("bad binary")
		}
		var h struct {
			Type string `json:"type"`
			Seq  int    `json:"seq"`
		}
		_ = json.Unmarshal(raw, &h)
		return h.Type
	}
	var h struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(m.msg.Data, &h)
	return h.Type
}

func TestSinkWritesEverythingElseBeforeLiveFrames(t *testing.T) {
	s := idleSink()
	var outcomes []error
	sent := func(_ time.Time, err error) { outcomes = append(outcomes, err) }
	s.SendLiveFrame("lv1", map[string]any{"type": "device.live.frame", "seq": 1}, []byte{1}, nil, sent)
	s.post(map[string]any{"type": "device.pong"})
	s.post(map[string]any{"type": "device.input.response"})
	// A newer frame of the same stream replaces the waiting one.
	s.SendLiveFrame("lv1", map[string]any{"type": "device.live.frame", "seq": 2}, []byte{2}, nil, sent)
	if len(outcomes) != 1 || !errors.Is(outcomes[0], ErrSuperseded) {
		t.Fatalf("outcomes %v", outcomes)
	}
	got := []string{typeOf(t, s.next()), typeOf(t, s.next()), typeOf(t, s.next()), typeOf(t, s.next())}
	want := []string{"device.pong", "device.input.response", "device.live.frame", "<nil>"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order %v, want %v", got, want)
		}
	}
}

func TestSinkRefusedFrameNeverLeaves(t *testing.T) {
	client, daemon := openPair(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := newSink(ctx, client)
	result := make(chan error, 1)
	s.SendLiveFrame("lv1", map[string]any{"type": "device.live.frame"}, []byte{1}, func() bool { return false },
		func(_ time.Time, err error) { result <- err })
	if err := <-result; !errors.Is(err, ErrSuperseded) {
		t.Fatalf("refused frame: %v", err)
	}
	if err := s.SendJSON(map[string]any{"type": "device.pong"}); err != nil {
		t.Fatal(err)
	}
	rctx, rcancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer rcancel()
	m, err := daemon.Recv(rctx)
	if err != nil || m.Binary {
		t.Fatalf("first message after a refused frame: binary=%v err=%v", m.Binary, err)
	}
}

func TestSinkFailsWaitersWhenTheConnectionEnds(t *testing.T) {
	client, _ := openPair(t)
	ctx, cancel := context.WithCancel(context.Background())
	s := newSink(ctx, client)
	cancel()
	<-s.done
	if err := s.SendJSON(map[string]any{"type": "device.ping"}); err == nil {
		t.Fatal("send after the connection ended succeeded")
	}
	frame := make(chan error, 1)
	s.SendLiveFrame("lv1", map[string]any{"type": "device.live.frame"}, []byte{1}, nil, func(_ time.Time, err error) { frame <- err })
	if err := <-frame; err == nil {
		t.Fatal("live frame after the connection ended reported success")
	}
}

func openPair(t *testing.T) (*relay.Channel, *relay.Channel) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	a, b := relay.Pipe()
	static, _ := noise.GenerateKeyPair()
	type res struct {
		ch  *relay.Channel
		err error
	}
	dc := make(chan res, 1)
	go func() { ch, err := relay.AcceptDaemon(ctx, b, static); dc <- res{ch, err} }()
	client, err := relay.OpenClient(ctx, a, static.Public[:])
	if err != nil {
		t.Fatal(err)
	}
	d := <-dc
	if d.err != nil {
		t.Fatal(d.err)
	}
	return client, d.ch
}

// slowConn writes at a fixed byte rate, like a 2 Mbit/s uplink whose buffers are full.
type slowConn struct {
	relay.Conn
	bytesPerSecond int
}

func (c slowConn) Write(ctx context.Context, f relay.Frame) error {
	time.Sleep(time.Duration(len(f.Data)) * time.Second / time.Duration(c.bytesPerSecond))
	return c.Conn.Write(ctx, f)
}

// ADR-0074 §2/§4, A45.15: a live view that saturates the device's uplink never holds a response
// for longer than the one frame already on the wire, and responses keep their order.
func TestSinkResponsesOvertakeSaturatingVideo(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	const rate = 250_000 // bytes/s = 2 Mbit/s
	const frameBytes = 50_000
	frameTime := time.Duration(frameBytes) * time.Second / rate // 200 ms per frame
	a, b := relay.Pipe()
	static, _ := noise.GenerateKeyPair()
	dc := make(chan *relay.Channel, 1)
	go func() {
		ch, err := relay.AcceptDaemon(ctx, b, static)
		if err != nil {
			t.Error(err)
		}
		dc <- ch
	}()
	client, err := relay.OpenClient(ctx, slowConn{Conn: a, bytesPerSecond: rate}, static.Public[:])
	if err != nil {
		t.Fatal(err)
	}
	daemon := <-dc
	s := newSink(ctx, client)

	// The daemon side reads everything and notes when each response arrives.
	type arrival struct {
		seq int
		at  time.Time
	}
	responses := make(chan arrival, 64)
	var frames atomic.Int64
	go func() {
		for {
			m, err := daemon.Recv(ctx)
			if err != nil {
				close(responses)
				return
			}
			if m.Binary {
				frames.Add(1)
				continue
			}
			var r struct {
				Type string `json:"type"`
				Seq  int    `json:"seq"`
			}
			if json.Unmarshal(m.Data, &r) == nil && r.Type == "device.input.response" {
				responses <- arrival{r.Seq, time.Now()}
			}
		}
	}()

	// Video as fast as the encoder can make it: always a frame waiting.
	stop := make(chan struct{})
	payload := make([]byte, frameBytes)
	go func() {
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			case <-time.After(5 * time.Millisecond):
			}
			s.SendLiveFrame("lv1", map[string]any{"type": "device.live.video", "streamId": "lv1", "seq": i}, payload, nil,
				func(time.Time, error) {})
		}
	}()
	time.Sleep(3 * frameTime) // the link is busy with video

	const inputs = 15
	for i := 0; i < inputs; i++ {
		sent := time.Now()
		if err := s.SendJSON(map[string]any{"type": "device.input.response", "seq": i}); err != nil {
			t.Fatal(err)
		}
		got := <-responses
		if got.seq != i {
			t.Fatalf("response %d arrived as %d", i, got.seq)
		}
		// At most the frame being written, plus slack for a loaded machine.
		if waited := got.at.Sub(sent); waited > frameTime+300*time.Millisecond {
			t.Fatalf("response %d waited %v behind video (one frame is %v)", i, waited, frameTime)
		}
		time.Sleep(time.Duration(50+i*20) * time.Millisecond)
	}
	close(stop)
	if n := frames.Load(); n < 5 {
		t.Fatalf("the link was not saturated with video: %d frames", n)
	}
}
