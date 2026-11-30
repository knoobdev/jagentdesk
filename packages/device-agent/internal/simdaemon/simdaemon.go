// Package simdaemon is the daemon side of docs/remote-devices-protocol.md in
// Go, for tests of the device agent: it accepts relay-style WebSockets at /ws,
// runs the Noise responder, pairs, admits, opens sessions and drives
// commands. It is a test double, not a product daemon.
package simdaemon

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"jagentdesk/device-agent/internal/noise"
	"jagentdesk/device-agent/internal/relay"
	"jagentdesk/device-agent/internal/wire"
)

type Daemon struct {
	ServerID string
	Static   noise.KeyPair
	HostName string
	// AutoApprove approves pairing in "the app" once the device confirmed.
	AutoApprove bool

	mu        sync.Mutex
	offers    map[string]*offer
	devices   map[string]ed25519.PublicKey // deviceId → key
	conn      *DeviceConn
	connCh    chan *DeviceConn
	srv       *http.Server
	ln        net.Listener
	LastSAS   string
	LastHello *wire.Hello
	Connects  int
	// HostDisconnected mirrors Disconnect in the app (ADR-0074 §5): admission answers
	// device.rejected host_disconnected and holds the socket until the device sends device.reconnect.
	HostDisconnected bool
	parkedCh         *relay.Channel
	OwnerReconnects  int
}

// Disconnect refuses the device until Reconnect: the live socket gets device.rejected
// host_disconnected and closes; the redial is parked.
func (d *Daemon) Disconnect(ctx context.Context) {
	d.mu.Lock()
	d.HostDisconnected = true
	c := d.conn
	d.conn = nil
	d.mu.Unlock()
	if c != nil {
		_ = c.ch.SendJSON(ctx, map[string]any{"type": "device.rejected", "reason": wire.ReasonHostDisconnected, "message": "Disconnected by " + d.HostName})
		_ = c.ch.Close(wire.CloseRejected, wire.ReasonHostDisconnected)
	}
}

// Reconnect lets the device back in. This daemon drops the parked socket and lets the redial in;
// the TypeScript daemon welcomes the parked socket in place.
func (d *Daemon) Reconnect() {
	d.mu.Lock()
	d.HostDisconnected = false
	ch := d.parkedCh
	d.parkedCh = nil
	d.mu.Unlock()
	if ch != nil {
		_ = ch.Close(1000, "reconnect")
	}
}

// ConnectCount is the number of device sockets so far.
func (d *Daemon) ConnectCount() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.Connects
}

// OwnerReconnectCount counts device.reconnect messages on parked sockets.
func (d *Daemon) OwnerReconnectCount() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.OwnerReconnects
}

// park holds an admitted-but-refused socket until the owner's device.reconnect.
func (d *Daemon) park(ctx context.Context, ch *relay.Channel) error {
	if err := ch.SendJSON(ctx, map[string]any{"type": "device.rejected", "reason": wire.ReasonHostDisconnected, "message": "Disconnected by " + d.HostName}); err != nil {
		return err
	}
	d.mu.Lock()
	d.parkedCh = ch
	d.mu.Unlock()
	for {
		typ, _, err := recvJSON(ctx, ch)
		if err != nil {
			return err
		}
		if typ == "device.reconnect" {
			d.mu.Lock()
			d.HostDisconnected = false
			d.OwnerReconnects++
			d.parkedCh = nil
			d.mu.Unlock()
			return nil
		}
	}
}

type offer struct {
	pk     noise.KeyPair
	used   bool
	expiry int64
}

func New() (*Daemon, error) {
	static, err := noise.GenerateKeyPair()
	if err != nil {
		return nil, err
	}
	return &Daemon{ServerID: "srv_sim_" + randHex(4), Static: static, HostName: "sim-host", AutoApprove: true,
		offers: map[string]*offer{}, devices: map[string]ed25519.PublicKey{}, connCh: make(chan *DeviceConn, 8)}, nil
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Listen serves on addr ("127.0.0.1:0" or "0.0.0.0:0").
func (d *Daemon) Listen(addr string) (string, error) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return "", err
	}
	d.ln = ln
	mux := http.NewServeMux()
	mux.HandleFunc("/ws", d.handleWS)
	d.srv = &http.Server{Handler: mux}
	go func() { _ = d.srv.Serve(ln) }()
	return ln.Addr().String(), nil
}

func (d *Daemon) Close() {
	if d.srv != nil {
		_ = d.srv.Close()
	}
}

// Offer makes a pairing link for relay endpoint (the address the device dials).
func (d *Daemon) Offer(endpoint string) string {
	kp, _ := noise.GenerateKeyPair()
	pk := wire.B64URL(kp.Public[:])
	d.mu.Lock()
	d.offers[pk] = &offer{pk: kp, expiry: time.Now().Add(10 * time.Minute).UnixMilli()}
	d.mu.Unlock()
	f := false
	o := &wire.PairingOffer{V: 1, ServerID: d.ServerID, DaemonPublicKeyB64: base64.StdEncoding.EncodeToString(d.Static.Public[:]),
		PK: pk, ExpiresAt: time.Now().Add(10 * time.Minute).UnixMilli(), HostName: d.HostName}
	o.Relay.Endpoint = endpoint
	o.Relay.UseTLS = &f
	return wire.EncodePairingLink(o)
}

func (d *Daemon) handleWS(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("role") != wire.RelayRole || len(q.Get("connectionId")) != 26 || q.Get("connectionId")[:4] != wire.ConnectionIDPrefix || q.Get("serverId") != d.ServerID {
		http.Error(w, "bad device socket params", http.StatusBadRequest)
		return
	}
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	conn := relay.WrapWebSocket(c)
	ctx := context.Background()
	hctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	ch, err := relay.AcceptDaemon(hctx, conn, d.Static)
	cancel()
	if err != nil {
		_ = conn.Close(1008, "handshake failed")
		return
	}
	d.mu.Lock()
	d.Connects++
	d.mu.Unlock()
	if err := d.session(ctx, ch); err != nil {
		_ = ch.Close(wire.CloseRejected, err.Error())
	}
}

func recvJSON(ctx context.Context, ch *relay.Channel) (string, json.RawMessage, error) {
	for {
		m, err := ch.Recv(ctx)
		if err != nil {
			return "", nil, err
		}
		if m.Binary {
			continue
		}
		var e struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(m.Data, &e) != nil {
			return "", nil, errors.New("bad json")
		}
		if e.Type == "device.ping" {
			continue
		}
		return e.Type, m.Data, nil
	}
}

func (d *Daemon) session(ctx context.Context, ch *relay.Channel) error {
	challenge := func() (string, error) {
		nonce := make([]byte, 32)
		_, _ = rand.Read(nonce)
		n := wire.B64URL(nonce)
		return n, ch.SendJSON(ctx, map[string]any{"type": "device.challenge", "protocolVersion": 1, "serverId": d.ServerID, "nonce": n})
	}
	nonce, err := challenge()
	if err != nil {
		return err
	}
	typ, raw, err := recvJSON(ctx, ch)
	if err != nil {
		return err
	}
	if typ == "device.pair.hello" {
		if err := d.pair(ctx, ch, raw); err != nil {
			return err
		}
		if nonce, err = challenge(); err != nil {
			return err
		}
		if typ, raw, err = recvJSON(ctx, ch); err != nil {
			return err
		}
	}
	if typ != "device.hello" {
		return fmt.Errorf("expected hello, got %s", typ)
	}
	var h wire.Hello
	if err := json.Unmarshal(raw, &h); err != nil {
		return err
	}
	d.mu.Lock()
	key := d.devices[h.DeviceID]
	d.mu.Unlock()
	sig, _ := wire.DecodeB64URL(h.Signature)
	if key == nil {
		_ = ch.SendJSON(ctx, map[string]any{"type": "device.rejected", "reason": "not_paired", "message": "unknown device"})
		return errors.New("not paired")
	}
	if !ed25519.Verify(key, []byte(wire.AuthSignedText(d.ServerID, nonce)), sig) {
		_ = ch.SendJSON(ctx, map[string]any{"type": "device.rejected", "reason": "bad_signature", "message": "bad signature"})
		return errors.New("bad signature")
	}
	d.mu.Lock()
	parked := d.HostDisconnected
	d.mu.Unlock()
	if parked {
		if err := d.park(ctx, ch); err != nil {
			return err
		}
	}
	if err := ch.SendJSON(ctx, map[string]any{"type": "device.welcome", "deviceId": h.DeviceID, "serverId": d.ServerID, "hostName": d.HostName,
		"heartbeatIntervalMs": wire.HeartbeatIntervalMs, "limits": map[string]any{"maxMessageBytes": wire.MaxMessageBytes, "fileChunkBytes": wire.FileChunkBytes, "fileWindowBytes": wire.FileWindowBytes}}); err != nil {
		return err
	}
	dc := newDeviceConn(ch, &h)
	d.mu.Lock()
	d.LastHello = &h
	if old := d.conn; old != nil {
		_ = old.ch.Close(wire.CloseReplaced, "replaced")
	}
	d.conn = dc
	d.mu.Unlock()
	select {
	case d.connCh <- dc:
	default:
	}
	dc.loop(ctx)
	return nil
}

func (d *Daemon) pair(ctx context.Context, ch *relay.Channel, raw json.RawMessage) error {
	var h wire.PairHello
	if err := json.Unmarshal(raw, &h); err != nil {
		return err
	}
	d.mu.Lock()
	o := d.offers[h.PK]
	if o != nil && !o.used {
		o.used = true
	}
	d.mu.Unlock()
	if o == nil {
		_ = ch.SendJSON(ctx, map[string]any{"type": "device.pair.result", "ok": false, "reason": "unknown_offer"})
		return errors.New("unknown offer")
	}
	nh := make([]byte, 32)
	_, _ = rand.Read(nh)
	nonceHost := wire.B64URL(nh)
	if err := ch.SendJSON(ctx, map[string]any{"type": "device.pair.challenge", "pk": h.PK, "nonceHost": nonceHost}); err != nil {
		return err
	}
	sas, err := wire.DerivePairingSAS(o.pk.Secret[:], h.PKClient, h.NonceClient, nonceHost, h.PKClient, h.PK)
	if err != nil {
		return err
	}
	d.mu.Lock()
	d.LastSAS = sas
	d.mu.Unlock()
	typ, raw, err := recvJSON(ctx, ch)
	if err != nil {
		return err
	}
	var c wire.PairConfirm
	_ = json.Unmarshal(raw, &c)
	if typ != "device.pair.confirm" || !c.Accepted {
		return errors.New("device cancelled")
	}
	if !d.AutoApprove {
		_ = ch.SendJSON(ctx, map[string]any{"type": "device.pair.result", "ok": false, "reason": "declined"})
		return errors.New("declined")
	}
	pub, err := wire.DecodeB64URL(h.PublicKey)
	if err != nil || len(pub) != 32 {
		_ = ch.SendJSON(ctx, map[string]any{"type": "device.pair.result", "ok": false, "reason": "bad_key"})
		return errors.New("bad key")
	}
	id := "dvc_" + randHex(6)
	d.mu.Lock()
	d.devices[id] = ed25519.PublicKey(pub)
	d.mu.Unlock()
	return ch.SendJSON(ctx, map[string]any{"type": "device.pair.result", "ok": true, "deviceId": id})
}

// WaitConn waits for the next admitted device connection.
func (d *Daemon) WaitConn(ctx context.Context) (*DeviceConn, error) {
	select {
	case c := <-d.connCh:
		return c, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// Current is the live device connection, if any.
func (d *Daemon) Current() *DeviceConn {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.conn
}

// ---------------------------------------------------------------- device conn

// Reply is a response: JSON payload or binary header + bytes.
type Reply struct {
	Type    string
	Payload map[string]any
	Error   *wire.Error
	Binary  []byte
}

type DeviceConn struct {
	ch    *relay.Channel
	Hello *wire.Hello

	mu       sync.Mutex
	waiters  map[string]chan Reply
	sessions map[string]chan wire.SessionResponse
	Events   chan map[string]any // pushes: acks, stopped, audit, exits, pull.done
	chunks   chan chunk
	Frames   chan Reply
	// Video gets every device.live.video and device.live.cursor frame (H.264 must not lose one;
	// a reader that falls 4096 behind loses the rest).
	Video chan Reply
	done  chan struct{}
	seq   int
}

type chunk struct {
	transferID string
	offset     int64
	data       []byte
}

func newDeviceConn(ch *relay.Channel, h *wire.Hello) *DeviceConn {
	return &DeviceConn{ch: ch, Hello: h, waiters: map[string]chan Reply{}, sessions: map[string]chan wire.SessionResponse{},
		Events: make(chan map[string]any, 4096), chunks: make(chan chunk, 64), Frames: make(chan Reply, 16), Video: make(chan Reply, 4096), done: make(chan struct{})}
}

// Done closes when the socket ends.
func (c *DeviceConn) Done() <-chan struct{} { return c.done }

// Kill drops the socket abruptly (a "network cut").
func (c *DeviceConn) Kill() { _ = c.ch.Close(1001, "network cut") }

func (c *DeviceConn) loop(ctx context.Context) {
	defer close(c.done)
	for {
		m, err := c.ch.Recv(ctx)
		if err != nil {
			return
		}
		if m.Binary {
			hraw, payload, ok := wire.DecodeBinary(m.Data)
			if !ok {
				continue
			}
			var h map[string]any
			_ = json.Unmarshal(hraw, &h)
			switch h["type"] {
			case "device.file.chunk":
				off, _ := h["offset"].(float64)
				c.chunks <- chunk{transferID: fmt.Sprint(h["transferId"]), offset: int64(off), data: append([]byte(nil), payload...)}
			case "device.live.frame":
				select {
				case c.Frames <- Reply{Type: "device.live.frame", Payload: h, Binary: append([]byte(nil), payload...)}:
				default:
				}
			case "device.live.video", "device.live.cursor":
				select {
				case c.Video <- Reply{Type: fmt.Sprint(h["type"]), Payload: h, Binary: append([]byte(nil), payload...)}:
				default:
				}
			case "device.shell.output":
				select {
				case c.Events <- map[string]any{"type": "device.shell.output", "shellId": h["shellId"], "data": string(payload)}:
				default:
				}
			default:
				p, _ := h["payload"].(map[string]any)
				rid, _ := p["requestId"].(string)
				c.deliver(rid, Reply{Type: fmt.Sprint(h["type"]), Payload: p, Binary: append([]byte(nil), payload...)})
			}
			continue
		}
		var msg map[string]any
		if json.Unmarshal(m.Data, &msg) != nil {
			continue
		}
		typ, _ := msg["type"].(string)
		switch typ {
		case "device.ping":
			_ = c.ch.SendJSON(ctx, map[string]any{"type": "device.pong", "ts": msg["ts"]})
		case "device.session.response":
			var r wire.SessionResponse
			_ = json.Unmarshal(m.Data, &r)
			c.mu.Lock()
			w := c.sessions[r.SessionID]
			delete(c.sessions, r.SessionID)
			c.mu.Unlock()
			if w != nil {
				w <- r
			}
		default:
			if p, ok := msg["payload"].(map[string]any); ok {
				rid, _ := p["requestId"].(string)
				r := Reply{Type: typ, Payload: p}
				if e, ok := p["error"].(map[string]any); ok {
					r.Error = &wire.Error{Code: fmt.Sprint(e["code"]), Message: fmt.Sprint(e["message"])}
				}
				c.deliver(rid, r)
				continue
			}
			select {
			case c.Events <- msg:
			default:
			}
		}
	}
}

func (c *DeviceConn) deliver(rid string, r Reply) {
	c.mu.Lock()
	w := c.waiters[rid]
	delete(c.waiters, rid)
	c.mu.Unlock()
	if w != nil {
		w <- r
	}
}

// OpenSession asks for consent and waits for the device's answer.
func (c *DeviceConn) OpenSession(ctx context.Context, scopes []string, timeout time.Duration) (string, wire.SessionResponse, error) {
	c.mu.Lock()
	c.seq++
	id := fmt.Sprintf("ses_%d_%s", c.seq, randHex(3))
	w := make(chan wire.SessionResponse, 1)
	c.sessions[id] = w
	c.mu.Unlock()
	req := map[string]any{"type": "device.session.request", "sessionId": id, "requester": map[string]any{"host": "sim-host", "agentId": "agt_1", "agentTitle": "Test agent"},
		"scopes": scopes, "timeoutMs": timeout.Milliseconds()}
	if err := c.ch.SendJSON(ctx, req); err != nil {
		return "", wire.SessionResponse{}, err
	}
	select {
	case r := <-w:
		return id, r, nil
	case <-ctx.Done():
		return id, wire.SessionResponse{}, ctx.Err()
	case <-c.done:
		return id, wire.SessionResponse{}, errors.New("device disconnected")
	}
}

// Ack acknowledges a live frame.
func (c *DeviceConn) Ack(ctx context.Context, streamID string, seq int) error {
	return c.ch.SendJSON(ctx, map[string]any{"type": "device.live.ack", "streamId": streamID, "seq": seq})
}

func (c *DeviceConn) EndSession(ctx context.Context, id, reason string) error {
	return c.ch.SendJSON(ctx, map[string]any{"type": "device.session.end", "sessionId": id, "reason": reason})
}

// Request sends "<op>.request" with params and waits for its response.
func (c *DeviceConn) Request(ctx context.Context, session, typ string, params map[string]any) (Reply, error) {
	c.mu.Lock()
	c.seq++
	rid := fmt.Sprintf("req_%d", c.seq)
	w := make(chan Reply, 1)
	c.waiters[rid] = w
	c.mu.Unlock()
	msg := map[string]any{"type": typ, "requestId": rid, "sessionId": session}
	for k, v := range params {
		msg[k] = v
	}
	if err := c.ch.SendJSON(ctx, msg); err != nil {
		return Reply{}, err
	}
	select {
	case r := <-w:
		return r, nil
	case <-ctx.Done():
		return Reply{}, ctx.Err()
	case <-c.done:
		return Reply{}, errors.New("device disconnected")
	}
}

// Push sends data to path, resuming at the device's offset. It returns the
// number of bytes sent in this call; an error means the socket dropped.
func (c *DeviceConn) Push(ctx context.Context, session, transferID, path string, data []byte, onProgress func(int64)) (int64, error) {
	sum := sha256.Sum256(data)
	r, err := c.Request(ctx, session, "device.file.push.begin.request", map[string]any{"transferId": transferID, "path": path, "size": len(data), "sha256": hex.EncodeToString(sum[:]), "overwrite": true})
	if err != nil {
		return 0, err
	}
	if r.Error != nil {
		return 0, r.Error
	}
	start := int64(r.Payload["offset"].(float64))
	pos, acked := start, start
	rewound := false
	ackCh := make(chan int64, 64)
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		for {
			select {
			case ev := <-c.Events:
				if ev["type"] == "device.file.push.ack" && ev["transferId"] == transferID {
					ackCh <- int64(ev["offset"].(float64))
				}
			case <-stop:
				return
			}
		}
	}()
	for acked < int64(len(data)) {
		for pos < int64(len(data)) && pos-acked < wire.FileWindowBytes {
			end := min(pos+wire.FileChunkBytes, int64(len(data)))
			b, _ := wire.EncodeBinary(map[string]any{"type": "device.file.chunk", "transferId": transferID, "offset": pos}, data[pos:end])
			if err := c.ch.Send(ctx, relay.Message{Binary: true, Data: b}); err != nil {
				return pos - start, err
			}
			pos = end
		}
		select {
		case a := <-ackCh:
			// Acks report the device's end of file. Progress moves the window;
			// a duplicate ack while bytes are in flight means the device dropped
			// a chunk — rewind once, then ignore the duplicates the chunks still
			// in flight produce until progress resumes (no go-back-N storm).
			if a > acked {
				acked = a
				rewound = false
			} else if a == acked && pos > a && !rewound {
				pos = a
				rewound = true
			}
			if onProgress != nil {
				onProgress(acked)
			}
		case <-c.done:
			return acked - start, errors.New("device disconnected")
		case <-ctx.Done():
			return acked - start, ctx.Err()
		}
	}
	r, err = c.Request(ctx, session, "device.file.push.commit.request", map[string]any{"transferId": transferID})
	if err != nil {
		return acked - start, err
	}
	if r.Error != nil {
		return acked - start, r.Error
	}
	return acked - start, nil
}

// Pull fetches path from offset into have (bytes already held).
func (c *DeviceConn) Pull(ctx context.Context, session, transferID, path string, have []byte) ([]byte, string, error) {
	r, err := c.Request(ctx, session, "device.file.pull.begin.request", map[string]any{"transferId": transferID, "path": path, "offset": len(have)})
	if err != nil {
		return have, "", err
	}
	if r.Error != nil {
		return have, "", r.Error
	}
	size := int64(r.Payload["size"].(float64))
	sum := r.Payload["sha256"].(string)
	buf := append([]byte(nil), have...)
	for int64(len(buf)) < size {
		select {
		case ch := <-c.chunks:
			if ch.transferID != transferID || ch.offset != int64(len(buf)) {
				continue
			}
			buf = append(buf, ch.data...)
			_ = c.ch.SendJSON(ctx, map[string]any{"type": "device.file.pull.ack", "transferId": transferID, "offset": len(buf)})
		case <-c.done:
			return buf, sum, errors.New("device disconnected")
		case <-ctx.Done():
			return buf, sum, ctx.Err()
		}
	}
	got := sha256.Sum256(buf)
	if hex.EncodeToString(got[:]) != sum {
		return buf, sum, errors.New("pull checksum mismatch")
	}
	return buf, sum, nil
}
