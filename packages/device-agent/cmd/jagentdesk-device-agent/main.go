// Command jagentdesk-device-agent lets a JAgentDesk host (and its AI agents)
// see and control this computer through the encrypted relay, with the
// owner's consent. See docs/remote-devices-protocol.md.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/audit"
	"jagentdesk/device-agent/internal/backend"
	"jagentdesk/device-agent/internal/conn"
	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/dialog"
	"jagentdesk/device-agent/internal/files"
	"jagentdesk/device-agent/internal/ioshost"
	"jagentdesk/device-agent/internal/owner"
	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/relay"
	"jagentdesk/device-agent/internal/service"
	"jagentdesk/device-agent/internal/shell"
	"jagentdesk/device-agent/internal/state"
	"jagentdesk/device-agent/internal/sysinfo"
	"jagentdesk/device-agent/internal/tray"
	"jagentdesk/device-agent/internal/update"
	"jagentdesk/device-agent/internal/video"
	"jagentdesk/device-agent/internal/wire"
)

// DefaultRelay is the hosted relay (docs/relay.md); setup codes resolve there.
const DefaultRelay = "desk-relay.jagents.workers.dev"

func usage() {
	fmt.Fprint(os.Stderr, `JAgentDesk Device Agent `+sysinfo.Version+`

Usage: jagentdesk-device-agent [--home DIR] <command> [flags]

  run                 start the agent (default); --headless for no tray
  pair                pair with a host: --link 'jagentdesk://device-pair#…' or --code ABCD-EFGH [--relay host]
  status              connection, settings and active sessions
  stop                end every remote-control session now
  pause | resume      refuse / allow remote control
  consent list | allow <sessionId> | deny <sessionId>
  settings            show settings; change with --name, --mode ask|unattended,
                      --shell on|off, --files on|off, --folder PATH (repeatable), --auto-update on|off,
                      --ios-host on|off (macOS/Linux: host for an iPhone/iPad plugged in by cable)
  activity [--limit N]
  unpair              forget the host
  install | uninstall start automatically at login (per-user service)
  permissions         macOS: show Screen Recording / Accessibility status
  diag [--tree] [--filter TEXT] [--backend x11|wayland]   check capture, input and the UI tree locally
  openh264 enable|disable|status|remove [--yes]
                      Linux: H.264 video with Cisco's OpenH264 (enable downloads it; --yes without a terminal)
  licenses            third-party licenses (Cisco's OpenH264 terms on Linux)
  version
`)
}

func main() {
	args := os.Args[1:]
	home := state.DefaultDir()
	if len(args) >= 2 && args[0] == "--home" {
		home, args = args[1], args[2:]
	} else if len(args) >= 1 && strings.HasPrefix(args[0], "--home=") {
		home, args = strings.TrimPrefix(args[0], "--home="), args[1:]
	}
	if !filepath.IsAbs(home) {
		fmt.Fprintln(os.Stderr, "--home must be an absolute path")
		os.Exit(2)
	}
	cmd := "run"
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	var err error
	switch cmd {
	case "run":
		err = runAgent(home, args)
	case "pair":
		err = pairCmd(home, args)
	case "status":
		err = printJSON(home, "GET", "/api/status", nil)
	case "stop":
		err = owner.Call(home, "POST", "/api/stop", nil, nil)
	case "pause":
		err = owner.Call(home, "POST", "/api/pause", nil, nil)
	case "resume":
		err = owner.Call(home, "POST", "/api/resume", nil, nil)
	case "consent":
		err = consentCmd(home, args)
	case "settings":
		err = settingsCmd(home, args)
	case "activity":
		fs := flag.NewFlagSet("activity", flag.ExitOnError)
		limit := fs.Int("limit", 50, "entries")
		_ = fs.Parse(args)
		err = printJSON(home, "GET", fmt.Sprintf("/api/activity?limit=%d", *limit), nil)
	case "unpair":
		err = owner.Call(home, "POST", "/api/unpair", nil, nil)
	case "install":
		err = service.Install(home)
	case "uninstall":
		err = service.Uninstall()
	case "service":
		err = service.RunService()
	case "permissions":
		b, berr := backend.Open(backend.Options{})
		if berr != nil {
			err = berr
			break
		}
		if b.Permissions != nil {
			out, _ := json.MarshalIndent(b.Permissions(), "", "  ")
			fmt.Println(string(out))
		} else {
			fmt.Println("[]")
		}
	case "diag":
		err = diagCmd(args)
	case "openh264":
		err = openH264Cmd(home, args)
	case "licenses":
		err = licensesCmd()
	case "version", "--version", "-v":
		fmt.Println("jagentdesk-device-agent", sysinfo.Version)
	case "help", "-h", "--help":
		usage()
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		var usageErr errUsage
		if errors.As(err, &usageErr) {
			os.Exit(2)
		}
		os.Exit(1)
	}
}

func printJSON(home, method, path string, body any) error {
	var out any
	if err := owner.Call(home, method, path, body, &out); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(out, "", "  ")
	fmt.Println(string(b))
	return nil
}

func consentCmd(home string, args []string) error {
	if len(args) == 0 || args[0] == "list" {
		var st struct {
			Consents []owner.Pending `json:"consents"`
		}
		if err := owner.Call(home, "GET", "/api/status", nil, &st); err != nil {
			return err
		}
		b, _ := json.MarshalIndent(st.Consents, "", "  ")
		fmt.Println(string(b))
		return nil
	}
	if len(args) != 2 || (args[0] != "allow" && args[0] != "deny") {
		return errors.New("usage: consent list | allow <sessionId> | deny <sessionId>")
	}
	return owner.Call(home, "POST", "/api/consents/"+args[1], map[string]bool{"allow": args[0] == "allow"}, nil)
}

type multi []string

func (m *multi) String() string     { return strings.Join(*m, ",") }
func (m *multi) Set(s string) error { *m = append(*m, s); return nil }

func onOff(s string) (bool, error) {
	switch s {
	case "on", "true", "yes":
		return true, nil
	case "off", "false", "no":
		return false, nil
	}
	return false, fmt.Errorf("use on or off, not %q", s)
}

func settingsCmd(home string, args []string) error {
	fs := flag.NewFlagSet("settings", flag.ExitOnError)
	name := fs.String("name", "", "device name")
	mode := fs.String("mode", "", "ask | unattended")
	sh := fs.String("shell", "", "on | off")
	fl := fs.String("files", "", "on | off")
	au := fs.String("auto-update", "", "on | off")
	cb := fs.String("clipboard", "", "on | off (share the clipboard with the host)")
	iosHost := fs.String("ios-host", "", "on | off (iPhone/iPad host mode, macOS/Linux)")
	var folders multi
	fs.Var(&folders, "folder", "allowed folder (repeatable)")
	_ = fs.Parse(args)
	var st state.Settings
	running := owner.Call(home, "GET", "/api/settings", nil, &st) == nil
	var store *state.Store
	if !running {
		var err error
		if store, err = state.Open(home); err != nil {
			return err
		}
		if st, err = store.Settings(); err != nil {
			return err
		}
	}
	changed := false
	if *name != "" {
		st.DeviceName, changed = *name, true
	}
	if *mode != "" {
		if *mode != "ask" && *mode != "unattended" {
			return errors.New("--mode is ask or unattended")
		}
		st.AccessMode, changed = state.AccessMode(*mode), true
	}
	for _, kv := range []struct {
		v   string
		dst *bool
	}{{*sh, &st.AllowShell}, {*fl, &st.AllowFileTransfer}, {*au, &st.AutoUpdate}, {*cb, &st.AllowClipboard}, {*iosHost, &st.IOSHost}} {
		if kv.v != "" {
			b, err := onOff(kv.v)
			if err != nil {
				return err
			}
			*kv.dst, changed = b, true
		}
	}
	if len(folders) > 0 {
		st.FileRoots, changed = folders, true
	}
	if st.IOSHost && *iosHost != "" {
		if err := ioshost.Supported(); err != nil {
			return err
		}
	}
	if changed {
		st.Completed = true
		if running {
			if err := owner.Call(home, "POST", "/api/settings", st, &st); err != nil {
				return err
			}
		} else if err := store.SaveSettings(st); err != nil {
			return err
		}
	}
	b, _ := json.MarshalIndent(st, "", "  ")
	fmt.Println(string(b))
	return nil
}

// ---------------------------------------------------------------- pair

func pairCmd(home string, args []string) error {
	fs := flag.NewFlagSet("pair", flag.ExitOnError)
	link := fs.String("link", "", "pairing link from the app")
	code := fs.String("code", "", "setup code from the app (ABCD-EFGH)")
	relayHost := fs.String("relay", "", "relay to use: host[:port], https://… or http://… for a local relay (default "+DefaultRelay+")")
	yes := fs.Bool("yes", false, "accept the 6-digit code without asking (compare it in the app)")
	_ = fs.Parse(args)
	if *link == "" && *code == "" {
		return errors.New("pass --link or --code")
	}
	if err := owner.Call(home, "POST", "/api/pair", map[string]string{"link": *link, "code": *code, "relay": *relayHost}, nil); err != nil {
		return err
	}
	// Follow the running agent's pairing state.
	in := bufio.NewReader(os.Stdin)
	asked := ""
	for deadline := time.Now().Add(wire.PairingOfferTTLMs * time.Millisecond); time.Now().Before(deadline); time.Sleep(300 * time.Millisecond) {
		var st struct {
			Pairing pairStatus `json:"pairing"`
		}
		if err := owner.Call(home, "GET", "/api/status", nil, &st); err != nil {
			return err
		}
		p := st.Pairing
		switch p.State {
		case "comparing":
			if asked == p.Code {
				continue
			}
			asked = p.Code
			fmt.Printf("Code: %s\nCheck that the JAgentDesk app shows the same code.\n", p.Code)
			accept := *yes
			if !*yes {
				fmt.Print("Do the codes match? [y/N] ")
				line, _ := in.ReadString('\n')
				accept = strings.HasPrefix(strings.ToLower(strings.TrimSpace(line)), "y")
			}
			if err := owner.Call(home, "POST", "/api/pair/answer", map[string]bool{"accept": accept}, nil); err != nil {
				return err
			}
			if accept {
				fmt.Println("Waiting for Approve in the app…")
			}
		case "paired":
			fmt.Printf("Paired with %s.\n", p.HostName)
			return nil
		case "failed":
			return errors.New(p.Error)
		}
	}
	return errors.New("timed out waiting for pairing")
}

type pairStatus struct {
	State    string `json:"state"` // idle | connecting | comparing | waiting | paired | failed
	Code     string `json:"code,omitempty"`
	HostName string `json:"hostName,omitempty"`
	Error    string `json:"error,omitempty"`
}

// pairing coordinates one pairing attempt for the owner API.
type pairing struct {
	ctx    context.Context
	client *conn.Client
	done   chan struct{} // signalled after a successful pairing
	mu     chan struct{}
	st     pairStatus
	answer chan bool
	log    *slog.Logger
}

func newPairing(ctx context.Context, c *conn.Client, log *slog.Logger) *pairing {
	return &pairing{ctx: ctx, client: c, done: make(chan struct{}, 1), mu: make(chan struct{}, 1), st: pairStatus{State: "idle"}, log: log}
}

func (p *pairing) lock()   { p.mu <- struct{}{} }
func (p *pairing) unlock() { <-p.mu }

func (p *pairing) Status() any {
	p.lock()
	defer p.unlock()
	return p.st
}

func (p *pairing) set(s pairStatus) {
	p.lock()
	p.st = s
	p.unlock()
}

func (p *pairing) Compare(ctx context.Context, code, host string) (bool, error) {
	ans := make(chan bool, 1)
	p.lock()
	p.st = pairStatus{State: "comparing", Code: code, HostName: host}
	p.answer = ans
	p.unlock()
	select {
	case ok := <-ans:
		if ok {
			p.set(pairStatus{State: "waiting", HostName: host})
		}
		return ok, nil
	case <-ctx.Done():
		return false, ctx.Err()
	case <-time.After(wire.PairingOfferTTLMs * time.Millisecond):
		return false, errors.New("no answer on this device")
	}
}

func (p *pairing) Answer(accept bool) bool {
	p.lock()
	ans := p.answer
	p.answer = nil
	p.unlock()
	if ans == nil {
		return false
	}
	ans <- accept
	return true
}

func (p *pairing) Start(link, code, relayHost string) error {
	p.lock()
	busy := p.st.State == "connecting" || p.st.State == "comparing" || p.st.State == "waiting"
	if !busy {
		p.st = pairStatus{State: "connecting"}
	}
	p.unlock()
	if busy {
		return errors.New("a pairing is already in progress")
	}
	go func() {
		ctx, cancel := context.WithTimeout(p.ctx, wire.PairingOfferTTLMs*time.Millisecond)
		defer cancel()
		override := relayHost != ""
		ep := ParseRelay(relayHost)
		if link == "" {
			var err error
			if link, err = conn.ResolveSetupCode(ctx, ep, code); err != nil {
				p.set(pairStatus{State: "failed", Error: err.Error()})
				return
			}
		}
		offer, err := wire.ParsePairingLink(link)
		if err != nil {
			p.set(pairStatus{State: "failed", Error: err.Error()})
			return
		}
		if override {
			// The owner's relay setting wins over the address in the offer (a
			// self-hosted relay known here by another name). The daemon key in
			// the offer still pins the encrypted channel.
			offer.Relay.Endpoint = ep.Endpoint
			offer.Relay.UseTLS = &ep.UseTLS
		}
		pr, err := p.client.Pair(ctx, offer, p)
		if err != nil {
			p.log.Warn("pairing failed", "err", err)
			p.set(pairStatus{State: "failed", Error: err.Error()})
			return
		}
		p.set(pairStatus{State: "paired", HostName: pr.HostName})
		select {
		case p.done <- struct{}{}:
		default:
		}
	}()
	return nil
}

// ParseRelay reads the owner's relay setting: "host[:port]" (TLS),
// "https://host[:port]" or "http://host[:port]" (no TLS, local relays).
func ParseRelay(v string) relay.Endpoint {
	v = strings.TrimSuffix(strings.TrimSpace(v), "/")
	switch {
	case v == "":
		return relay.Endpoint{Endpoint: DefaultRelay, UseTLS: true}
	case strings.HasPrefix(v, "http://"):
		return relay.Endpoint{Endpoint: strings.TrimPrefix(v, "http://"), UseTLS: false}
	case strings.HasPrefix(v, "https://"):
		return relay.Endpoint{Endpoint: strings.TrimPrefix(v, "https://"), UseTLS: true}
	}
	return relay.Endpoint{Endpoint: v, UseTLS: true}
}

// ---------------------------------------------------------------- run

type logIndicator struct {
	log  *slog.Logger
	next agent.Indicator
}

func (l logIndicator) SetControlled(active bool, who string) {
	l.log.Info("control", "active", active, "by", who)
	if l.next != nil {
		l.next.SetControlled(active, who)
	}
}

func (l logIndicator) SetConnection(s string) {
	if l.next != nil {
		l.next.SetConnection(s)
	}
}

type helloSource struct {
	ag    *agent.Agent
	local *agent.Local
	fm    *files.Manager
	ios   *ioshost.Manager
}

func (h helloSource) Info() wire.Info { return sysinfo.Info(h.ag.Settings().DeviceName) }
func (h helloSource) Screen(ctx context.Context) *wire.Screen {
	s, err := h.local.Screen(ctx)
	if err != nil {
		return nil
	}
	return s
}
func (h helloSource) Capabilities() []string {
	caps := h.local.Capabilities()
	if h.ios != nil && h.ios.Running() {
		caps = append(caps, "ios_host")
	}
	return caps
}
func (h helloSource) FileRoots() []wire.FileRoot { return h.fm.Roots() }
func (h helloSource) Children() []wire.Child {
	if h.ios == nil {
		return nil
	}
	return h.ios.Children()
}
func (h helloSource) Status() *wire.Status { return nil }
func (h helloSource) Features(ctx context.Context) *wire.Features {
	return h.local.Features(ctx)
}
func (h helloSource) Displays(ctx context.Context) []wire.Display { return h.local.Displays(ctx) }

func runAgent(home string, args []string) error {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	headless := fs.Bool("headless", !tray.Available, "no tray icon")
	backendName := fs.String("backend", "", "x11 | wayland | fake (default: detect)")
	display := fs.String("display", "", "X11 display (default $DISPLAY)")
	noDialog := fs.Bool("no-dialog", false, "answer consent only from the tray/settings page/CLI")
	_ = fs.Parse(args)
	// JAGENTDESK_DEVICE_VIDEO=off: live view in JPEG only (an encoder that misbehaves on this machine).
	video.Disabled = os.Getenv("JAGENTDESK_DEVICE_VIDEO") == "off"

	store, err := state.Open(home)
	if err != nil {
		return err
	}
	detachConsole()
	logf, err := os.OpenFile(filepath.Join(home, "agent.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer logf.Close()
	// JAGENTDESK_DEVICE_LOG_LEVEL=debug traces every daemon request (type, requestId, timings).
	level := slog.LevelInfo
	if os.Getenv("JAGENTDESK_DEVICE_LOG_LEVEL") == "debug" {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewTextHandler(multiWriter{logf, os.Stderr}, &slog.HandlerOptions{Level: level}))
	slog.SetDefault(log)
	agent.LiveLog = log
	if err := lockSingleInstance(home); err != nil {
		return err
	}

	backend.PrepareState(home)
	b, err := backend.Open(backend.Options{Name: *backendName, Display: *display})
	if err != nil {
		return err
	}
	defer func() {
		if b.Close != nil {
			_ = b.Close()
		}
	}()
	settings, err := store.Settings()
	if err != nil {
		return err
	}
	fm, err := files.NewManager(files.RootsFromPaths(settings.FileRoots), filepath.Join(home, "transfers"))
	if err != nil {
		return err
	}
	sm := shell.NewManager()
	defer sm.KillAll()
	ctl := control.New(b)
	local := agent.NewLocal(ctl, fm, sm)
	var d owner.Dialog = dialog.Native{}
	if *noDialog {
		d = nil
	}
	prompter := owner.NewPrompter(d)
	tr := &tray.Tray{}
	var ind agent.Indicator = logIndicator{log: log}
	if !*headless {
		ind = logIndicator{log: log, next: tr}
	}
	ag, err := agent.New(store, audit.Open(home), prompter, ind, local, fm, sm)
	if err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()

	ios := startIOSHost(ctx, home, ag, log)
	src := helloSource{ag: ag, local: local, fm: fm, ios: ios}
	ag.Children = ios.Target
	client := &conn.Client{Store: store, Agent: ag, Source: src, Log: log, OnState: func(s conn.State) {
		ind.SetConnection(connLabel(s))
	}}
	ag.OnPolicyChange(client.SendUpdate)
	// Before the first hello: it decides whether OpenH264 is offered.
	codec := startOpenH264(home, local, client, tr, log)
	ios.OnChange(client.SendUpdate)
	if !*headless {
		ios.OnChange(tr.RefreshIOS)
	}
	pr := newPairing(ctx, client, log)
	srv := &owner.Server{Agent: ag, Client: client, Prompter: prompter, Store: store, Version: sysinfo.Version,
		Permissions: func() any {
			if b.Permissions == nil {
				return nil
			}
			return b.Permissions()
		},
		StartPairing: pr.Start, PairStatus: pr.Status, PairAnswer: pr.Answer, OpenH264: codec, IOSHost: ios,
		Unpair: func() error {
			ag.Stop("owner_stop")
			if err := store.SavePairing(nil); err != nil {
				return err
			}
			client.Reconnect()
			return nil
		}}
	if err := srv.Listen(); err != nil {
		return err
	}
	defer srv.Close()
	log.Info("device agent started", "version", sysinfo.Version, "backend", b.Name, "home", home, "settings", srv.URL()[:strings.Index(srv.URL(), "#")])

	if settings.AutoUpdate {
		go update.Loop(ctx, update.Config{Home: home, Log: log, Allowed: func() bool { return ag.Settings().AutoUpdate && len(ag.ActiveSessions()) == 0 }})
	}
	go func() {
		for ctx.Err() == nil {
			err := client.Run(ctx)
			if ctx.Err() != nil {
				return
			}
			log.Info("not connected to a host", "err", err)
			select {
			case <-pr.done:
			case <-ctx.Done():
				return
			case <-time.After(5 * time.Second):
			}
		}
	}()

	if *headless {
		<-ctx.Done()
		return nil
	}
	// macOS onboarding: with the owner at the screen, ask for missing grants once per start.
	if b.Permissions != nil && b.RequestPermissions != nil {
		for _, p := range b.Permissions() {
			if !p.Granted {
				log.Info("asking the owner for OS permissions", "missing", p.Name)
				b.RequestPermissions()
				go openLocal(srv.URL()) // the settings page lists each grant with where to turn it on
				break
			}
		}
	}
	go func() {
		<-ctx.Done()
		tr.Quit()
	}()
	actions := tray.Actions{
		Stop:         func() { ag.Stop("owner_stop") },
		Pause:        ag.SetPaused,
		OpenSettings: func() { openLocal(srv.URL()) },
		OpenActivity: func() { openLocal(srv.URL()) },
		Quit:         cancel,
	}
	if codec != nil {
		actions.Codec = &codecMenu{m: codec, log: log}
	}
	if ioshost.Supported() == nil {
		actions.IOS = &iosMenu{m: ios, ag: ag, log: log}
	}
	tr.Run(actions, nil)
	cancel()
	return nil
}

func connLabel(s conn.State) string {
	switch s.Phase {
	case "online":
		return "Online — " + s.HostName
	case "connecting":
		return "Connecting…"
	case "unpaired":
		return "Not paired — open Settings to pair"
	case "removed":
		return "Removed in the app — pair again"
	case "disabled":
		return "Remote devices is off on the host"
	case "rejected":
		return "Refused: " + s.Detail
	case "host_disconnected":
		return s.Detail + " — Reconnect in Settings"
	}
	return "Offline — retrying"
}

type multiWriter struct{ a, b *os.File }

func (m multiWriter) Write(p []byte) (int, error) {
	_, _ = m.b.Write(p)
	return m.a.Write(p)
}

// diagCmd checks the local backend without any host: displays, one capture,
// and optionally the accessibility tree.
func diagCmd(args []string) error {
	fs := flag.NewFlagSet("diag", flag.ExitOnError)
	tree := fs.Bool("tree", false, "dump the accessibility tree")
	filter := fs.String("filter", "", "tree filter")
	backendName := fs.String("backend", "", "backend")
	watch := fs.Int("watch", 0, "print the tree's node count every second for N seconds")
	_ = fs.Parse(args)
	b, err := backend.Open(backend.Options{Name: *backendName})
	if err != nil {
		return err
	}
	defer b.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	out := map[string]any{"backend": b.Name}
	if b.Permissions != nil {
		out["permissions"] = b.Permissions()
	}
	if b.Screen != nil {
		ds, err := b.Screen.Displays(ctx)
		out["displays"], out["displaysError"] = ds, errString(err)
		if len(ds) > 0 {
			shot, err := control.New(b).Screenshot(ctx, control.ShotOptions{})
			if err == nil {
				out["capture"] = map[string]any{"width": shot.Width, "height": shot.Height, "jpegBytes": len(shot.JPEG)}
			} else {
				out["captureError"] = err.Error()
			}
		}
	}
	for i := 0; i < *watch && b.A11y != nil; i++ {
		root, err := b.A11y.Tree(ctx, platform.TreeOptions{MaxNodes: 3000})
		n := 0
		var count func(*platform.Node)
		count = func(x *platform.Node) {
			if x == nil {
				return
			}
			n++
			for _, c := range x.Children {
				count(c)
			}
		}
		count(root)
		fmt.Println("nodes", n, errString(err))
		time.Sleep(time.Second)
	}
	if *tree && b.A11y != nil {
		root, err := b.A11y.Tree(ctx, platform.TreeOptions{Filter: *filter, MaxNodes: 3000})
		out["tree"], out["treeError"] = root, errString(err)
	}
	j, _ := json.MarshalIndent(out, "", "  ")
	fmt.Println(string(j))
	return nil
}

func errString(err error) any {
	if err == nil {
		return nil
	}
	return err.Error()
}
