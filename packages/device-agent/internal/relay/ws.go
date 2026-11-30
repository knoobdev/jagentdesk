package relay

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// MaxFrameBytes is the relay's per-frame limit (packages/relay/src/limits.ts).
const MaxFrameBytes = 32 * 1024 * 1024

// Endpoint is the relay address from a pairing offer: a bare host or host:port.
type Endpoint struct {
	Endpoint string
	UseTLS   bool
}

// BuildURL mirrors buildRelayWebSocketUrl in packages/protocol/src/daemon-endpoints.ts.
func BuildURL(ep Endpoint, serverID, role string) (string, error) {
	return BuildURLWithConnection(ep, serverID, role, "")
}

// BuildURLWithConnection adds the connectionId a device chooses for its socket.
func BuildURLWithConnection(ep Endpoint, serverID, role, connectionID string) (string, error) {
	host, port, err := splitEndpoint(ep.Endpoint)
	if err != nil {
		return "", err
	}
	scheme := "ws"
	if ep.UseTLS {
		scheme = "wss"
	}
	u := url.URL{Scheme: scheme, Host: net.JoinHostPort(host, strconv.Itoa(port)), Path: "/ws"}
	q := url.Values{}
	q.Set("serverId", serverID)
	q.Set("role", role)
	q.Set("v", "2")
	if connectionID != "" {
		q.Set("connectionId", connectionID)
	}
	u.RawQuery = q.Encode()
	return u.String(), nil
}

// HTTPBase is the relay's HTTPS (or HTTP) origin, for /device-pair lookups.
func HTTPBase(ep Endpoint) (string, error) {
	host, port, err := splitEndpoint(ep.Endpoint)
	if err != nil {
		return "", err
	}
	scheme := "http"
	if ep.UseTLS {
		scheme = "https"
	}
	return scheme + "://" + net.JoinHostPort(host, strconv.Itoa(port)), nil
}

func splitEndpoint(raw string) (string, int, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", 0, fmt.Errorf("relay endpoint is required")
	}
	if strings.Contains(s, "://") {
		return "", 0, fmt.Errorf("relay endpoint must be host or host:port, got %q", raw)
	}
	if h, p, err := net.SplitHostPort(s); err == nil {
		port, err := strconv.Atoi(p)
		if err != nil || port <= 0 || port > 65535 {
			return "", 0, fmt.Errorf("invalid relay port in %q", raw)
		}
		return h, port, nil
	}
	return strings.Trim(s, "[]"), 443, nil
}

// wsConn adapts coder/websocket to Conn.
type wsConn struct{ c *websocket.Conn }

// Dial opens the physical relay socket. Credentials never travel in the upgrade.
func Dial(ctx context.Context, rawURL string) (Conn, error) {
	dctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(dctx, rawURL, &websocket.DialOptions{HTTPClient: &http.Client{Timeout: 20 * time.Second}})
	if err != nil {
		if resp != nil {
			return nil, fmt.Errorf("relay dial: HTTP %d: %w", resp.StatusCode, err)
		}
		return nil, fmt.Errorf("relay dial: %w", err)
	}
	c.SetReadLimit(MaxFrameBytes)
	return &wsConn{c: c}, nil
}

// WrapWebSocket adapts an accepted server-side socket (tests, fake relay).
func WrapWebSocket(c *websocket.Conn) Conn {
	c.SetReadLimit(MaxFrameBytes)
	return &wsConn{c: c}
}

func (w *wsConn) Read(ctx context.Context) (Frame, error) {
	typ, data, err := w.c.Read(ctx)
	if err != nil {
		return Frame{}, err
	}
	return Frame{Binary: typ == websocket.MessageBinary, Data: data}, nil
}

func (w *wsConn) Write(ctx context.Context, f Frame) error {
	typ := websocket.MessageText
	if f.Binary {
		typ = websocket.MessageBinary
	}
	return w.c.Write(ctx, typ, f.Data)
}

func (w *wsConn) Close(code int, reason string) error {
	return w.c.Close(websocket.StatusCode(code), reason)
}

// Ping sends a protocol ping (keeps the relay's 10-minute idle timer fresh).
func Ping(ctx context.Context, c Conn) error {
	if w, ok := c.(*wsConn); ok {
		return w.c.Ping(ctx)
	}
	return nil
}

// CloseCode extracts the WebSocket close code from a read error, or -1.
func CloseCode(err error) int {
	if err == nil {
		return -1
	}
	return int(websocket.CloseStatus(err))
}
