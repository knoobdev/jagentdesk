// Package wire is the Go side of the device ↔ daemon contract owned by
// packages/protocol/src/remote-devices/wire.ts (docs/remote-devices-protocol.md).
// Field names and constants must match that schema; when they disagree, the
// TypeScript schema wins and this file is fixed.
package wire

import (
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	ProtocolVersion     = 1
	ConnectionIDPrefix  = "dev_"
	MaxMessageBytes     = 8 * 1024 * 1024
	FileChunkBytes      = 1024 * 1024
	FileWindowBytes     = 8 * 1024 * 1024
	HeartbeatIntervalMs = 15_000
	HeartbeatTimeoutMs  = 45_000
	ScreenshotMaxEdge   = 1280
	// LiveMaxFPS is the highest maxFps a live.start may ask for (ADR-0074 §2); daemons up to
	// v0.12.6 ask for ≤ 4. LiveTargetFPS is what the device page asks for.
	LiveMaxFPS    = 20
	LiveTargetFPS = 15
	// LiveMaxUnackedFrames is the protocol v1 window; the adaptive window starts here and grows
	// with the measured round trip up to LiveMaxInFlightFrames.
	LiveMaxUnackedFrames     = 2
	LiveMaxInFlightFrames    = 8
	ConsentTimeoutMs         = 120_000
	PairingOfferTTLMs        = 10 * 60_000
	ShellOutputRetainedBytes = 4 * 1024 * 1024
	AuthSignatureContext     = "jagentdesk-device-auth-v1"
	PairingLinkPrefix        = "jagentdesk://device-pair#"
	RelayRole                = "device"

	CloseRejected         = 4001
	CloseReplaced         = 4002
	CloseRemoved          = 4003
	CloseHeartbeatTimeout = 4004
	CloseProtocolError    = 4005
	CloseDisabled         = 4006

	// ReasonHostDisconnected is the device.rejected reason after Disconnect in the app (ADR-0074 §5):
	// the socket stays open without service until device.welcome.
	ReasonHostDisconnected = "host_disconnected"
)

// Error codes (DeviceErrorCodeSchema).
const (
	ErrBadRequest        = "bad_request"
	ErrNotSupported      = "not_supported"
	ErrNotPermitted      = "not_permitted"
	ErrNoSession         = "no_session"
	ErrNotFound          = "not_found"
	ErrExists            = "exists"
	ErrIO                = "io_error"
	ErrNoSpace           = "no_space"
	ErrChecksumMismatch  = "checksum_mismatch"
	ErrBusy              = "busy"
	ErrScreenUnavailable = "screen_unavailable"
	ErrTimeout           = "timeout"
	ErrCancelled         = "cancelled"
	ErrInternal          = "internal"
)

type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

func Errorf(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

type Info struct {
	Name         string `json:"name"`
	Platform     string `json:"platform"` // windows | macos | linux | android | ios
	FormFactor   string `json:"formFactor"`
	OSVersion    string `json:"osVersion"`
	Arch         string `json:"arch,omitempty"`
	Model        string `json:"model,omitempty"`
	AgentVersion string `json:"agentVersion"`
}

type Screen struct {
	Width  int     `json:"width"`
	Height int     `json:"height"`
	Scale  float64 `json:"scale,omitempty"`
}

type Policy struct {
	Mode       string `json:"mode"` // ask | unattended
	AllowShell bool   `json:"allowShell"`
	AllowFiles bool   `json:"allowFiles"`
	Paused     bool   `json:"paused"`
	// AllowClipboard: the owner shares the clipboard (ADR-0076 §2).
	AllowClipboard bool `json:"allowClipboard"`
}

// VideoEncoder is one entry of features.videoEncoders.
type VideoEncoder struct {
	Codec     string   `json:"codec"`
	API       string   `json:"api"`
	Hardware  bool     `json:"hardware"`
	Profiles  []string `json:"profiles,omitempty"`
	MaxWidth  int      `json:"maxWidth,omitempty"`
	MaxHeight int      `json:"maxHeight,omitempty"`
	MaxFPS    float64  `json:"maxFps,omitempty"`
}

// Features are abilities announced outside `capabilities` (ADR-0076): daemons up to v0.12.6
// refuse a hello with an unknown capability, but ignore unknown fields.
type Features struct {
	VideoEncoders  []VideoEncoder `json:"videoEncoders,omitempty"`
	Cursor         bool           `json:"cursor,omitempty"`
	ClipboardText  bool           `json:"clipboardText,omitempty"`
	ClipboardImage bool           `json:"clipboardImage,omitempty"`
	PointerButtons bool           `json:"pointerButtons,omitempty"`
	PixelScroll    bool           `json:"pixelScroll,omitempty"`
	Displays       bool           `json:"displays,omitempty"`
	// AllDisplays: `display: "all"` stitches every monitor into one picture (ADR-0082).
	AllDisplays bool `json:"allDisplays,omitempty"`
}

// Display is one monitor in hello `displays`.
type Display struct {
	ID      string  `json:"id"`
	Name    string  `json:"name,omitempty"`
	X       int     `json:"x"`
	Y       int     `json:"y"`
	Width   int     `json:"width"`
	Height  int     `json:"height"`
	Scale   float64 `json:"scale,omitempty"`
	Primary bool    `json:"primary,omitempty"`
}

type FileRoot struct {
	ID    string `json:"id"`
	Path  string `json:"path"`
	Label string `json:"label"`
}

type Battery struct {
	Level    float64 `json:"level"`
	Charging bool    `json:"charging"`
}

type Status struct {
	Battery *Battery `json:"battery,omitempty"`
	Network string   `json:"network,omitempty"`
	Locked  *bool    `json:"locked,omitempty"`
}

type Child struct {
	ChildID    string `json:"childId"`
	Name       string `json:"name"`
	Platform   string `json:"platform"`
	FormFactor string `json:"formFactor"`
	OSVersion  string `json:"osVersion"`
	Model      string `json:"model,omitempty"`
	State      string `json:"state"` // ready | passcode_needed | resign_due | unavailable
	// StateDetail refines an unavailable child for daemons that know it
	// (signing_needed); older daemons drop it and show State.
	StateDetail     string   `json:"stateDetail,omitempty"`
	ResignDueInDays *int     `json:"resignDueInDays,omitempty"`
	Screen          *Screen  `json:"screen,omitempty"`
	Capabilities    []string `json:"capabilities"`
}

type Rect struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// ---------------------------------------------------------------- pairing

type PairingOffer struct {
	V                  int    `json:"v"`
	ServerID           string `json:"serverId"`
	DaemonPublicKeyB64 string `json:"daemonPublicKeyB64"`
	Relay              struct {
		Endpoint string `json:"endpoint"`
		UseTLS   *bool  `json:"useTls,omitempty"`
	} `json:"relay"`
	PK        string `json:"pk"`
	ExpiresAt int64  `json:"expiresAt"`
	HostName  string `json:"hostName,omitempty"`
}

// ParsePairingLink decodes jagentdesk://device-pair#<base64url JSON>.
func ParsePairingLink(link string) (*PairingOffer, error) {
	link = strings.TrimSpace(link)
	if !strings.HasPrefix(link, PairingLinkPrefix) {
		return nil, errors.New("not a device pairing link")
	}
	raw, err := DecodeB64URL(strings.TrimPrefix(link, PairingLinkPrefix))
	if err != nil {
		return nil, fmt.Errorf("pairing link: %w", err)
	}
	var o PairingOffer
	if err := json.Unmarshal(raw, &o); err != nil {
		return nil, fmt.Errorf("pairing link: %w", err)
	}
	if o.V != 1 || o.ServerID == "" || o.DaemonPublicKeyB64 == "" || o.Relay.Endpoint == "" || o.PK == "" {
		return nil, errors.New("pairing link is incomplete")
	}
	return &o, nil
}

// EncodePairingLink is the inverse (tests and the simulated daemon).
func EncodePairingLink(o *PairingOffer) string {
	b, _ := json.Marshal(o)
	return PairingLinkPrefix + base64.RawURLEncoding.EncodeToString(b)
}

// NormalizeSetupCode turns "abcd-efgh" into "ABCDEFGH" and checks the alphabet.
func NormalizeSetupCode(code string) (string, error) {
	c := strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(code)))
	if len(c) != 8 {
		return "", errors.New("the setup code has 8 characters")
	}
	for _, r := range c {
		if !((r >= '0' && r <= '9') || (r >= 'A' && r <= 'Z')) || strings.ContainsRune("ILOU", r) {
			return "", fmt.Errorf("the setup code cannot contain %q", r)
		}
	}
	return c, nil
}

func DecodeB64URL(s string) ([]byte, error) {
	s = strings.TrimRight(strings.TrimSpace(s), "=")
	s = strings.NewReplacer("+", "-", "/", "_").Replace(s)
	return base64.RawURLEncoding.DecodeString(s)
}

func B64URL(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

// DerivePairingSAS is derivePairingSas from packages/relay/src/pairing-sas.ts:
// HKDF-SHA256(X25519(secret, peer), salt=nonceClient||nonceHost,
// info="jagentdesk-pair-v1"||pkClient||pkHost) → u32 BE of the first 4 bytes mod 10^6.
func DerivePairingSAS(secret []byte, peer, nonceClient, nonceHost, pkClient, pkHost string) (string, error) {
	dec := func(s string) ([]byte, error) {
		b, err := DecodeB64URL(s)
		if err != nil || len(b) != 32 {
			return nil, errors.New("pairing_bad_key")
		}
		return b, nil
	}
	peerB, err := dec(peer)
	if err != nil {
		return "", err
	}
	priv, err := ecdh.X25519().NewPrivateKey(secret)
	if err != nil {
		return "", err
	}
	pub, err := ecdh.X25519().NewPublicKey(peerB)
	if err != nil {
		return "", err
	}
	shared, err := priv.ECDH(pub)
	if err != nil {
		return "", err
	}
	var salt, info []byte
	for _, s := range []string{nonceClient, nonceHost} {
		b, err := dec(s)
		if err != nil {
			return "", err
		}
		salt = append(salt, b...)
	}
	info = []byte("jagentdesk-pair-v1")
	for _, s := range []string{pkClient, pkHost} {
		b, err := dec(s)
		if err != nil {
			return "", err
		}
		info = append(info, b...)
	}
	okm, err := hkdf.Key(sha256.New, shared, salt, string(info), 32)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", binary.BigEndian.Uint32(okm[:4])%1_000_000), nil
}

type PairHello struct {
	Type            string `json:"type"` // device.pair.hello
	ProtocolVersion int    `json:"protocolVersion"`
	PK              string `json:"pk"`
	PKClient        string `json:"pkClient"`
	NonceClient     string `json:"nonceClient"`
	PublicKey       string `json:"publicKey"`
	Info            Info   `json:"info"`
	Policy          Policy `json:"policy"`
}

type PairChallenge struct {
	PK        string `json:"pk"`
	NonceHost string `json:"nonceHost"`
}

type PairConfirm struct {
	Type     string `json:"type"` // device.pair.confirm
	PK       string `json:"pk"`
	Accepted bool   `json:"accepted"`
}

type PairResult struct {
	OK       bool   `json:"ok"`
	DeviceID string `json:"deviceId,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

// ---------------------------------------------------------------- admission

type Challenge struct {
	ProtocolVersion int    `json:"protocolVersion"`
	ServerID        string `json:"serverId"`
	Nonce           string `json:"nonce"`
}

// AuthSignedText is the UTF-8 string a device signs in device.hello.
func AuthSignedText(serverID, nonce string) string {
	return AuthSignatureContext + ":" + serverID + ":" + nonce
}

type Hello struct {
	Type            string     `json:"type"` // device.hello
	ProtocolVersion int        `json:"protocolVersion"`
	DeviceID        string     `json:"deviceId"`
	PublicKey       string     `json:"publicKey"`
	Signature       string     `json:"signature"`
	Info            Info       `json:"info"`
	Screen          *Screen    `json:"screen,omitempty"`
	Capabilities    []string   `json:"capabilities"`
	Policy          Policy     `json:"policy"`
	FileRoots       []FileRoot `json:"fileRoots"`
	Children        []Child    `json:"children,omitempty"`
	Status          *Status    `json:"status,omitempty"`
	Features        *Features  `json:"features,omitempty"`
	Displays        []Display  `json:"displays,omitempty"`
}

type Welcome struct {
	DeviceID            string `json:"deviceId"`
	ServerID            string `json:"serverId"`
	HostName            string `json:"hostName"`
	HeartbeatIntervalMs int    `json:"heartbeatIntervalMs"`
	Limits              struct {
		MaxMessageBytes int `json:"maxMessageBytes"`
		FileChunkBytes  int `json:"fileChunkBytes"`
		FileWindowBytes int `json:"fileWindowBytes"`
	} `json:"limits"`
}

type Rejected struct {
	Reason  string `json:"reason"`
	Message string `json:"message"`
}

type Update struct {
	Type         string     `json:"type"` // device.update
	Info         *Info      `json:"info,omitempty"`
	Screen       *Screen    `json:"screen,omitempty"`
	Capabilities []string   `json:"capabilities,omitempty"`
	Policy       *Policy    `json:"policy,omitempty"`
	FileRoots    []FileRoot `json:"fileRoots,omitempty"`
	Children     []Child    `json:"children,omitempty"`
	Status       *Status    `json:"status,omitempty"`
	Features     *Features  `json:"features,omitempty"`
	Displays     []Display  `json:"displays,omitempty"`
}

// ---------------------------------------------------------------- sessions

type Requester struct {
	Host       string `json:"host"`
	AgentID    string `json:"agentId,omitempty"`
	AgentTitle string `json:"agentTitle,omitempty"`
}

type SessionRequest struct {
	SessionID string    `json:"sessionId"`
	Target    string    `json:"target,omitempty"`
	Requester Requester `json:"requester"`
	Scopes    []string  `json:"scopes"`
	TimeoutMs int       `json:"timeoutMs"`
}

type SessionResponse struct {
	Type      string   `json:"type"` // device.session.response
	SessionID string   `json:"sessionId"`
	Granted   bool     `json:"granted"`
	Scopes    []string `json:"scopes,omitempty"`
	Reason    string   `json:"reason,omitempty"`
}

type SessionEnd struct {
	SessionID string `json:"sessionId"`
	Reason    string `json:"reason"`
}

type SessionStopped struct {
	Type      string  `json:"type"` // device.session.stopped
	SessionID *string `json:"sessionId"`
	Reason    string  `json:"reason"` // owner_stop | paused
}

type Audit struct {
	Type   string `json:"type"` // device.audit
	TsMs   int64  `json:"tsMs"`
	Action string `json:"action"`
	Detail string `json:"detail,omitempty"`
}

// ---------------------------------------------------------------- commands

// Envelope is every request's common part; params stay raw for the handler.
type Envelope struct {
	Type      string `json:"type"`
	RequestID string `json:"requestId,omitempty"`
	SessionID string `json:"sessionId,omitempty"`
	Target    string `json:"target,omitempty"`
}

// ResponseType maps "device.x.request" to "device.x.response".
func ResponseType(requestType string) string {
	return strings.TrimSuffix(requestType, ".request") + ".response"
}

// Response builds { type, payload: { requestId, error, ...result } }.
func Response(requestType, requestID string, result map[string]any, e *Error) map[string]any {
	payload := map[string]any{"requestId": requestID, "error": nil}
	if e != nil {
		payload["error"] = e
	}
	for k, v := range result {
		payload[k] = v
	}
	return map[string]any{"type": ResponseType(requestType), "payload": payload}
}

type InputAction struct {
	Kind       string   `json:"kind"`
	X          float64  `json:"x"`
	Y          float64  `json:"y"`
	Button     string   `json:"button,omitempty"`
	Count      int      `json:"count,omitempty"`
	From       *Point   `json:"from,omitempty"`
	To         *Point   `json:"to,omitempty"`
	DurationMs int      `json:"durationMs,omitempty"`
	DX         float64  `json:"dx,omitempty"`
	DY         float64  `json:"dy,omitempty"`
	Text       string   `json:"text,omitempty"`
	Keys       []string `json:"keys,omitempty"`
	// Unit of a scroll: "notch" (default) or "pixel".
	Unit string `json:"unit,omitempty"`
}

type UINode struct {
	ID         string  `json:"id"`
	ParentID   *string `json:"parentId"`
	Depth      int     `json:"depth"`
	Role       string  `json:"role"`
	Text       string  `json:"text,omitempty"`
	Label      string  `json:"label,omitempty"`
	Value      string  `json:"value,omitempty"`
	Bounds     Rect    `json:"bounds"`
	Enabled    *bool   `json:"enabled,omitempty"`
	Focused    *bool   `json:"focused,omitempty"`
	Clickable  *bool   `json:"clickable,omitempty"`
	Scrollable *bool   `json:"scrollable,omitempty"`
	App        string  `json:"app,omitempty"`
}

type FileEntry struct {
	Name    string `json:"name"`
	Type    string `json:"type"` // file | dir | symlink | other
	Size    int64  `json:"size"`
	MtimeMs int64  `json:"mtimeMs"`
}

type ShellInfo struct {
	ShellID     string `json:"shellId"`
	Command     string `json:"command"`
	Running     bool   `json:"running"`
	ExitCode    *int   `json:"exitCode"`
	OutputBytes int64  `json:"outputBytes"`
	StartedAtMs int64  `json:"startedAtMs"`
}

// ---------------------------------------------------------------- binary

var binaryMagic = []byte("JDB1")

// EncodeBinary builds "JDB1" · u32 BE header length · JSON header · payload.
func EncodeBinary(header any, payload []byte) ([]byte, error) {
	h, err := json.Marshal(header)
	if err != nil {
		return nil, err
	}
	out := make([]byte, 0, 8+len(h)+len(payload))
	out = append(out, binaryMagic...)
	out = binary.BigEndian.AppendUint32(out, uint32(len(h)))
	out = append(out, h...)
	out = append(out, payload...)
	if len(out) > MaxMessageBytes {
		return nil, fmt.Errorf("binary frame %d bytes exceeds %d", len(out), MaxMessageBytes)
	}
	return out, nil
}

// BinaryHeader holds the fields of every binary header type the device reads.
type BinaryHeader struct {
	Type       string `json:"type"`
	TransferID string `json:"transferId,omitempty"`
	Offset     int64  `json:"offset"`
}

// DecodeBinary splits a frame; ok=false when it is not a device binary frame.
func DecodeBinary(b []byte) (header json.RawMessage, payload []byte, ok bool) {
	if len(b) < 8 || string(b[:4]) != string(binaryMagic) {
		return nil, nil, false
	}
	n := binary.BigEndian.Uint32(b[4:8])
	if uint64(8)+uint64(n) > uint64(len(b)) {
		return nil, nil, false
	}
	return json.RawMessage(b[8 : 8+n]), b[8+n:], true
}
