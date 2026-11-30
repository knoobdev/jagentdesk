package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/wire"
)

type recSink struct {
	mu   sync.Mutex
	msgs []string
}

func (r *recSink) SendJSON(v any) error {
	b, _ := json.Marshal(v)
	r.mu.Lock()
	r.msgs = append(r.msgs, string(b))
	r.mu.Unlock()
	return nil
}
func (r *recSink) SendBinary(any, []byte) error { return nil }

type yes struct{}

func (yes) Ask(_ context.Context, req ConsentRequest) (bool, []string, error) {
	return true, req.Scopes, nil
}

func TestInputActionsKeepArrivalOrder(t *testing.T) {
	dir := t.TempDir()
	store, _ := state.Open(dir)
	st := state.DefaultSettings()
	st.AccessMode = state.Unattended
	_ = store.SaveSettings(st)
	fake := platform.NewFake(800, 600)
	ctl := control.New(fake.Backend())
	ctl.Sleep = func(context.Context, time.Duration) error { return nil }
	a, _ := New(store, audit.Open(dir), yes{}, nil, NewLocal(ctl, nil, nil), nil, nil)
	sink := &recSink{}
	a.Attach(sink)
	a.HandleSessionRequest(wire.SessionRequest{SessionID: "s", Requester: wire.Requester{Host: "h"}, Scopes: []string{"input"}, TimeoutMs: 1000})
	for i := 0; i < 50; i++ {
		raw, _ := json.Marshal(map[string]any{"type": "device.input.request", "requestId": fmt.Sprint(i), "sessionId": "s",
			"action": map[string]any{"kind": "type", "text": fmt.Sprintf("<%d>", i)}})
		a.HandleRequest(wire.Envelope{Type: "device.input.request", RequestID: fmt.Sprint(i), SessionID: "s"}, raw)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		sink.mu.Lock()
		n := len(sink.msgs)
		sink.mu.Unlock()
		if n >= 51 || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	var typed strings.Builder
	for _, e := range fake.Log() {
		typed.WriteString(strings.TrimPrefix(e, "type "))
	}
	var want strings.Builder
	for i := 0; i < 50; i++ {
		fmt.Fprintf(&want, "<%d>", i)
	}
	if typed.String() != want.String() {
		t.Fatalf("order broken: %s", typed.String())
	}
}

func TestStopIsAnnouncedBeforeInFlightCommandsFail(t *testing.T) {
	dir := t.TempDir()
	store, _ := state.Open(dir)
	st := state.DefaultSettings()
	st.AccessMode = state.Unattended
	_ = store.SaveSettings(st)
	fake := platform.NewFake(800, 600)
	fake.Root = &platform.Node{Role: "desktop"}
	ctl := control.New(fake.Backend())
	a, _ := New(store, audit.Open(dir), yes{}, nil, NewLocal(ctl, nil, nil), nil, nil)
	sink := &recSink{}
	a.Attach(sink)
	a.HandleSessionRequest(wire.SessionRequest{SessionID: "s", Requester: wire.Requester{Host: "h"}, Scopes: []string{"screen"}, TimeoutMs: 1000})
	raw, _ := json.Marshal(map[string]any{"type": "device.wait_for.request", "requestId": "w", "sessionId": "s", "text": "never", "timeoutMs": 60000})
	a.HandleRequest(wire.Envelope{Type: "device.wait_for.request", RequestID: "w", SessionID: "s"}, raw)
	time.Sleep(200 * time.Millisecond)
	a.Stop("owner_stop")
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		sink.mu.Lock()
		joined := strings.Join(sink.msgs, "\n")
		sink.mu.Unlock()
		stopped := strings.Index(joined, `"device.session.stopped"`)
		failed := strings.Index(joined, `"device.wait_for.response"`)
		if failed >= 0 {
			if stopped < 0 || stopped > failed {
				t.Fatalf("wait_for failed before the stop was announced:\n%s", joined)
			}
			line := joined[strings.LastIndex(joined[:failed], "\n")+1:]
			if i := strings.Index(line, "\n"); i >= 0 {
				line = line[:i]
			}
			if !strings.Contains(line, wire.ErrNoSession) {
				t.Fatalf("in-flight command not refused with no_session:\n%s", joined)
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("in-flight wait_for never answered")
}
