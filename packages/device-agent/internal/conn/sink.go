package conn

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"jagentdesk/device-agent/internal/relay"
	"jagentdesk/device-agent/internal/wire"
)

// ErrSuperseded is reported for a live frame a newer frame of the same stream replaced before it
// left the device.
var ErrSuperseded = errors.New("live frame superseded by a newer one")

var errSinkClosed = errors.New("connection closed")

// sink is the only writer of an admitted connection (ADR-0074 §2/§4). Everything except live
// frames goes out in the order it was sent: responses, acks, pongs, shell output, file chunks.
// Live frames wait in one slot per stream and leave only when nothing else is queued, and a newer
// frame replaces one that has not left yet. A busy live view therefore never delays a response, a
// pong or the agent's heartbeat by more than the frame already on the wire, and frames never pile
// up behind a slow link.
//
// Writes carry no deadline of their own: cancelling a context in the middle of a coder/websocket
// write closes the socket, and before this a 60 s budget that also counted the wait for the
// channel lock could close a healthy but congested connection. A link that is really dead is
// caught by the heartbeat on either side (45 s without a message), which closes the channel and
// fails the stuck write.
type sink struct {
	ch       *relay.Channel
	ctx      context.Context
	lastSent atomic.Int64

	mu     sync.Mutex
	queue  []*outMsg
	live   map[string]*outMsg
	order  []string // streams with a waiting frame, oldest first
	wake   chan struct{}
	closed error
	done   chan struct{}
}

type outMsg struct {
	msg relay.Message
	// done receives the write result for SendJSON/SendBinary; nil when nobody waits.
	done chan error
	// begin runs before a live frame is written and may refuse it; sent runs once it left (or
	// failed, or was refused or superseded).
	begin func() bool
	sent  func(at time.Time, err error)
}

func newSink(ctx context.Context, ch *relay.Channel) *sink {
	s := &sink{ch: ch, ctx: ctx, live: map[string]*outMsg{}, wake: make(chan struct{}, 1), done: make(chan struct{})}
	s.lastSent.Store(time.Now().UnixMilli())
	go s.run()
	return s
}

func (s *sink) signal() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *sink) enqueue(m *outMsg) error {
	s.mu.Lock()
	if s.closed != nil {
		err := s.closed
		s.mu.Unlock()
		return err
	}
	s.queue = append(s.queue, m)
	s.mu.Unlock()
	s.signal()
	return nil
}

func (s *sink) send(m relay.Message) error {
	out := &outMsg{msg: m, done: make(chan error, 1)}
	if err := s.enqueue(out); err != nil {
		return err
	}
	select {
	case err := <-out.done:
		return err
	case <-s.done:
		// The writer stopped; a result may still have been delivered.
		select {
		case err := <-out.done:
			return err
		default:
			return errSinkClosed
		}
	}
}

func (s *sink) SendJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.send(relay.Message{Data: b})
}

// post queues a JSON message without waiting for it (pongs and pings from the read loop and the
// heartbeat: they must never block reading).
func (s *sink) post(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	_ = s.enqueue(&outMsg{msg: relay.Message{Data: b}})
}

func (s *sink) SendBinary(header any, payload []byte) error {
	b, err := wire.EncodeBinary(header, payload)
	if err != nil {
		return err
	}
	return s.send(relay.Message{Binary: true, Data: b})
}

// SendLiveFrame queues the newest frame of a stream; it replaces a frame of the same stream that
// is still waiting. begin runs right before the write and may refuse it; sent runs once with the
// time the frame was handed to the socket, or an error.
func (s *sink) SendLiveFrame(streamID string, header any, payload []byte, begin func() bool, sent func(at time.Time, err error)) {
	b, err := wire.EncodeBinary(header, payload)
	if err != nil {
		sent(time.Time{}, err)
		return
	}
	out := &outMsg{msg: relay.Message{Binary: true, Data: b}, begin: begin, sent: sent}
	s.mu.Lock()
	if s.closed != nil {
		err := s.closed
		s.mu.Unlock()
		sent(time.Time{}, err)
		return
	}
	old := s.live[streamID]
	s.live[streamID] = out
	if old == nil {
		s.order = append(s.order, streamID)
	}
	s.mu.Unlock()
	if old != nil {
		old.sent(time.Time{}, ErrSuperseded)
	}
	s.signal()
}

// DropLive forgets a waiting frame of a stream (the stream stopped).
func (s *sink) DropLive(streamID string) {
	s.mu.Lock()
	old := s.live[streamID]
	delete(s.live, streamID)
	s.mu.Unlock()
	if old != nil {
		old.sent(time.Time{}, ErrSuperseded)
	}
}

func (s *sink) next() *outMsg {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.queue) > 0 {
		m := s.queue[0]
		s.queue[0] = nil
		s.queue = s.queue[1:]
		return m
	}
	for len(s.order) > 0 {
		id := s.order[0]
		s.order = s.order[1:]
		if m := s.live[id]; m != nil {
			delete(s.live, id)
			return m
		}
	}
	return nil
}

func (s *sink) run() {
	defer close(s.done)
	for {
		m := s.next()
		if m == nil {
			select {
			case <-s.ctx.Done():
				s.close(errSinkClosed)
				return
			case <-s.wake:
				continue
			}
		}
		if m.begin != nil && !m.begin() {
			m.sent(time.Time{}, ErrSuperseded)
			continue
		}
		at := time.Now()
		s.lastSent.Store(at.UnixMilli())
		err := s.ch.Send(s.ctx, m.msg)
		if took := time.Since(at); took > 500*time.Millisecond {
			slog.Debug("slow relay write", "ms", took.Milliseconds(), "bytes", len(m.msg.Data), "binary", m.msg.Binary, "live", m.sent != nil)
		}
		if m.done != nil {
			m.done <- err
		}
		if m.sent != nil {
			m.sent(at, err)
		}
		if err != nil {
			s.close(err)
			return
		}
	}
}

// close fails everything still waiting; later sends fail at once.
func (s *sink) close(err error) {
	s.mu.Lock()
	if s.closed == nil {
		s.closed = err
	}
	queue, live := s.queue, s.live
	s.queue, s.live, s.order = nil, map[string]*outMsg{}, nil
	s.mu.Unlock()
	for _, m := range queue {
		if m.done != nil {
			m.done <- err
		}
	}
	for _, m := range live {
		m.sent(time.Time{}, err)
	}
}
