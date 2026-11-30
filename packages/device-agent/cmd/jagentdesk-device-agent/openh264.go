package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/conn"
	"jagentdesk/device-agent/internal/dialog"
	"jagentdesk/device-agent/internal/openh264"
	"jagentdesk/device-agent/internal/owner"
	"jagentdesk/device-agent/internal/tray"
	"jagentdesk/device-agent/internal/video"
)

// OpenH264 on Linux (ADR-0077): the owner turns H.264 on from the tray or with
// `openh264 enable`, the agent downloads Cisco's pinned binary, and the live view offers H.264
// from the next start without a restart. Other OSes use their own encoder: nothing here runs.

// startOpenH264 sets up the switch for a running agent; nil off Linux.
func startOpenH264(home string, local *agent.Local, client *conn.Client, tr *tray.Tray, log *slog.Logger) *openh264.Manager {
	if runtime.GOOS != "linux" {
		return nil
	}
	m := openh264.New(home)
	m.Apply = video.SetOpenH264
	m.Library = video.OpenH264Library
	m.OnToggle = func(on bool) {
		log.Info("OpenH264 turned "+map[bool]string{true: "on", false: "off"}[on], "library", video.OpenH264Library())
		if !on {
			if n := local.MoveVideoToJPEG(); n > 0 {
				log.Info("live view: H.264 streams moved to JPEG", "streams", n)
			}
		}
		// The daemon learns the encoder list; its next live.start negotiates with it.
		client.SendUpdate()
	}
	m.OnStatus = tr.RefreshCodec
	m.Start()
	return m
}

// codecMenu is the tray's OpenH264 entry.
type codecMenu struct {
	m       *openh264.Manager
	log     *slog.Logger
	asking  atomic.Bool
	problem atomic.Value // string: a tray-only failure (no dialog tool)
}

func (c *codecMenu) State() tray.CodecState {
	st := c.m.Status()
	title := openh264.MenuTitle
	if st.Downloading {
		title += fmt.Sprintf(" — downloading %d %%", st.Progress)
	}
	problem := st.Error
	if p, _ := c.problem.Load().(string); p != "" && problem == "" {
		problem = p
	}
	return tray.CodecState{Title: title, Checked: st.Enabled, Attribution: openh264.Attribution, Problem: problem,
		CanRemove: st.Installed && !st.Downloading, Busy: st.Downloading,
		RemoveTitle: openh264.RemoveTitle, LicensesTitle: openh264.LicensesTitle}
}

func (c *codecMenu) Toggle() {
	if !c.asking.CompareAndSwap(false, true) {
		return
	}
	defer c.asking.Store(false)
	c.problem.Store("")
	st := c.m.Status()
	if st.Downloading {
		return
	}
	if st.Enabled {
		if err := c.m.Disable(); err != nil {
			c.log.Warn("OpenH264: turning off failed", "err", err)
		}
		return
	}
	consented := false
	if c.m.NeedsDownload() {
		ok, err := dialog.Confirm(context.Background(), openh264.MenuTitle, openh264.Notice(), openh264.ConsentAccept, openh264.ConsentDecline)
		if err != nil {
			c.problem.Store("No dialog tool: run jagentdesk-device-agent openh264 enable")
			c.log.Warn("OpenH264: cannot ask the owner", "err", err)
			c.m.OnStatus()
			return
		}
		if !ok {
			return
		}
		consented = true
	}
	if err := c.m.EnableAsync(consented); err != nil {
		c.log.Warn("OpenH264: turning on failed", "err", err)
	}
	c.m.OnStatus()
}

func (c *codecMenu) Remove() {
	if err := c.m.Remove(); err != nil {
		c.log.Warn("OpenH264: remove failed", "err", err)
	}
}

func (c *codecMenu) Licenses() {
	if err := dialog.ShowText(context.Background(), openh264.LicensesTitle, openh264.Licenses()); err != nil {
		c.log.Warn("OpenH264: cannot show the licenses", "err", err)
	}
}

// ---------------------------------------------------------------- CLI

func licensesCmd() error {
	if runtime.GOOS != "linux" {
		fmt.Println("JAgentDesk Device Agent uses this operating system's own H.264 encoder; it downloads no third-party codec here.")
		return nil
	}
	fmt.Print(openh264.Licenses())
	return nil
}

// errUsage exits with status 2.
type errUsage struct{ msg string }

func (e errUsage) Error() string { return e.msg }

// openH264Cmd: `openh264 enable|disable|status|remove [--yes]`. With the agent running it goes
// through the loopback owner API (the agent loads or drops the codec at once); without it, it
// changes the files and the agent picks the choice up when it starts.
func openH264Cmd(home string, args []string) error {
	if runtime.GOOS != "linux" {
		return errors.New("OpenH264 is only used on Linux; this OS has its own H.264 encoder")
	}
	if len(args) == 0 {
		return errUsage{"usage: openh264 enable|disable|status|remove [--yes]"}
	}
	action := args[0]
	fs := flag.NewFlagSet("openh264 "+action, flag.ContinueOnError)
	yes := fs.Bool("yes", false, "accept the download from Cisco without asking (required without a terminal)")
	if err := fs.Parse(args[1:]); err != nil {
		return errUsage{err.Error()}
	}
	// The running agent when it answers; otherwise the files, which the agent reads at start.
	var c openH264Client = agentOpenH264{home: home}
	if _, err := c.status(); err != nil {
		c = newFileOpenH264(home)
	}
	return runOpenH264(c, action, *yes, os.Stdin, os.Stdout, stdinIsTTY())
}

func stdinIsTTY() bool {
	fi, err := os.Stdin.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

// openH264Client is the running agent or the files, behind one interface.
type openH264Client interface {
	status() (openh264.Status, error)
	needsDownload() (bool, error)
	enable(consent bool) error
	disable() error
	remove() error
}

func runOpenH264(c openH264Client, action string, yes bool, in io.Reader, out io.Writer, tty bool) error {
	switch action {
	case "status":
		st, err := c.status()
		if err != nil {
			return err
		}
		printOpenH264Status(out, st)
		return nil
	case "disable":
		if err := c.disable(); err != nil {
			return err
		}
	case "remove":
		if err := c.remove(); err != nil {
			return err
		}
	case "enable":
		fmt.Fprintln(out, openh264.Notice())
		need, err := c.needsDownload()
		if err != nil {
			return err
		}
		consent := yes
		if need && !yes {
			if !tty {
				return errUsage{"no terminal to ask: run again with --yes to download OpenH264 from Cisco"}
			}
			fmt.Fprintf(out, "%s? [y/N] ", openh264.ConsentAccept)
			line, _ := bufio.NewReader(in).ReadString('\n')
			if a := strings.ToLower(strings.TrimSpace(line)); a != "y" && a != "yes" {
				fmt.Fprintln(out, openh264.ConsentDecline+".")
				return nil
			}
			consent = true
		}
		if err := c.enable(consent); err != nil {
			return err
		}
	default:
		return errUsage{"usage: openh264 enable|disable|status|remove [--yes]"}
	}
	st, err := c.status()
	if err != nil {
		return err
	}
	printOpenH264Status(out, st)
	if action == "enable" && !st.Enabled {
		return errors.New("OpenH264 is not on")
	}
	return nil
}

func printOpenH264Status(out io.Writer, st openh264.Status) {
	state := "off"
	if st.Enabled {
		state = "on"
	}
	if st.Choice == "" && !st.Enabled {
		state = "off (never turned on)"
	}
	fmt.Fprintf(out, "%s: %s\n", openh264.MenuTitle, state)
	if st.Installed {
		fmt.Fprintf(out, "Downloaded: Cisco OpenH264 %s (%s) at %s\n", st.Version, st.Arch, st.Path)
	} else {
		fmt.Fprintf(out, "Downloaded: no (pinned: Cisco OpenH264 %s, %s)\n", st.Version, st.Arch)
	}
	if st.Library != "" {
		fmt.Fprintf(out, "In use: %s\n", st.Library)
	}
	if st.Error != "" {
		fmt.Fprintf(out, "Last error: %s\n", st.Error)
	}
	fmt.Fprintln(out, openh264.Attribution)
}

// agentOpenH264 talks to the running agent.
type agentOpenH264 struct{ home string }

func (a agentOpenH264) status() (openh264.Status, error) {
	var st openh264.Status
	err := owner.Call(a.home, "GET", "/api/openh264", nil, &st)
	return st, err
}

func (a agentOpenH264) needsDownload() (bool, error) {
	st, err := a.status()
	return !st.Installed, err
}

func (a agentOpenH264) post(action string, consent bool) error {
	return owner.Call(a.home, "POST", "/api/openh264", map[string]any{"action": action, "consent": consent}, nil)
}

// enable starts the download in the agent and follows it until it ends (the agent's own 60 s
// timeout bounds it).
func (a agentOpenH264) enable(consent bool) error {
	if err := a.post("enable", consent); err != nil {
		return err
	}
	last := -1
	for deadline := time.Now().Add(openh264.Timeout + 15*time.Second); time.Now().Before(deadline); time.Sleep(250 * time.Millisecond) {
		st, err := a.status()
		if err != nil {
			return err
		}
		if st.Downloading {
			if st.Progress/10 != last {
				last = st.Progress / 10
				fmt.Fprintf(os.Stderr, "Downloading from %s: %d %%\n", openh264.Host, st.Progress)
			}
			continue
		}
		if st.Error != "" {
			return errors.New(st.Error)
		}
		return nil
	}
	return errors.New("the download did not finish in time")
}

func (a agentOpenH264) disable() error { return a.post("disable", false) }
func (a agentOpenH264) remove() error  { return a.post("remove", false) }

// fileOpenH264 works on the files while the agent is not running.
type fileOpenH264 struct{ m *openh264.Manager }

func newFileOpenH264(home string) fileOpenH264 {
	m := openh264.New(home)
	m.Apply = func(bool, string) {}
	m.Start()
	return fileOpenH264{m}
}

func (f fileOpenH264) status() (openh264.Status, error) {
	st := f.m.Status()
	if !st.Supported {
		return st, openh264.ErrUnsupported
	}
	// Without the agent nothing is loaded; "on" is the owner's choice.
	st.Enabled = st.Choice == "on"
	return st, nil
}
func (f fileOpenH264) needsDownload() (bool, error) { return f.m.NeedsDownload(), nil }
func (f fileOpenH264) enable(consent bool) error {
	return f.m.Enable(context.Background(), consent)
}
func (f fileOpenH264) disable() error { return f.m.Disable() }
func (f fileOpenH264) remove() error  { return f.m.Remove() }
