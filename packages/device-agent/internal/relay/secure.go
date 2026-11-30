// Package relay carries the device agent's session over the JAgentDesk relay:
// WebSocket to the Worker, then the "protected" endpoint security of
// packages/relay/src/secure-channel.ts (Noise NK bound to the daemon's static
// key, e2ee_hello / e2ee_ready JSON envelopes, protected records).
//
// The agent never offers legacy mode and refuses a daemon that only offers it.
package relay

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"jagentdesk/device-agent/internal/noise"
)

// Prologue binds the handshake to this protocol (secure-channel.ts NOISE_PROLOGUE).
var Prologue = []byte("jagentdesk-relay-e2ee/1")

const (
	protectedEnvelopeVersion = 1
	handshakeRetry           = time.Second
	// Close codes the TS client uses (browser-safe range).
	CloseHandshakeFailed = 4002
	CloseRecordFailed    = 4003
)

// Frame is one physical WebSocket message.
type Frame struct {
	Binary bool
	Data   []byte
}

// Conn is the physical transport (a WebSocket in production, a pipe in tests).
type Conn interface {
	Read(ctx context.Context) (Frame, error)
	Write(ctx context.Context, f Frame) error
	Close(code int, reason string) error
}

type protectedEnvelope struct {
	V       int    `json:"v"`
	Message string `json:"message"`
}

type capabilities struct {
	BinaryCiphertext *bool `json:"binaryCiphertext,omitempty"`
}

type handshakeEnvelope struct {
	Type         string             `json:"type"`
	Key          string             `json:"key,omitempty"`
	Capabilities *capabilities      `json:"capabilities,omitempty"`
	Protected    *protectedEnvelope `json:"protected,omitempty"`
}

// Channel is an open protected channel. Messages are text (JSON) or binary.
type Channel struct {
	conn    Conn
	params  noise.Params
	sendMu  sync.Mutex
	recvMu  sync.Mutex
	sender  *noise.CipherState
	recv    *noise.CipherState
	closed  bool
	closeMu sync.Mutex
	// helloText is the daemon side's view (tests): answers identical hello retries.
	retryHello, retryReady string
}

// Message is one decrypted application frame.
type Message struct {
	Binary bool
	Data   []byte
}

// OpenClient secures conn as the initiator against the daemon's X25519 static key.
func OpenClient(ctx context.Context, conn Conn, daemonPublicKey []byte) (*Channel, error) {
	if len(daemonPublicKey) != noise.DHBytes {
		return nil, fmt.Errorf("daemon public key must be 32 bytes, got %d", len(daemonPublicKey))
	}
	// The legacy "key" field is required by the hello schema; the agent never
	// uses legacy mode, so a throwaway X25519 public key fills it.
	legacy, err := noise.GenerateKeyPair()
	if err != nil {
		return nil, err
	}
	hs, err := noise.NewInitiator(daemonPublicKey, Prologue, nil)
	if err != nil {
		return nil, err
	}
	offered := noise.Params{BinaryCiphertext: true}
	msg1, err := hs.WriteMessage(noise.EncodeParams(offered))
	if err != nil {
		return nil, err
	}
	yes := true
	helloBytes, _ := json.Marshal(handshakeEnvelope{
		Type:         "e2ee_hello",
		Key:          base64.StdEncoding.EncodeToString(legacy.Public[:]),
		Capabilities: &capabilities{BinaryCiphertext: &yes},
		Protected:    &protectedEnvelope{V: protectedEnvelopeVersion, Message: base64.StdEncoding.EncodeToString(msg1)},
	})

	hctx, cancel := context.WithCancel(ctx)
	defer cancel()
	sendErr := make(chan error, 1)
	go func() {
		t := time.NewTicker(handshakeRetry)
		defer t.Stop()
		for {
			// Never hand hctx to the write: cancelling a context mid-write
			// closes a coder/websocket connection.
			wctx, wcancel := context.WithTimeout(ctx, 10*time.Second)
			err := conn.Write(wctx, Frame{Data: helloBytes})
			wcancel()
			if err != nil {
				if hctx.Err() == nil {
					sendErr <- err
				}
				return
			}
			select {
			case <-hctx.Done():
				return
			case <-t.C:
			}
		}
	}()

	type readResult struct {
		f   Frame
		err error
	}
	for {
		rc := make(chan readResult, 1)
		go func() {
			f, err := conn.Read(hctx)
			rc <- readResult{f, err}
		}()
		var r readResult
		select {
		case err := <-sendErr:
			return nil, err
		case r = <-rc:
		}
		if r.err != nil {
			return nil, r.err
		}
		if r.f.Binary {
			_ = conn.Close(CloseHandshakeFailed, "binary frame before e2ee_ready")
			return nil, fmt.Errorf("received a binary frame (%d bytes) before e2ee_ready", len(r.f.Data))
		}
		var env map[string]json.RawMessage
		if err := json.Unmarshal(r.f.Data, &env); err != nil {
			_ = conn.Close(CloseHandshakeFailed, "non-JSON before e2ee_ready")
			return nil, fmt.Errorf("received %d bytes of non-JSON data before e2ee_ready", len(r.f.Data))
		}
		var typ string
		_ = json.Unmarshal(env["type"], &typ)
		if typ != "e2ee_ready" {
			continue // unrelated JSON; a ready can still follow
		}
		var ready handshakeEnvelope
		if err := json.Unmarshal(r.f.Data, &ready); err != nil {
			return nil, failHandshake(conn, "malformed ready envelope")
		}
		if ready.Protected == nil {
			return nil, failHandshake(conn, "daemon offered only legacy endpoint security")
		}
		if ready.Protected.V != protectedEnvelopeVersion {
			return nil, failHandshake(conn, "unsupported protected envelope version")
		}
		msg2, err := decodeB64(ready.Protected.Message)
		if err != nil {
			return nil, failHandshake(conn, "malformed ready envelope")
		}
		payload, err := hs.ReadMessage(msg2)
		if err != nil {
			return nil, failHandshake(conn, err.Error())
		}
		selected, err := noise.DecodeParams(payload)
		if err != nil {
			return nil, failHandshake(conn, err.Error())
		}
		if selected.BinaryCiphertext && !offered.BinaryCiphertext {
			return nil, failHandshake(conn, "daemon selected an unoffered parameter")
		}
		send, recv, err := hs.Split()
		if err != nil {
			return nil, failHandshake(conn, err.Error())
		}
		cancel() // stop hello retries before any record is written
		return &Channel{conn: conn, params: selected, sender: send, recv: recv}, nil
	}
}

func failHandshake(conn Conn, reason string) error {
	_ = conn.Close(CloseHandshakeFailed, reason)
	return errors.New(reason)
}

func decodeB64(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	s = strings.NewReplacer("-", "+", "_", "/").Replace(s)
	if pad := len(s) % 4; pad != 0 {
		s += strings.Repeat("=", 4-pad)
	}
	return base64.StdEncoding.DecodeString(s)
}

// AcceptDaemon is the responder side. Only the in-process test daemon uses it.
func AcceptDaemon(ctx context.Context, conn Conn, static noise.KeyPair) (*Channel, error) {
	for {
		f, err := conn.Read(ctx)
		if err != nil {
			return nil, err
		}
		var hello handshakeEnvelope
		if f.Binary || json.Unmarshal(f.Data, &hello) != nil || hello.Type != "e2ee_hello" || hello.Protected == nil {
			return nil, errors.New("invalid hello")
		}
		msg1, err := decodeB64(hello.Protected.Message)
		if err != nil {
			return nil, err
		}
		hs := noise.NewResponder(static, Prologue, nil)
		p, err := hs.ReadMessage(msg1)
		if err != nil {
			return nil, err
		}
		offered, err := noise.DecodeParams(p)
		if err != nil {
			return nil, err
		}
		msg2, err := hs.WriteMessage(noise.EncodeParams(offered))
		if err != nil {
			return nil, err
		}
		ready, _ := json.Marshal(handshakeEnvelope{Type: "e2ee_ready", Capabilities: &capabilities{BinaryCiphertext: &offered.BinaryCiphertext}, Protected: &protectedEnvelope{V: 1, Message: base64.StdEncoding.EncodeToString(msg2)}})
		send, recv, err := hs.Split()
		if err != nil {
			return nil, err
		}
		if err := conn.Write(ctx, Frame{Data: ready}); err != nil {
			return nil, err
		}
		return &Channel{conn: conn, params: offered, sender: send, recv: recv, retryHello: string(f.Data), retryReady: string(ready)}, nil
	}
}

// Send writes one application frame.
func (c *Channel) Send(ctx context.Context, m Message) error {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	if c.isClosed() {
		return noise.ErrClosed
	}
	kind := noise.KindText
	if m.Binary {
		kind = noise.KindBinary
	}
	wire, err := noise.EncodeRecord(kind, m.Data, c.sender)
	if err != nil {
		c.fail(err.Error())
		return err
	}
	if c.params.BinaryCiphertext && m.Binary {
		return c.conn.Write(ctx, Frame{Binary: true, Data: wire})
	}
	return c.conn.Write(ctx, Frame{Data: []byte(base64.StdEncoding.EncodeToString(wire))})
}

// SendJSON marshals v and sends it as a text frame.
func (c *Channel) SendJSON(ctx context.Context, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return c.Send(ctx, Message{Data: b})
}

// Recv returns the next application frame. Plaintext handshake retries are
// absorbed; anything else that fails authentication closes the channel.
func (c *Channel) Recv(ctx context.Context) (Message, error) {
	c.recvMu.Lock()
	defer c.recvMu.Unlock()
	for {
		f, err := c.conn.Read(ctx)
		if err != nil {
			c.markClosed()
			return Message{}, err
		}
		if !f.Binary {
			trimmed := strings.TrimSpace(string(f.Data))
			if strings.HasPrefix(trimmed, "{") {
				var env handshakeEnvelope
				if json.Unmarshal(f.Data, &env) != nil {
					return Message{}, c.fail("Received plaintext frame on encrypted channel")
				}
				switch env.Type {
				case "e2ee_ready":
					continue // duplicate ready after a hello retry
				case "e2ee_hello":
					if c.retryHello == "" {
						continue
					}
					if string(f.Data) == c.retryHello {
						_ = c.conn.Write(ctx, Frame{Data: []byte(c.retryReady)})
						continue
					}
					return Message{}, c.fail("E2EE re-handshake transcript mismatch")
				default:
					return Message{}, c.fail("Received plaintext frame on encrypted channel")
				}
			}
		}
		var record []byte
		if f.Binary {
			record = f.Data
		} else {
			record, err = decodeB64(string(f.Data))
			if err != nil {
				return Message{}, c.fail("invalid base64 record")
			}
		}
		kind, data, err := noise.DecodeRecord(record, c.recv)
		if err != nil {
			return Message{}, c.fail(err.Error())
		}
		if kind == noise.KindText && !utf8.Valid(data) {
			return Message{}, c.fail("invalid UTF-8 in text frame")
		}
		return Message{Binary: kind == noise.KindBinary, Data: data}, nil
	}
}

func (c *Channel) isClosed() bool {
	c.closeMu.Lock()
	defer c.closeMu.Unlock()
	return c.closed
}

func (c *Channel) markClosed() bool {
	c.closeMu.Lock()
	defer c.closeMu.Unlock()
	if c.closed {
		return false
	}
	c.closed = true
	return true
}

func (c *Channel) fail(reason string) error {
	if c.markClosed() {
		_ = c.conn.Close(CloseRecordFailed, reason)
	}
	return errors.New(reason)
}

// Close closes the channel and its transport.
func (c *Channel) Close(code int, reason string) error {
	if c.markClosed() {
		return c.conn.Close(code, reason)
	}
	return nil
}

// RecordOverhead is the wire size of a frame of n bytes, for chunk sizing.
func RecordOverhead(n int) int { return noise.RecordByteLength(n) - n }
