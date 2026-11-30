// Package agent is the device side of control sessions and commands
// (docs/remote-devices-protocol.md § Control sessions, § Commands). The owner's
// settings decide; the daemon only asks.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/files"
	"jagentdesk/device-agent/internal/shell"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/wire"
)

// Sink is the live connection to the daemon.
type Sink interface {
	SendJSON(v any) error
	SendBinary(header any, payload []byte) error
}

// ConsentRequest is what the owner sees.
type ConsentRequest struct {
	SessionID  string
	Host       string
	AgentTitle string
	Target     string // iOS child name, "" for this computer
	Scopes     []string
	Timeout    time.Duration
}

// Prompter asks the owner. It returns the granted scopes (a subset) or
// granted=false. ctx ends when the daemon stops waiting or the agent stops.
type Prompter interface {
	Ask(ctx context.Context, req ConsentRequest) (granted bool, scopes []string, err error)
}

// Indicator is the tray / menu-bar state.
type Indicator interface {
	SetControlled(active bool, who string)
	SetConnection(state string)
}

// Target executes commands for one controlled thing: this computer or an iOS child.
type Target interface {
	Handle(ctx context.Context, typ string, raw json.RawMessage, sink Sink) (map[string]any, *wire.Error)
}

type session struct {
	id        string
	target    string
	requester wire.Requester
	scopes    map[string]bool
	ctx       context.Context
	cancel    context.CancelFunc
	// suspendedAt is set while the relay is down; the session survives a
	// reconnect within SessionResumeWindow so a network blip does not ask
	// the owner again.
	suspendedAt time.Time
}

// SessionResumeWindow is how long a session survives a dropped connection.
const SessionResumeWindow = 2 * time.Minute

// Agent owns sessions and routes requests.
type Agent struct {
	Store    *state.Store
	Audit    *audit.Log
	Prompter Prompter
	Ind      Indicator
	Files    *files.Manager
	Shells   *shell.Manager
	Local    *Local
	// Children are iOS host targets by childId (nil when host mode is off).
	Children func(childID string) Target

	mu       sync.Mutex
	sink     Sink
	sessions map[string]*session
	ended    map[string]string // sessionId → reason, for no_session answers
	paused   bool
	prompts  map[string]context.CancelFunc
	settings state.Settings
	onPolicy []func()
	now      func() time.Time

	inputOnce sync.Once
	inputQ    chan func()
}

func New(store *state.Store, log *audit.Log, prompter Prompter, ind Indicator, local *Local, fm *files.Manager, sm *shell.Manager) (*Agent, error) {
	st, err := store.Settings()
	if err != nil {
		return nil, err
	}
	a := &Agent{Store: store, Audit: log, Prompter: prompter, Ind: ind, Local: local, Files: fm, Shells: sm,
		sessions: map[string]*session{}, ended: map[string]string{}, prompts: map[string]context.CancelFunc{},
		settings: st, now: time.Now}
	if local != nil {
		local.ClipboardAllowed = func() bool { return a.Settings().AllowClipboard }
	}
	return a, nil
}

// Settings returns the owner's current settings.
func (a *Agent) Settings() state.Settings {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.settings
}

// OnPolicyChange registers a callback (the connection sends device.update).
func (a *Agent) OnPolicyChange(f func()) {
	a.mu.Lock()
	a.onPolicy = append(a.onPolicy, f)
	a.mu.Unlock()
}

func (a *Agent) firePolicy() {
	a.mu.Lock()
	cbs := append([]func(){}, a.onPolicy...)
	a.mu.Unlock()
	for _, f := range cbs {
		f()
	}
}

// UpdateSettings is called by the owner UI. Turning off shell or files ends
// the scope for running sessions immediately.
func (a *Agent) UpdateSettings(st state.Settings) error {
	if err := a.Store.SaveSettings(st); err != nil {
		return err
	}
	a.mu.Lock()
	a.settings = st
	for _, s := range a.sessions {
		if !st.AllowShell {
			delete(s.scopes, "shell")
		}
		if !st.AllowFileTransfer {
			delete(s.scopes, "files")
		}
	}
	a.mu.Unlock()
	if a.Files != nil {
		a.Files.SetRoots(files.RootsFromPaths(st.FileRoots))
	}
	a.ownerAudit("policy_changed", fmt.Sprintf("mode=%s shell=%v files=%v clipboard=%v", st.AccessMode, st.AllowShell, st.AllowFileTransfer, st.AllowClipboard))
	a.firePolicy()
	return nil
}

// Policy is the wire view of the settings.
func (a *Agent) Policy() wire.Policy {
	a.mu.Lock()
	defer a.mu.Unlock()
	return wire.Policy{Mode: string(a.settings.AccessMode), AllowShell: a.settings.AllowShell, AllowFiles: a.settings.AllowFileTransfer, Paused: a.paused, AllowClipboard: a.settings.AllowClipboard}
}

// Attach sets the live connection; nil on disconnect. A disconnect ends every
// session (the daemon opens new ones after it reconnects).
func (a *Agent) Attach(s Sink) {
	a.mu.Lock()
	a.sink = s
	now := a.now()
	if s == nil {
		for _, ss := range a.sessions {
			ss.suspendedAt = now
		}
		for id, cancel := range a.prompts {
			cancel()
			delete(a.prompts, id)
		}
	} else {
		for _, ss := range a.sessions {
			ss.suspendedAt = time.Time{}
		}
	}
	a.mu.Unlock()
	if s == nil {
		time.AfterFunc(SessionResumeWindow, a.expireSuspended)
	}
	if a.Shells != nil {
		if s == nil {
			a.Shells.SetSink(nil)
		} else {
			a.Shells.SetSink(s)
		}
	}
	if s == nil {
		if a.Files != nil {
			a.Files.StopAll()
		}
		if a.Local != nil {
			a.Local.StopAllLive()
			go a.Local.ReleaseButtons(context.Background())
		}
	}
	a.refreshIndicator()
}

// expireSuspended ends sessions whose connection did not come back in time.
func (a *Agent) expireSuspended() {
	a.mu.Lock()
	var ended []*session
	for id, ss := range a.sessions {
		if !ss.suspendedAt.IsZero() && a.now().Sub(ss.suspendedAt) >= SessionResumeWindow-time.Second {
			ended = append(ended, ss)
			a.ended[id] = "disconnected"
			delete(a.sessions, id)
		}
	}
	a.mu.Unlock()
	for _, ss := range ended {
		ss.cancel()
	}
	if len(ended) > 0 {
		a.refreshIndicator()
	}
}

func (a *Agent) send(v any) {
	a.mu.Lock()
	s := a.sink
	a.mu.Unlock()
	if s != nil {
		_ = s.SendJSON(v)
	}
}

func (a *Agent) ownerAudit(action, detail string) {
	ts := a.now().UnixMilli()
	_ = a.Audit.Append(audit.Entry{TsMs: ts, Op: action, Result: "ok", Detail: map[string]any{"detail": detail}})
	a.send(wire.Audit{Type: "device.audit", TsMs: ts, Action: action, Detail: detail})
}

func (a *Agent) refreshIndicator() {
	if a.Ind == nil {
		return
	}
	a.mu.Lock()
	active := len(a.sessions) > 0
	who := ""
	for _, s := range a.sessions {
		who = s.requester.AgentTitle
		if who == "" {
			who = s.requester.Host
		}
		break
	}
	a.mu.Unlock()
	a.Ind.SetControlled(active, who)
}

// ActiveSessions lists who controls the device now (owner UI).
func (a *Agent) ActiveSessions() []wire.SessionRequest {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := []wire.SessionRequest{}
	for _, s := range a.sessions {
		var sc []string
		for k := range s.scopes {
			sc = append(sc, k)
		}
		out = append(out, wire.SessionRequest{SessionID: s.id, Target: s.target, Requester: s.requester, Scopes: sc})
	}
	return out
}

func (a *Agent) Paused() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.paused
}

// HandleSessionRequest answers device.session.request; consent runs in its own goroutine.
func (a *Agent) HandleSessionRequest(req wire.SessionRequest) {
	reply := func(granted bool, scopes []string, reason string) {
		a.send(wire.SessionResponse{Type: "device.session.response", SessionID: req.SessionID, Granted: granted, Scopes: scopes, Reason: reason})
	}
	a.mu.Lock()
	paused := a.paused
	st := a.settings
	existing := a.sessions[req.SessionID]
	var already []string
	if existing != nil && existing.target == req.Target {
		for _, sc := range req.Scopes {
			if existing.scopes[sc] {
				already = append(already, sc)
			}
		}
	}
	a.mu.Unlock()
	if existing != nil && !paused && len(already) == len(req.Scopes) && len(already) > 0 {
		// The daemon re-confirms a session the owner already granted (after a reconnect).
		reply(true, already, "")
		return
	}
	entry := audit.Entry{SessionID: req.SessionID, Host: req.Requester.Host, Agent: req.Requester.AgentTitle, Op: "session.request",
		Detail: map[string]any{"scopes": req.Scopes, "target": req.Target}}
	if paused {
		entry.Result, entry.Error = "denied", "paused"
		_ = a.Audit.Append(entry)
		reply(false, nil, "paused")
		return
	}
	if req.Target != "" && (a.Children == nil || a.Children(req.Target) == nil) {
		entry.Result, entry.Error = "denied", "unknown target"
		_ = a.Audit.Append(entry)
		reply(false, nil, "not_permitted")
		return
	}
	var allowed []string
	for _, sc := range req.Scopes {
		switch sc {
		case "screen", "input":
			allowed = append(allowed, sc)
		case "shell":
			if st.AllowShell {
				allowed = append(allowed, sc)
			}
		case "files":
			if st.AllowFileTransfer {
				allowed = append(allowed, sc)
			}
		}
	}
	if len(allowed) == 0 {
		entry.Result, entry.Error = "denied", "not_permitted"
		_ = a.Audit.Append(entry)
		reply(false, nil, "not_permitted")
		return
	}
	if st.AccessMode == state.Unattended {
		a.openSession(req, allowed)
		entry.Result = "ok"
		entry.Detail["granted"] = allowed
		entry.Detail["mode"] = "unattended"
		_ = a.Audit.Append(entry)
		reply(true, allowed, "")
		return
	}
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 || timeout > wire.ConsentTimeoutMs*time.Millisecond {
		timeout = wire.ConsentTimeoutMs * time.Millisecond
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	a.mu.Lock()
	if old := a.prompts[req.SessionID]; old != nil {
		old()
	}
	a.prompts[req.SessionID] = cancel
	a.mu.Unlock()
	go func() {
		defer cancel()
		targetName := ""
		if req.Target != "" {
			targetName = req.Target
		}
		granted, scopes, err := a.Prompter.Ask(ctx, ConsentRequest{SessionID: req.SessionID, Host: req.Requester.Host,
			AgentTitle: req.Requester.AgentTitle, Target: targetName, Scopes: allowed, Timeout: timeout})
		a.mu.Lock()
		_, stillAsking := a.prompts[req.SessionID]
		delete(a.prompts, req.SessionID)
		nowPaused := a.paused
		a.mu.Unlock()
		if !stillAsking {
			return // disconnected or superseded; the daemon no longer waits
		}
		scopes = intersect(scopes, allowed)
		switch {
		case err != nil && errors.Is(ctx.Err(), context.DeadlineExceeded):
			entry.Result, entry.Error = "denied", "timeout"
			_ = a.Audit.Append(entry)
			a.ownerAudit("consent_timeout", sessionLabel(req))
			reply(false, nil, "timeout")
		case err != nil:
			entry.Result, entry.Error = "error", err.Error()
			_ = a.Audit.Append(entry)
			reply(false, nil, "declined")
		case !granted || len(scopes) == 0 || nowPaused:
			entry.Result, entry.Error = "denied", "declined"
			_ = a.Audit.Append(entry)
			a.ownerAudit("consent_declined", sessionLabel(req))
			reply(false, nil, "declined")
		default:
			a.openSession(req, scopes)
			entry.Result = "ok"
			entry.Detail["granted"] = scopes
			_ = a.Audit.Append(entry)
			a.ownerAudit("consent_granted", sessionLabel(req))
			reply(true, scopes, "")
		}
	}()
}

func sessionLabel(req wire.SessionRequest) string {
	s := req.Requester.Host
	if req.Requester.AgentTitle != "" {
		s += " / " + req.Requester.AgentTitle
	}
	return s + " (" + strings.Join(req.Scopes, ",") + ")"
}

func intersect(a, allowed []string) []string {
	var out []string
	for _, x := range a {
		for _, y := range allowed {
			if x == y {
				out = append(out, x)
				break
			}
		}
	}
	return out
}

func (a *Agent) openSession(req wire.SessionRequest, scopes []string) {
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{id: req.SessionID, target: req.Target, requester: req.Requester, scopes: map[string]bool{}, ctx: ctx, cancel: cancel}
	for _, sc := range scopes {
		s.scopes[sc] = true
	}
	a.mu.Lock()
	if old := a.sessions[req.SessionID]; old != nil {
		old.cancel()
	}
	a.sessions[req.SessionID] = s
	delete(a.ended, req.SessionID)
	a.mu.Unlock()
	a.refreshIndicator()
}

// HandleSessionEnd processes device.session.end from the daemon.
func (a *Agent) HandleSessionEnd(end wire.SessionEnd) {
	a.mu.Lock()
	s := a.sessions[end.SessionID]
	delete(a.sessions, end.SessionID)
	a.ended[end.SessionID] = end.Reason
	if len(a.ended) > 1000 {
		a.ended = map[string]string{end.SessionID: end.Reason}
	}
	if cancel := a.prompts[end.SessionID]; cancel != nil {
		cancel()
		delete(a.prompts, end.SessionID)
	}
	a.mu.Unlock()
	if s != nil {
		s.cancel()
		if a.Local != nil {
			a.Local.StopLiveForSession(end.SessionID)
			a.Local.ReleaseButtons(context.Background())
		}
		_ = a.Audit.Append(audit.Entry{SessionID: end.SessionID, Host: s.requester.Host, Agent: s.requester.AgentTitle, Op: "session.end", Result: "ok", Detail: map[string]any{"reason": end.Reason}})
	}
	a.refreshIndicator()
}

// Stop is the owner's Stop: every session ends now, streams and transfers stop.
func (a *Agent) Stop(reason string) {
	if reason == "" {
		reason = "owner_stop"
	}
	a.mu.Lock()
	var ended []*session
	for id, s := range a.sessions {
		ended = append(ended, s)
		a.ended[id] = reason
		delete(a.sessions, id)
	}
	for id, cancel := range a.prompts {
		cancel()
		delete(a.prompts, id)
	}
	a.mu.Unlock()
	// Tell the daemon first: an in-flight command cancelled below answers
	// no_session, and the daemon must already know why (owner Stop, not a
	// device that lost its session).
	// Live frames stop before the announcement so none follows it.
	if a.Local != nil {
		a.Local.StopAllLive()
		a.Local.ReleaseButtons(context.Background())
	}
	a.send(wire.SessionStopped{Type: "device.session.stopped", SessionID: nil, Reason: reason})
	for _, s := range ended {
		s.cancel()
	}
	if a.Files != nil {
		a.Files.StopAll()
	}
	if reason == "owner_stop" {
		a.ownerAudit("owner_stop", fmt.Sprintf("%d session(s)", len(ended)))
	}
	a.refreshIndicator()
}

// SetPaused is "Pause control": refuse new sessions and end the current ones.
func (a *Agent) SetPaused(p bool) {
	a.mu.Lock()
	changed := a.paused != p
	a.paused = p
	a.mu.Unlock()
	if !changed {
		return
	}
	if p {
		a.Stop("paused")
		a.ownerAudit("paused", "")
	} else {
		a.ownerAudit("resumed", "")
	}
	a.firePolicy()
}

var scopeOf = map[string]string{
	"device.screenshot.request": "screen", "device.live.start.request": "screen", "device.live.stop.request": "screen",
	"device.ui_tree.request": "screen", "device.wait_for.request": "screen",
	"device.input.request": "input", "device.open.request": "input", "device.button.request": "input",
	// Clipboard (ADR-0076 §2): writing is like typing, reading is like looking at the screen; both
	// need the owner's clipboard permission on top.
	"device.clipboard.set.request": "input", "device.clipboard.get.request": "screen",
	"device.shell.start.request": "shell", "device.shell.input.request": "shell", "device.shell.resize.request": "shell",
	"device.shell.kill.request": "shell", "device.shell.read.request": "shell", "device.shell.list.request": "shell",
	"device.file.list.request": "files", "device.file.stat.request": "files", "device.file.mkdir.request": "files",
	"device.file.push.begin.request": "files", "device.file.push.commit.request": "files",
	"device.file.pull.begin.request": "files", "device.file.cancel.request": "files",
}

// IsRequest reports whether typ is a session-bound command.
func IsRequest(typ string) bool { _, ok := scopeOf[typ]; return ok }

// HandleRequest runs one command and sends exactly one response.
func (a *Agent) HandleRequest(env wire.Envelope, raw json.RawMessage) {
	a.mu.Lock()
	s := a.sessions[env.SessionID]
	sink := a.sink
	st := a.settings
	a.mu.Unlock()
	scope := scopeOf[env.Type]
	entry := audit.Entry{SessionID: env.SessionID, Op: strings.TrimSuffix(strings.TrimPrefix(env.Type, "device."), ".request")}
	fail := func(e *wire.Error) {
		entry.Result, entry.Error = "denied", e.Code
		if s != nil {
			entry.Host, entry.Agent = s.requester.Host, s.requester.AgentTitle
		}
		_ = a.Audit.Append(entry)
		if sink != nil {
			_ = sink.SendJSON(wire.Response(env.Type, env.RequestID, nil, e))
		}
	}
	if sink == nil {
		return
	}
	if s == nil || s.target != env.Target {
		fail(wire.Errorf(wire.ErrNoSession, "no active control session"))
		return
	}
	entry.Host, entry.Agent = s.requester.Host, s.requester.AgentTitle
	if (scope == "shell" && !st.AllowShell) || (scope == "files" && !st.AllowFileTransfer) {
		fail(wire.Errorf(wire.ErrNotPermitted, "the device owner turned %s off", scope))
		return
	}
	if strings.HasPrefix(env.Type, "device.clipboard.") && !st.AllowClipboard {
		fail(wire.Errorf(wire.ErrNotPermitted, "the device owner does not share the clipboard"))
		return
	}
	a.mu.Lock()
	granted := s.scopes[scope]
	a.mu.Unlock()
	if !granted {
		fail(wire.Errorf(wire.ErrNotPermitted, "the session was not granted %s", scope))
		return
	}
	var target Target = a.Local
	if env.Target != "" {
		target = nil
		if a.Children != nil {
			target = a.Children(env.Target)
		}
		if target == nil {
			fail(wire.Errorf(wire.ErrNotFound, "target %s is not connected", env.Target))
			return
		}
	}
	ctx := withSession(s.ctx, env.SessionID)
	run := func() {
		start := a.now()
		result, werr := target.Handle(ctx, env.Type, raw, sink)
		if s.ctx.Err() != nil {
			// Stopped by the owner or ended mid-command: report it as such.
			werr = wire.Errorf(wire.ErrNoSession, "the device owner stopped control")
			result = nil
		}
		entry.Detail = auditDetail(env.Type, raw)
		entry.Detail["ms"] = a.now().Sub(start).Milliseconds()
		if werr != nil {
			entry.Result, entry.Error = "error", werr.Code
		} else {
			entry.Result = "ok"
		}
		_ = a.Audit.Append(entry)
		if result != nil && result[BinarySent] == true {
			slog.Debug("device request answered", "type", env.Type, "requestId", env.RequestID, "ms", a.now().Sub(start).Milliseconds(), "binary", true)
			return // the binary response already answered the request
		}
		handled := a.now()
		err := sink.SendJSON(wire.Response(env.Type, env.RequestID, result, werr))
		slog.Debug("device request answered", "type", env.Type, "requestId", env.RequestID,
			"ms", handled.Sub(start).Milliseconds(), "writeMs", a.now().Sub(handled).Milliseconds(), "err", err)
	}
	if scope == "input" {
		// Mouse/keyboard actions run in arrival order: "type" then "ctrl+s"
		// must never swap, even when the daemon sends them back to back.
		a.inputOnce.Do(func() {
			a.inputQ = make(chan func(), 256)
			go func() {
				for f := range a.inputQ {
					f()
				}
			}()
		})
		a.inputQ <- run
		return
	}
	go run()
}

// auditDetail keeps metadata only — never typed text, file bytes or output.
func auditDetail(typ string, raw json.RawMessage) map[string]any {
	var p struct {
		Action *wire.InputAction `json:"action"`
		Path   string            `json:"path"`
		Size   int64             `json:"size"`
		App    string            `json:"app"`
		URL    string            `json:"url"`
		Shell  string            `json:"shellId"`
		Region *wire.Rect        `json:"region"`
	}
	_ = json.Unmarshal(raw, &p)
	d := map[string]any{}
	if p.Action != nil {
		d["kind"] = p.Action.Kind
		switch p.Action.Kind {
		case "click", "move", "scroll", "tap", "long_press":
			d["x"], d["y"] = p.Action.X, p.Action.Y
		case "type":
			d["chars"] = len([]rune(p.Action.Text))
		case "key":
			d["keys"] = p.Action.Keys
		}
	}
	if p.Path != "" {
		d["path"] = p.Path
	}
	if p.Size > 0 {
		d["size"] = p.Size
	}
	if p.App != "" {
		d["app"] = p.App
	}
	if p.URL != "" {
		d["url"] = p.URL
	}
	if p.Shell != "" {
		d["shellId"] = p.Shell
	}
	if p.Region != nil {
		d["region"] = p.Region
	}
	return d
}

// BinarySent in a result means the handler answered with a binary frame.
const BinarySent = "\x00binary"

type sessionKey struct{}

func withSession(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, sessionKey{}, id)
}

// SessionOf returns the session id a command runs in.
func SessionOf(ctx context.Context) string {
	s, _ := ctx.Value(sessionKey{}).(string)
	return s
}
