package ioshost

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

// sidecarEnvDrop are variables that make iphone-control use another
// instance, data dir or a remote console instead of the agent's own
// --data-dir/--socket (iphone-control 0.3.3 `--help`).
var sidecarEnvDrop = []string{"IPHONE_CONTROL_INSTANCE", "IPHONE_CONTROL_URL", "IPHONE_CONTROL_CA", "ICTL_DATA_DIR", "ICTL_SOCKET"}

func sidecarEnv() []string {
	env := os.Environ()
	out := env[:0:0]
	for _, kv := range env {
		keep := true
		for _, k := range sidecarEnvDrop {
			if strings.HasPrefix(kv, k+"=") {
				keep = false
			}
		}
		if keep {
			out = append(out, kv)
		}
	}
	return out
}

// sidecarCmd runs iphone-control with the agent's own data dir and socket.
// Cancelling ctx asks it to stop (SIGTERM) so the daemon lets go of its
// device lease; it is killed if it has not exited 5 s later.
func (h *Host) sidecarCmd(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, h.binary(), append(h.globalArgs(), args...)...)
	cmd.Env = sidecarEnv()
	cmd.Cancel = func() error { return terminate(cmd.Process) }
	cmd.WaitDelay = 5 * time.Second
	return cmd
}

// daemonInfo is iphone-control's control-socket answer to {"op":"daemon"}
// (the JSON `iphone-control status` reads). Contract fixtures:
// testdata/fake-iphone-control/contract/socket-daemon-*.json.
type daemonInfo struct {
	Version string `json:"version"`
	State   struct {
		// absent | needs_trust | developer_mode_off | needs_unlock | needs_signing |
		// wda_starting | needs_automation_pin | preparing | ready | claimed_elsewhere | needs_selection
		State     string `json:"state"`
		LastError string `json:"last_error"`
		By        string `json:"by"`
	} `json:"state"`
	Device    *sidecarDevice  `json:"device"`
	Devices   []sidecarDevice `json:"devices"`
	Native    bool            `json:"native"`
	Persisted struct {
		ProfileExpires json.RawMessage `json:"profile_expires"`
	} `json:"persisted"`
}

type sidecarDevice struct {
	UDID           string `json:"udid"`
	Name           string `json:"name"`
	ProductType    string `json:"product_type"`
	ProductVersion string `json:"product_version"`
}

// socketRequest sends one JSON-line request to the daemon's control socket
// and returns its "text" (iphone-control answers {"kind":"text","text":…}
// or {"kind":"error","message":…}).
func socketRequest(ctx context.Context, socket string, req any) (string, error) {
	var d net.Dialer
	c, err := d.DialContext(ctx, "unix", socket)
	if err != nil {
		return "", err
	}
	defer c.Close()
	if dl, ok := ctx.Deadline(); ok {
		_ = c.SetDeadline(dl)
	}
	b, _ := json.Marshal(req)
	if _, err := c.Write(append(b, '\n')); err != nil {
		return "", err
	}
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	if !sc.Scan() {
		if sc.Err() != nil {
			return "", sc.Err()
		}
		return "", errors.New("iphone-control closed the control socket")
	}
	var resp struct {
		Kind    string `json:"kind"`
		Text    string `json:"text"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(sc.Bytes(), &resp); err != nil {
		return "", fmt.Errorf("iphone-control control socket: %w", err)
	}
	if resp.Kind == "error" {
		return "", fmt.Errorf("iphone-control: %s", resp.Message)
	}
	return resp.Text, nil
}

func (h *Host) daemonInfo(ctx context.Context) (*daemonInfo, error) {
	text, err := socketRequest(ctx, h.socket(), map[string]string{"op": "daemon"})
	if err != nil {
		return nil, err
	}
	return parseDaemonInfo(text)
}

func parseDaemonInfo(text string) (*daemonInfo, error) {
	var info daemonInfo
	if err := json.Unmarshal([]byte(text), &info); err != nil {
		return nil, fmt.Errorf("iphone-control daemon status is not JSON: %w", err)
	}
	return &info, nil
}

// profileDaysLeft reads persisted.profile_expires: Unix seconds or
// milliseconds, or an RFC 3339 time. Not seen on a signed phone yet (the
// test iPhone was never signed), so every form is accepted.
func profileDaysLeft(raw json.RawMessage, now time.Time) (int, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return 0, false
	}
	var at time.Time
	var n float64
	var s string
	switch {
	case json.Unmarshal(raw, &n) == nil:
		if n > 1e12 {
			at = time.UnixMilli(int64(n))
		} else {
			at = time.Unix(int64(n), 0)
		}
	case json.Unmarshal(raw, &s) == nil:
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			if v, err2 := strconv.ParseInt(s, 10, 64); err2 == nil {
				t = time.Unix(v, 0)
			} else {
				return 0, false
			}
		}
		at = t
	default:
		return 0, false
	}
	d := at.Sub(now)
	if d < 0 {
		return 0, true
	}
	return int(d.Hours() / 24), true
}

// ResignWarnDays: a ready phone whose WDA signature ends within this many
// days is reported as resign_due ("Re-sign due in {{n}} days").
const ResignWarnDays = 2

// childrenFromDaemon maps the daemon's devices to wire children. Only the
// controlled device has a known state; other connected devices are
// selected on demand by the first command for them.
func childrenFromDaemon(info *daemonInfo, now time.Time) []*child {
	devs := info.Devices
	if len(devs) == 0 && info.Device != nil {
		devs = []sidecarDevice{*info.Device}
	}
	out := make([]*child, 0, len(devs))
	for _, d := range devs {
		if d.UDID == "" {
			continue
		}
		name := d.Name
		if name == "" {
			name = "iPhone"
		}
		form := "phone"
		if strings.HasPrefix(strings.ToLower(d.ProductType), "ipad") {
			form = "tablet"
		}
		c := wire.Child{ChildID: childID(d.UDID), Name: clip(name, 64), Platform: "ios", FormFactor: form,
			OSVersion: clip(d.ProductVersion, 64), Model: clip(d.ProductType, 64), State: "ready",
			Capabilities: []string{"screen", "touch", "a11y_tree", "open", "buttons", "wait_for"}}
		if info.Device != nil && info.Device.UDID == d.UDID {
			c.State, c.StateDetail = childState(info.State.State, d.ProductVersion, info.Native)
			if days, ok := profileDaysLeft(info.Persisted.ProfileExpires, now); ok {
				n := days
				c.ResignDueInDays = &n
				if n <= ResignWarnDays && c.State == "ready" {
					c.State = "resign_due"
				}
			}
		}
		out = append(out, &child{info: c, udid: d.UDID})
	}
	return out
}

// childState maps iphone-control's DeviceState to the wire state plus the
// finer stateDetail newer daemons show. Old daemons only know ready,
// passcode_needed, resign_due and unavailable, so signing_needed travels as
// state "unavailable" + stateDetail "signing_needed".
func childState(s, iosVersion string, native bool) (state, detail string) {
	switch s {
	case "ready", "needs_selection":
		return "ready", ""
	case "needs_unlock":
		return "passcode_needed", ""
	case "needs_signing":
		// iOS 27+ has the CoreDevice HID route: screenshots and taps work unsigned.
		if native || iosMajor(iosVersion) >= 27 {
			return "ready", ""
		}
		return "unavailable", "signing_needed"
	}
	return "unavailable", ""
}

func iosMajor(v string) int {
	n, _ := strconv.Atoi(strings.SplitN(v, ".", 2)[0])
	return n
}

// statusLine is the owner's one-line view of the host (tray, settings page).
func statusLine(info *daemonInfo) string {
	n := len(info.Devices)
	if n == 0 && info.Device == nil {
		return "Running — plug in an iPhone or iPad and tap Trust on it"
	}
	if info.Device == nil {
		return fmt.Sprintf("Running — %d connected", n)
	}
	name := info.Device.Name
	if name == "" {
		name = "iPhone"
	}
	var what string
	switch info.State.State {
	case "ready":
		what = "ready"
	case "needs_signing":
		if st, _ := childState("needs_signing", info.Device.ProductVersion, info.Native); st == "ready" {
			what = "ready (unsigned, iOS 27 or later)"
		} else {
			what = "signing needed — choose Sign in with Apple ID…"
		}
	case "needs_trust":
		what = "tap Trust on the phone"
	case "developer_mode_off":
		what = "turn on Developer Mode (Settings → Privacy & Security)"
	case "needs_unlock":
		what = "passcode needed after reboot — unlock it once"
	case "wda_starting", "preparing":
		what = "starting WebDriverAgent…"
	case "claimed_elsewhere":
		what = "in use by another iphone-control"
	case "absent":
		what = "not connected"
	default:
		what = strings.ReplaceAll(info.State.State, "_", " ")
	}
	return "Running — " + clip(name, 64) + ": " + what
}
