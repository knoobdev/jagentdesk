// Package owner is the device owner's control surface: a loopback-only HTTP
// API (token in a 0600 file in the state directory) used by the CLI, the
// settings page and the tray, plus the consent prompter that shows the native
// dialog and also accepts an answer through the API — whichever comes first.
package owner

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/conn"
	"jagentdesk/device-agent/internal/ioshost"
	"jagentdesk/device-agent/internal/openh264"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/wire"
)

// ControlFile is where the CLI finds the running agent.
const ControlFile = "control.json"

type Control struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
	PID   int    `json:"pid"`
}

// Dialog shows the native consent dialog. It returns when the owner answers or ctx ends.
type Dialog interface {
	Consent(ctx context.Context, req agent.ConsentRequest) (allow bool, err error)
}

// Pending is a consent request waiting for the owner.
type Pending struct {
	agent.ConsentRequest
	AskedAtMs int64 `json:"askedAtMs"`
	answer    chan bool
}

// Prompter implements agent.Prompter with a native dialog and the API.
type Prompter struct {
	Dialog Dialog
	mu     sync.Mutex
	queue  map[string]*Pending
	notify func()
}

func NewPrompter(d Dialog) *Prompter { return &Prompter{Dialog: d, queue: map[string]*Pending{}} }

func (p *Prompter) Ask(ctx context.Context, req agent.ConsentRequest) (bool, []string, error) {
	pend := &Pending{ConsentRequest: req, AskedAtMs: time.Now().UnixMilli(), answer: make(chan bool, 2)}
	p.mu.Lock()
	p.queue[req.SessionID] = pend
	notify := p.notify
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.queue, req.SessionID)
		p.mu.Unlock()
	}()
	if notify != nil {
		notify()
	}
	dctx, cancel := context.WithCancel(ctx)
	defer cancel() // closes the dialog once answered elsewhere
	if p.Dialog != nil {
		go func() {
			allow, err := p.Dialog.Consent(dctx, req)
			if err == nil {
				pend.answer <- allow
			}
		}()
	}
	select {
	case allow := <-pend.answer:
		return allow, req.Scopes, nil
	case <-ctx.Done():
		return false, nil, ctx.Err()
	}
}

func (p *Prompter) List() []Pending {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]Pending, 0, len(p.queue))
	for _, q := range p.queue {
		out = append(out, *q)
	}
	return out
}

func (p *Prompter) Answer(sessionID string, allow bool) bool {
	p.mu.Lock()
	q := p.queue[sessionID]
	p.mu.Unlock()
	if q == nil {
		return false
	}
	select {
	case q.answer <- allow:
	default:
	}
	return true
}

// OnNew registers a callback for new consent requests (the tray flashes).
func (p *Prompter) OnNew(f func()) {
	p.mu.Lock()
	p.notify = f
	p.mu.Unlock()
}

// Server is the owner API.
type Server struct {
	Agent    *agent.Agent
	Client   *conn.Client
	Prompter *Prompter
	Store    *state.Store
	Version  string
	// Permissions reports OS grants (macOS onboarding).
	Permissions func() any
	// StartPairing begins pairing with a link or setup code in the background.
	StartPairing func(link, code, relayEndpoint string) error
	PairStatus   func() any
	PairAnswer   func(accept bool) bool
	Unpair       func() error
	// OpenH264 is the owner's H.264 codec switch (Linux only; nil elsewhere, ADR-0077).
	OpenH264 *openh264.Manager
	// IOSHost is iPhone/iPad host mode (settings.iosHost turns it on and off).
	IOSHost *ioshost.Manager

	token string
	ln    net.Listener
}

//go:embed page.html
var page []byte

// Listen binds 127.0.0.1 on an OS-chosen port and writes control.json.
func (s *Server) Listen() error {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	s.token = hex.EncodeToString(b)
	s.ln = ln
	ctl := Control{Port: ln.Addr().(*net.TCPAddr).Port, Token: s.token, PID: os.Getpid()}
	if err := state.WriteJSON(filepath.Join(s.Store.Dir, ControlFile), ctl); err != nil {
		ln.Close()
		return err
	}
	srv := &http.Server{Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = srv.Serve(ln) }()
	return nil
}

func (s *Server) Close() {
	if s.ln != nil {
		s.ln.Close()
	}
	_ = os.Remove(filepath.Join(s.Store.Dir, ControlFile))
}

// URL of the settings page, with the token in the fragment (never sent to a server).
func (s *Server) URL() string {
	return fmt.Sprintf("http://127.0.0.1:%d/#token=%s", s.ln.Addr().(*net.TCPAddr).Port, s.token)
}

func (s *Server) authorized(r *http.Request) bool {
	got := r.Header.Get("Authorization")
	want := "Bearer " + s.token
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'")
		_, _ = w.Write(page)
	})
	api := http.NewServeMux()
	api.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		p, _ := s.Store.Pairing()
		var paired any
		if p != nil {
			paired = map[string]any{"hostName": p.HostName, "serverId": p.ServerID, "deviceId": p.DeviceID, "relay": p.RelayEndpoint, "pairedAtMs": p.PairedAtMs}
		}
		res := map[string]any{"version": s.Version, "connection": s.Client.State(), "paired": paired, "settings": s.Agent.Settings(),
			"paused": s.Agent.Paused(), "sessions": s.Agent.ActiveSessions(), "consents": s.Prompter.List()}
		if s.Permissions != nil {
			res["permissions"] = s.Permissions()
		}
		if s.PairStatus != nil {
			res["pairing"] = s.PairStatus()
		}
		if s.OpenH264 != nil {
			res["openh264"] = s.OpenH264.Status()
		}
		if s.IOSHost != nil && ioshost.Supported() == nil {
			res["iosHost"] = map[string]any{"on": s.IOSHost.Enabled(), "status": s.IOSHost.Status(), "devices": s.IOSHost.Children()}
		}
		writeJSON(w, 200, res)
	})
	api.HandleFunc("POST /api/stop", func(w http.ResponseWriter, r *http.Request) {
		s.Agent.Stop("owner_stop")
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/pause", func(w http.ResponseWriter, r *http.Request) {
		s.Agent.SetPaused(true)
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/resume", func(w http.ResponseWriter, r *http.Request) {
		s.Agent.SetPaused(false)
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/consents/{id}", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Allow bool `json:"allow"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
			writeJSON(w, 400, map[string]any{"error": "bad body"})
			return
		}
		if !s.Prompter.Answer(r.PathValue("id"), body.Allow) {
			writeJSON(w, 404, map[string]any{"error": "no pending request with that id"})
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("GET /api/settings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, s.Agent.Settings())
	})
	api.HandleFunc("POST /api/settings", func(w http.ResponseWriter, r *http.Request) {
		st := s.Agent.Settings()
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&st); err != nil {
			writeJSON(w, 400, map[string]any{"error": "bad body"})
			return
		}
		if len(st.DeviceName) == 0 || len(st.DeviceName) > 64 {
			writeJSON(w, 400, map[string]any{"error": "the device name needs 1–64 characters"})
			return
		}
		for _, root := range st.FileRoots {
			if !filepath.IsAbs(root) {
				writeJSON(w, 400, map[string]any{"error": "folders must be absolute paths"})
				return
			}
		}
		if st.IOSHost {
			if err := ioshost.Supported(); err != nil {
				writeJSON(w, 400, map[string]any{"error": err.Error()})
				return
			}
		}
		st.Completed = true
		if err := s.Agent.UpdateSettings(st); err != nil {
			writeJSON(w, 500, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, st)
	})
	api.HandleFunc("GET /api/activity", func(w http.ResponseWriter, r *http.Request) {
		n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if n <= 0 || n > 2000 {
			n = 200
		}
		entries, err := s.Agent.Audit.Tail(n)
		if err != nil {
			writeJSON(w, 500, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]any{"entries": entries})
	})
	api.HandleFunc("POST /api/pair", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Link  string `json:"link"`
			Code  string `json:"code"`
			Relay string `json:"relay"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil || (body.Link == "" && body.Code == "") {
			writeJSON(w, 400, map[string]any{"error": "send a pairing link or a setup code"})
			return
		}
		if body.Link != "" {
			if _, err := wire.ParsePairingLink(body.Link); err != nil {
				writeJSON(w, 400, map[string]any{"error": err.Error()})
				return
			}
		}
		if err := s.StartPairing(body.Link, body.Code, body.Relay); err != nil {
			writeJSON(w, 409, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 202, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/pair/answer", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Accept bool `json:"accept"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
			writeJSON(w, 400, map[string]any{"error": "bad body"})
			return
		}
		if s.PairAnswer == nil || !s.PairAnswer(body.Accept) {
			writeJSON(w, 404, map[string]any{"error": "no code is waiting for confirmation"})
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/unpair", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Unpair(); err != nil {
			writeJSON(w, 500, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("POST /api/reconnect", func(w http.ResponseWriter, r *http.Request) {
		s.Client.Reconnect()
		writeJSON(w, 200, map[string]any{"ok": true})
	})
	api.HandleFunc("GET /api/openh264", func(w http.ResponseWriter, r *http.Request) {
		if s.OpenH264 == nil {
			writeJSON(w, 404, map[string]any{"error": openh264.ErrUnsupported.Error()})
			return
		}
		writeJSON(w, 200, s.OpenH264.Status())
	})
	api.HandleFunc("POST /api/openh264", func(w http.ResponseWriter, r *http.Request) {
		s.openH264(w, r)
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		// DNS rebinding and cross-site requests: loopback Host only, token always.
		host, _, _ := net.SplitHostPort(r.Host)
		if host != "127.0.0.1" && host != "localhost" {
			writeJSON(w, 403, map[string]any{"error": "forbidden host"})
			return
		}
		if !s.authorized(r) {
			writeJSON(w, 401, map[string]any{"error": "missing or wrong token"})
			return
		}
		api.ServeHTTP(w, r)
	})
	return mux
}

// ---------------------------------------------------------------- client (CLI)

// Call talks to the running agent in dir.
func Call(dir, method, path string, body any, out any) error {
	b, err := os.ReadFile(filepath.Join(dir, ControlFile))
	if err != nil {
		return errors.New("the device agent is not running (no control.json)")
	}
	var c Control
	if err := json.Unmarshal(b, &c); err != nil {
		return err
	}
	var rd *jsonBody
	if body != nil {
		rd = &jsonBody{v: body}
	}
	req, err := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", c.Port, path), rd.reader())
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return fmt.Errorf("the device agent is not answering: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&e)
		return fmt.Errorf("%s (HTTP %d)", e.Error, resp.StatusCode)
	}
	if out != nil {
		return json.NewDecoder(resp.Body).Decode(out)
	}
	return nil
}

// openH264 turns the codec on (downloading in the background; poll GET /api/openh264), off, or
// removes it. A download needs "consent": true — the CLI asks the owner first, as the tray does.
func (s *Server) openH264(w http.ResponseWriter, r *http.Request) {
	m := s.OpenH264
	if m == nil {
		writeJSON(w, 404, map[string]any{"error": openh264.ErrUnsupported.Error()})
		return
	}
	var body struct {
		Action  string `json:"action"`
		Consent bool   `json:"consent"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
		writeJSON(w, 400, map[string]any{"error": "bad body"})
		return
	}
	var err error
	switch body.Action {
	case "enable":
		if err = m.EnableAsync(body.Consent); err == nil {
			writeJSON(w, 202, m.Status())
			return
		}
	case "disable":
		err = m.Disable()
	case "remove":
		err = m.Remove()
	default:
		writeJSON(w, 400, map[string]any{"error": "action is enable, disable or remove"})
		return
	}
	if err != nil {
		writeJSON(w, 409, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, 200, m.Status())
}
