// Package conn keeps the device connected to its daemon through the relay:
// pairing, signed admission, the message loop, heartbeats and reconnects
// (docs/remote-devices-protocol.md § Transport, § Pairing, § Admission).
package conn

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/noise"
	"jagentdesk/device-agent/internal/relay"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/wire"
)

// HelloSource fills the device.hello fields that describe this device now.
type HelloSource interface {
	Info() wire.Info
	Screen(ctx context.Context) *wire.Screen
	Capabilities() []string
	FileRoots() []wire.FileRoot
	Children() []wire.Child
	Status() *wire.Status
}

// FeatureSource is implemented by hello sources that announce ADR-0076 abilities (video
// encoders, cursor, clipboard, displays).
type FeatureSource interface {
	Features(ctx context.Context) *wire.Features
	Displays(ctx context.Context) []wire.Display
}

func (c *Client) features(ctx context.Context) (*wire.Features, []wire.Display) {
	if fs, ok := c.Source.(FeatureSource); ok {
		return fs.Features(ctx), fs.Displays(ctx)
	}
	return nil, nil
}

type Client struct {
	Store  *state.Store
	Agent  *agent.Agent
	Source HelloSource
	Log    *slog.Logger
	// Dial opens the physical socket; tests swap it.
	Dial func(ctx context.Context, url string) (relay.Conn, error)
	// OnState reports connection state for the tray and status API.
	OnState func(s State)

	mu      sync.Mutex
	state   State
	sinkCur *sink
	wake    chan struct{}
}

// State is what the owner sees in the tray.
type State struct {
	Phase    string `json:"phase"` // unpaired | connecting | online | offline | removed | rejected | disabled | host_disconnected
	HostName string `json:"hostName,omitempty"`
	Detail   string `json:"detail,omitempty"`
	SinceMs  int64  `json:"sinceMs"`
}

func (c *Client) setState(phase, host, detail string) {
	c.mu.Lock()
	c.state = State{Phase: phase, HostName: host, Detail: detail, SinceMs: time.Now().UnixMilli()}
	s := c.state
	c.mu.Unlock()
	if c.OnState != nil {
		c.OnState(s)
	}
}

func (c *Client) State() State {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.state
}

func (c *Client) logger() *slog.Logger {
	if c.Log != nil {
		return c.Log
	}
	return slog.Default()
}

func (c *Client) dial(ctx context.Context, url string) (relay.Conn, error) {
	if c.Dial != nil {
		return c.Dial(ctx, url)
	}
	return relay.Dial(ctx, url)
}

// NewConnectionID is "dev_" + 22 base64url chars (16 random bytes).
func NewConnectionID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return wire.ConnectionIDPrefix + base64.RawURLEncoding.EncodeToString(b)
}

// Reconnect asks a sleeping Run loop to try now (owner pressed "Reconnect"). While the host
// disconnected this device it asks the host to let it back in (`device.reconnect`).
func (c *Client) Reconnect() {
	c.mu.Lock()
	w := c.wake
	c.mu.Unlock()
	if w != nil {
		select {
		case w <- struct{}{}:
		default:
		}
	}
}

// ErrRemoved means the daemon forgot this device; the pairing was deleted.
var ErrRemoved = errors.New("this device was removed in the app; pair it again")

// Run connects with the stored pairing and stays connected until ctx ends or the device is removed.
func (c *Client) Run(ctx context.Context) error {
	c.mu.Lock()
	c.wake = make(chan struct{}, 1)
	c.mu.Unlock()
	backoff := 1500 * time.Millisecond
	for {
		p, err := c.Store.Pairing()
		if err != nil {
			return err
		}
		if p == nil {
			c.setState("unpaired", "", "")
			return nil
		}
		c.setState("connecting", p.HostName, "")
		ch, err := c.open(ctx, p)
		var welcomed bool
		if err == nil {
			welcomed, err = c.admitAndServe(ctx, ch, p)
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		code := relay.CloseCode(err)
		var rej *rejectedError
		switch {
		case code == wire.CloseRemoved || (errors.As(err, &rej) && (rej.reason == "removed" || rej.reason == "not_paired")):
			_ = c.Store.SavePairing(nil)
			c.setState("removed", p.HostName, "Removed in the app. Pair this device again.")
			return ErrRemoved
		case errors.As(err, &rej) && rej.reason == wire.ReasonHostDisconnected:
			// The host closed a live session; the redial is parked until Reconnect (ADR-0074 §5).
			c.setState("host_disconnected", p.HostName, rej.message)
			backoff = 1500 * time.Millisecond
		case code == wire.CloseDisabled || (errors.As(err, &rej) && rej.reason == "disabled"):
			c.setState("disabled", p.HostName, "Remote devices is turned off on the host")
			backoff = 5 * time.Minute
		case errors.As(err, &rej) && rej.reason == "protocol_version":
			c.setState("rejected", p.HostName, "Update the device agent: "+rej.message)
			backoff = 30 * time.Minute
		case errors.As(err, &rej):
			c.setState("rejected", p.HostName, rej.message)
			backoff = max(backoff, 30*time.Second)
		default:
			detail := ""
			if err != nil {
				detail = err.Error()
			}
			c.setState("offline", p.HostName, detail)
			if welcomed {
				backoff = 1500 * time.Millisecond
			}
		}
		c.logger().Info("relay connection ended", "err", err, "retryIn", backoff)
		if err := c.sleep(ctx, jitter(backoff)); err != nil {
			return err
		}
		if backoff < 30*time.Second {
			backoff = min(30*time.Second, backoff*2)
		}
	}
}

func (c *Client) sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
	case <-c.wake:
	}
	return nil
}

func jitter(d time.Duration) time.Duration {
	n, _ := rand.Int(rand.Reader, big.NewInt(400))
	return d * time.Duration(800+n.Int64()) / 1000
}

func (c *Client) open(ctx context.Context, p *state.Pairing) (*relay.Channel, error) {
	key, err := base64.StdEncoding.DecodeString(p.DaemonPublicKeyB64)
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("stored daemon key is invalid")
	}
	url, err := relay.BuildURLWithConnection(relay.Endpoint{Endpoint: p.RelayEndpoint, UseTLS: p.RelayUseTLS}, p.ServerID, wire.RelayRole, NewConnectionID())
	if err != nil {
		return nil, err
	}
	rc, err := c.dial(ctx, url)
	if err != nil {
		return nil, err
	}
	hctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	ch, err := relay.OpenClient(hctx, rc, key)
	if err != nil {
		_ = rc.Close(relay.CloseHandshakeFailed, "handshake failed")
		return nil, err
	}
	return ch, nil
}

type rejectedError struct{ reason, message string }

func (e *rejectedError) Error() string { return "rejected: " + e.reason + ": " + e.message }

type inbound struct {
	Type string `json:"type"`
}

// readJSON waits for the next text message of one of the given types.
func readJSON(ctx context.Context, ch *relay.Channel, types ...string) (string, json.RawMessage, error) {
	for {
		m, err := ch.Recv(ctx)
		if err != nil {
			return "", nil, err
		}
		if m.Binary {
			continue
		}
		var in inbound
		if json.Unmarshal(m.Data, &in) != nil {
			return "", nil, errors.New("invalid JSON from daemon")
		}
		if in.Type == "device.rejected" {
			var r wire.Rejected
			_ = json.Unmarshal(m.Data, &r)
			return "", nil, &rejectedError{r.Reason, r.Message}
		}
		if in.Type == "device.ping" {
			var p struct {
				Ts float64 `json:"ts"`
			}
			_ = json.Unmarshal(m.Data, &p)
			_ = ch.SendJSON(ctx, map[string]any{"type": "device.pong", "ts": p.Ts})
			continue
		}
		for _, t := range types {
			if in.Type == t {
				return in.Type, json.RawMessage(m.Data), nil
			}
		}
	}
}

func (c *Client) hello(ctx context.Context, p *state.Pairing, nonce string) (*wire.Hello, error) {
	key, err := c.Store.Identity()
	if err != nil {
		return nil, err
	}
	sig := ed25519.Sign(key, []byte(wire.AuthSignedText(p.ServerID, nonce)))
	roots := c.Source.FileRoots()
	if roots == nil {
		roots = []wire.FileRoot{}
	}
	features, displays := c.features(ctx)
	return &wire.Hello{
		Type: "device.hello", ProtocolVersion: wire.ProtocolVersion, DeviceID: p.DeviceID,
		PublicKey: wire.B64URL(key.Public().(ed25519.PublicKey)), Signature: wire.B64URL(sig),
		Info: c.Source.Info(), Screen: c.Source.Screen(ctx), Capabilities: c.Source.Capabilities(),
		Policy: c.Agent.Policy(), FileRoots: roots, Children: c.Source.Children(), Status: c.Source.Status(),
		Features: features, Displays: displays,
	}, nil
}

// admitAndServe answers the challenge and runs the session until the socket ends.
func (c *Client) admitAndServe(ctx context.Context, ch *relay.Channel, p *state.Pairing) (bool, error) {
	defer ch.Close(1000, "bye")
	actx, cancel := context.WithTimeout(ctx, 30*time.Second)
	_, raw, err := readJSON(actx, ch, "device.challenge")
	cancel()
	if err != nil {
		return false, err
	}
	var chal wire.Challenge
	if err := json.Unmarshal(raw, &chal); err != nil || chal.Nonce == "" {
		return false, errors.New("invalid device.challenge")
	}
	if chal.ServerID != "" && chal.ServerID != p.ServerID {
		return false, fmt.Errorf("challenge for server %q, paired with %q", chal.ServerID, p.ServerID)
	}
	h, err := c.hello(ctx, p, chal.Nonce)
	if err != nil {
		return false, err
	}
	if err := ch.SendJSON(ctx, h); err != nil {
		return false, err
	}
	actx, cancel = context.WithTimeout(ctx, 30*time.Second)
	_, raw, err = readJSON(actx, ch, "device.welcome")
	cancel()
	var rej *rejectedError
	if errors.As(err, &rej) && rej.reason == wire.ReasonHostDisconnected {
		raw, err = c.waitParked(ctx, ch, p, rej.message)
	}
	if err != nil {
		return false, err
	}
	var w wire.Welcome
	_ = json.Unmarshal(raw, &w)
	if w.HostName != "" && w.HostName != p.HostName {
		p.HostName = w.HostName
		_ = c.Store.SavePairing(p)
	}
	c.setState("online", p.HostName, "")
	return true, c.serve(ctx, ch, w)
}

// waitParked runs while the host refuses this device after Disconnect (ADR-0074 §5): the socket
// stays open without service, nothing redials, and the owner sees "Disconnected by {{host}}". It
// returns the welcome once the host lets the device back in; the owner's Reconnect asks for that
// with `device.reconnect`. A dead socket returns the host_disconnected rejection so Run keeps the
// state and redials into the same wait.
func (c *Client) waitParked(ctx context.Context, ch *relay.Channel, p *state.Pairing, message string) (json.RawMessage, error) {
	c.setState("host_disconnected", p.HostName, message)
	c.logger().Info("the host disconnected this device; waiting for Reconnect", "host", p.HostName)
	c.mu.Lock()
	wake := c.wake
	c.mu.Unlock()
	wctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		for {
			select {
			case <-wctx.Done():
				return
			case <-wake:
				c.logger().Info("owner pressed Reconnect; asking the host")
				_ = ch.SendJSON(wctx, map[string]any{"type": "device.reconnect"})
			}
		}
	}()
	gone := &rejectedError{wire.ReasonHostDisconnected, message}
	for {
		// The daemon pings every 15 s; 45 s without a frame means the socket is gone.
		rctx, rcancel := context.WithTimeout(wctx, time.Duration(wire.HeartbeatTimeoutMs)*time.Millisecond)
		m, err := ch.Recv(rctx)
		rcancel()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err != nil {
			return nil, gone
		}
		if m.Binary {
			continue
		}
		var in inbound
		if json.Unmarshal(m.Data, &in) != nil {
			continue
		}
		switch in.Type {
		case "device.welcome":
			return json.RawMessage(m.Data), nil
		case "device.ping":
			var ping struct {
				Ts float64 `json:"ts"`
			}
			_ = json.Unmarshal(m.Data, &ping)
			_ = ch.SendJSON(wctx, map[string]any{"type": "device.pong", "ts": ping.Ts})
		case "device.rejected":
			var r wire.Rejected
			_ = json.Unmarshal(m.Data, &r)
			if r.Reason != wire.ReasonHostDisconnected {
				return nil, &rejectedError{r.Reason, r.Message}
			}
		}
	}
}

// SendUpdate sends device.update with the current policy and hello fields.
func (c *Client) SendUpdate() {
	c.mu.Lock()
	s := c.sinkCur
	c.mu.Unlock()
	if s == nil {
		return
	}
	pol := c.Agent.Policy()
	features, displays := c.features(s.ctx)
	_ = s.SendJSON(wire.Update{Type: "device.update", Policy: &pol, Screen: c.Source.Screen(s.ctx),
		Capabilities: c.Source.Capabilities(), FileRoots: c.Source.FileRoots(), Children: c.Source.Children(), Status: c.Source.Status(),
		Features: features, Displays: displays})
}

func (c *Client) serve(ctx context.Context, ch *relay.Channel, w wire.Welcome) error {
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	s := newSink(sctx, ch)
	c.mu.Lock()
	c.sinkCur = s
	c.mu.Unlock()
	c.Agent.Attach(s)
	defer func() {
		c.mu.Lock()
		c.sinkCur = nil
		c.mu.Unlock()
		c.Agent.Attach(nil)
	}()

	var lastRecv atomic.Int64
	lastRecv.Store(time.Now().UnixMilli())
	interval := time.Duration(w.HeartbeatIntervalMs) * time.Millisecond
	if interval <= 0 || interval > wire.HeartbeatIntervalMs*time.Millisecond {
		interval = wire.HeartbeatIntervalMs * time.Millisecond
	}
	dead := make(chan struct{})
	go func() {
		t := time.NewTicker(time.Second)
		defer t.Stop()
		var lastScreen *wire.Screen
		screenCheck := time.Now()
		dumped := false
		for {
			select {
			case <-sctx.Done():
				return
			case <-t.C:
			}
			now := time.Now().UnixMilli()
			// Debug: the daemon pings every 15 s, so 20 s of silence is a stall; the stacks show
			// whether the reader waits on the network or on a lock.
			if silent := now - lastRecv.Load(); silent >= 20_000 && !dumped && c.logger().Enabled(sctx, slog.LevelDebug) {
				dumped = true
				buf := make([]byte, 1<<20)
				buf = buf[:runtime.Stack(buf, true)]
				c.logger().Debug("nothing received from the host for 20 s", "goroutines", string(buf))
			} else if silent < 20_000 {
				dumped = false
			}
			if now-lastRecv.Load() >= wire.HeartbeatTimeoutMs {
				close(dead)
				_ = ch.Close(wire.CloseHeartbeatTimeout, "heartbeat timeout")
				return
			}
			if now-s.lastSent.Load() >= interval.Milliseconds() {
				s.post(map[string]any{"type": "device.ping", "ts": now})
			}
			if time.Since(screenCheck) > 10*time.Second {
				screenCheck = time.Now()
				scr := c.Source.Screen(sctx)
				if lastScreen != nil && scr != nil && *scr != *lastScreen {
					_ = s.SendJSON(wire.Update{Type: "device.update", Screen: scr})
				}
				lastScreen = scr
			}
		}
	}()

	for {
		m, err := ch.Recv(sctx)
		if err != nil {
			select {
			case <-dead:
				return fmt.Errorf("heartbeat timeout: %w", err)
			default:
			}
			return err
		}
		lastRecv.Store(time.Now().UnixMilli())
		if m.Binary {
			c.handleBinary(m.Data, s)
			continue
		}
		if err := c.handleText(m.Data, s); err != nil {
			return err
		}
	}
}

func (c *Client) handleBinary(b []byte, s *sink) {
	raw, payload, ok := wire.DecodeBinary(b)
	if !ok {
		return
	}
	var h wire.BinaryHeader
	if json.Unmarshal(raw, &h) != nil {
		return
	}
	if h.Type == "device.file.chunk" && c.Agent.Local != nil {
		c.Agent.Local.HandleFileChunk(h.TransferID, h.Offset, payload, s)
	}
}

func (c *Client) handleText(b []byte, s *sink) error {
	var env wire.Envelope
	if json.Unmarshal(b, &env) != nil {
		return nil
	}
	switch env.Type {
	case "device.ping":
		var p struct {
			Ts float64 `json:"ts"`
		}
		_ = json.Unmarshal(b, &p)
		s.post(map[string]any{"type": "device.pong", "ts": p.Ts})
		return nil
	case "device.pong":
		return nil
	case "device.rejected":
		var r wire.Rejected
		_ = json.Unmarshal(b, &r)
		return &rejectedError{r.Reason, r.Message}
	case "device.session.request":
		var r wire.SessionRequest
		if json.Unmarshal(b, &r) == nil && r.SessionID != "" {
			c.Agent.HandleSessionRequest(r)
		}
	case "device.session.end":
		var e wire.SessionEnd
		if json.Unmarshal(b, &e) == nil {
			c.Agent.HandleSessionEnd(e)
		}
	case "device.file.pull.ack":
		var a struct {
			TransferID string `json:"transferId"`
			Offset     int64  `json:"offset"`
		}
		if json.Unmarshal(b, &a) == nil && c.Agent.Files != nil {
			c.Agent.Files.PullAck(a.TransferID, a.Offset)
		}
	case "device.live.ack":
		var a struct {
			StreamID string `json:"streamId"`
			Seq      int64  `json:"seq"`
		}
		if json.Unmarshal(b, &a) == nil && c.Agent.Local != nil {
			c.Agent.Local.LiveAck(a.StreamID, a.Seq)
		}
	case "device.live.keyframe":
		var k struct {
			StreamID string `json:"streamId"`
		}
		if json.Unmarshal(b, &k) == nil && c.Agent.Local != nil {
			c.Agent.Local.LiveKeyframe(k.StreamID)
		}
	case "device.live.feedback":
		var f struct {
			StreamID string `json:"streamId"`
		}
		if json.Unmarshal(b, &f) == nil && c.Agent.Local != nil {
			c.Agent.Local.LiveFeedback(f.StreamID, b)
		}
	default:
		if agent.IsRequest(env.Type) {
			if env.RequestID == "" {
				return nil
			}
			c.logger().Debug("device request received", "type", env.Type, "requestId", env.RequestID)
			c.Agent.HandleRequest(env, json.RawMessage(b))
		} else if len(env.Type) > 8 && env.Type[len(env.Type)-8:] == ".request" && env.RequestID != "" {
			// A newer daemon's request this agent does not know.
			s.post(wire.Response(env.Type, env.RequestID, nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported by this agent version", env.Type)))
		}
	}
	return nil
}

// ---------------------------------------------------------------- pairing

// PairUI shows the 6-digit code; the owner confirms it matches the app.
type PairUI interface {
	Compare(ctx context.Context, code, hostName string) (bool, error)
}

// ResolveSetupCode turns an 8-character setup code into a pairing link via the relay.
func ResolveSetupCode(ctx context.Context, ep relay.Endpoint, code string) (string, error) {
	norm, err := wire.NormalizeSetupCode(code)
	if err != nil {
		return "", err
	}
	base, err := relay.HTTPBase(ep)
	if err != nil {
		return "", err
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/device-pair/"+norm, nil)
	resp, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
	if err != nil {
		return "", fmt.Errorf("could not reach the relay: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return "", errors.New("that setup code is unknown or expired; make a new one in the app")
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("relay answered HTTP %d", resp.StatusCode)
	}
	var body struct {
		Link string `json:"link"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&body); err != nil || body.Link == "" {
		return "", errors.New("relay answered without a pairing link")
	}
	return body.Link, nil
}

// Pair runs the pairing exchange and saves the pairing. Call Run afterwards.
func (c *Client) Pair(ctx context.Context, offer *wire.PairingOffer, ui PairUI) (*state.Pairing, error) {
	if offer.ExpiresAt > 0 && time.Now().UnixMilli() > offer.ExpiresAt {
		return nil, errors.New("this pairing link has expired; make a new one in the app")
	}
	key, err := base64.StdEncoding.DecodeString(offer.DaemonPublicKeyB64)
	if err != nil || len(key) != 32 {
		return nil, errors.New("the pairing link has an invalid host key")
	}
	useTLS := offer.Relay.UseTLS == nil || *offer.Relay.UseTLS
	p := &state.Pairing{ServerID: offer.ServerID, DaemonPublicKeyB64: offer.DaemonPublicKeyB64, RelayEndpoint: offer.Relay.Endpoint, RelayUseTLS: useTLS, HostName: offer.HostName}
	c.setState("connecting", p.HostName, "pairing")
	ch, err := c.open(ctx, p)
	if err != nil {
		return nil, err
	}
	defer ch.Close(1000, "pairing ended")
	ident, err := c.Store.Identity()
	if err != nil {
		return nil, err
	}
	eph, err := noise.GenerateKeyPair()
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, 32)
	_, _ = rand.Read(nonce)
	pkClient := wire.B64URL(eph.Public[:])
	nonceClient := wire.B64URL(nonce)
	if err := ch.SendJSON(ctx, wire.PairHello{Type: "device.pair.hello", ProtocolVersion: wire.ProtocolVersion, PK: offer.PK,
		PKClient: pkClient, NonceClient: nonceClient, PublicKey: wire.B64URL(ident.Public().(ed25519.PublicKey)),
		Info: c.Source.Info(), Policy: c.Agent.Policy()}); err != nil {
		return nil, err
	}
	pctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	typ, raw, err := readJSON(pctx, ch, "device.pair.challenge", "device.pair.result")
	cancel()
	if err != nil {
		return nil, err
	}
	if typ == "device.pair.result" {
		var r wire.PairResult
		_ = json.Unmarshal(raw, &r)
		return nil, pairFailure(r.Reason)
	}
	var chal wire.PairChallenge
	if err := json.Unmarshal(raw, &chal); err != nil || chal.PK != offer.PK {
		return nil, errors.New("the host answered for a different pairing offer")
	}
	code, err := wire.DerivePairingSAS(eph.Secret[:], offer.PK, nonceClient, chal.NonceHost, pkClient, offer.PK)
	if err != nil {
		return nil, err
	}
	accepted, err := ui.Compare(ctx, code, offer.HostName)
	if err != nil {
		return nil, err
	}
	if err := ch.SendJSON(ctx, wire.PairConfirm{Type: "device.pair.confirm", PK: offer.PK, Accepted: accepted}); err != nil {
		return nil, err
	}
	if !accepted {
		return nil, errors.New("pairing cancelled on this device")
	}
	// The app's Approve can take a while; the offer TTL bounds it.
	rctx, cancel := context.WithTimeout(ctx, wire.PairingOfferTTLMs*time.Millisecond)
	_, raw, err = readJSON(rctx, ch, "device.pair.result")
	cancel()
	if err != nil {
		return nil, err
	}
	var r wire.PairResult
	_ = json.Unmarshal(raw, &r)
	if !r.OK || r.DeviceID == "" {
		return nil, pairFailure(r.Reason)
	}
	p.DeviceID = r.DeviceID
	p.PairedAtMs = time.Now().UnixMilli()
	if err := c.Store.SavePairing(p); err != nil {
		return nil, err
	}
	// The daemon continues this socket with device.challenge; the agent
	// closes it instead and lets Run admit on a fresh socket, so exactly one
	// code path owns admission and sessions.
	return p, nil
}

func pairFailure(reason string) error {
	switch reason {
	case "expired":
		return errors.New("the pairing offer expired; make a new one in the app")
	case "declined":
		return errors.New("pairing was declined in the app")
	case "in_use":
		return errors.New("another device is pairing with this offer; make a new one in the app")
	case "unknown_offer":
		return errors.New("the host does not know this pairing offer; make a new one in the app")
	case "bad_key":
		return errors.New("the host rejected this device's key")
	case "":
		return errors.New("pairing failed")
	}
	return fmt.Errorf("pairing failed: %s", reason)
}
