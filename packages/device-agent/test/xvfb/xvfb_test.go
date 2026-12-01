//go:build xvfb

// End-to-end test of the Linux X11 device agent inside a Docker container
// (Xvfb + openbox + mousepad), driven by the simulated daemon on the host's
// loopback through host.docker.internal. Covers A45.1–A45.4 on X11.
//
//	docker build -t jagentdesk-devdesktop-xvfb:test test/xvfb
//	go test -tags xvfb -run XvfbAgent -v -timeout 20m ./test/xvfb/
package xvfb

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/simdaemon"
	"jagentdesk/device-agent/internal/wire"
)

const (
	image = "jagentdesk-devdesktop-xvfb:test"
	home  = "/home/owner/.config/jagentdesk-device-agent"
	agent = "/opt/agent/jagentdesk-device-agent"
)

var evidence = os.Getenv("XVFB_EVIDENCE_DIR") // screenshots + logs for the report

type box struct {
	t    *testing.T
	name string
}

func (b *box) exec(args ...string) (string, error) {
	cmd := exec.Command("docker", append([]string{"exec", b.name}, args...)...)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func (b *box) agent(args ...string) (string, error) {
	return b.exec(append([]string{agent, "--home", home}, args...)...)
}

func (b *box) must(args ...string) string {
	b.t.Helper()
	out, err := b.exec(args...)
	if err != nil {
		b.t.Fatalf("%v: %v\n%s", args, err, out)
	}
	return out
}

func save(name string, data []byte) {
	if evidence != "" {
		_ = os.MkdirAll(evidence, 0o755)
		_ = os.WriteFile(filepath.Join(evidence, name), data, 0o644)
	}
}

func start(t *testing.T) (*box, *simdaemon.Daemon, string) {
	t.Helper()
	return startWith(t)
}

// startWith runs the container with extra environment for session.sh (XVFB_SCREEN, XVFB_MONITORS).
func startWith(t *testing.T, extraEnv ...string) (*box, *simdaemon.Daemon, string) {
	t.Helper()
	binDir := t.TempDir()
	build := exec.Command("go", "build", "-tags", "notray", "-o", filepath.Join(binDir, "jagentdesk-device-agent"), "./cmd/jagentdesk-device-agent")
	build.Dir = "../.."
	build.Env = append(os.Environ(), "GOOS=linux", "GOARCH="+runtime.GOARCH, "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	d, err := simdaemon.New()
	if err != nil {
		t.Fatal(err)
	}
	addr, err := d.Listen("127.0.0.1:0") // loopback only; Docker Desktop forwards host.docker.internal here
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	port := addr[strings.LastIndex(addr, ":")+1:]
	name := "jad-devdesktop-xvfb-" + fmt.Sprint(time.Now().UnixNano()%1_000_000)
	// The agent is the X session's own process (session.sh starts Xvfb, the
	// session D-Bus with AT-SPI and openbox, then execs it), so it inherits
	// DISPLAY and DBUS_SESSION_BUS_ADDRESS exactly like a login session.
	script := "mkdir -p " + home + " && " +
		agent + " --home " + home + " settings --name 'Xvfb desktop' --mode ask --shell on --files on --folder /home/owner --auto-update off >/dev/null && " +
		"exec " + agent + " --home " + home + " run --headless --backend x11 >/tmp/agent.out 2>&1"
	args := []string{"run", "-d", "--rm", "--name", name, "--add-host", "host.docker.internal:host-gateway",
		"-v", binDir + ":/opt/agent:ro"}
	for _, e := range extraEnv {
		args = append(args, "-e", e)
	}
	args = append(args, image, "/usr/local/bin/session.sh", "sh", "-c", script)
	run := exec.Command("docker", args...)
	if out, err := run.CombinedOutput(); err != nil {
		t.Fatalf("docker run: %v\n%s", err, out)
	}
	b := &box{t: t, name: name}
	t.Cleanup(func() {
		if evidence != "" {
			if out, err := exec.Command("docker", "exec", name, "cat", home+"/agent.log").CombinedOutput(); err == nil {
				save("agent.log", out)
			}
			if out, err := exec.Command("docker", "exec", name, "cat", home+"/activity.jsonl").CombinedOutput(); err == nil {
				save("device-activity.jsonl", out)
			}
		}
		_ = exec.Command("docker", "rm", "-f", name).Run()
	})
	for i := 0; i < 100; i++ {
		if _, err := b.agent("status"); err == nil {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	env := b.must("sh", "-c", "tr '\\0' '\\n' < /proc/$(pgrep -f 'jagentdesk-device-agent --home' | head -1)/environ | grep -E '^(DISPLAY|DBUS_SESSION_BUS_ADDRESS)=' | cut -d= -f1 | sort | tr '\\n' ' '")
	if !strings.Contains(env, "DBUS_SESSION_BUS_ADDRESS") || !strings.Contains(env, "DISPLAY") {
		t.Fatalf("agent session env: %q", env)
	}
	return b, d, "host.docker.internal:" + port
}

func TestXvfbAgent(t *testing.T) {
	b, d, endpoint := start(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()

	// ---- A45.1: pair with the 6-digit code, Online, no listener beyond loopback.
	link := d.Offer(endpoint)
	out, err := b.agent("pair", "--link", link, "--yes")
	if err != nil {
		t.Fatalf("pair: %v\n%s", err, out)
	}
	code := regexp.MustCompile(`Code: (\d{6})`).FindStringSubmatch(out)
	if code == nil || code[1] != d.LastSAS {
		t.Fatalf("device showed %v, host computed %s\n%s", code, d.LastSAS, out)
	}
	t.Logf("A45.1 pairing: device code %s == host code %s", code[1], d.LastSAS)
	dc, err := d.WaitConn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var st struct {
		Connection struct{ Phase string } `json:"connection"`
	}
	for i := 0; i < 50; i++ {
		raw, _ := b.agent("status")
		_ = json.Unmarshal([]byte(raw), &st)
		if st.Connection.Phase == "online" {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if st.Connection.Phase != "online" {
		t.Fatalf("agent status %q", st.Connection.Phase)
	}
	listeners := b.must("sh", "-c", "cat /proc/net/tcp /proc/net/tcp6 | awk 'NR>1 && $4==\"0A\" {print $2}'")
	for _, l := range strings.Fields(listeners) {
		hexIP := l[:strings.Index(l, ":")]
		if hexIP != "0100007F" && hexIP != "00000000000000000000000001000000" {
			t.Fatalf("non-loopback listener %s", l)
		}
	}
	if strings.Contains(b.must("sh", "-c", "ps -eo comm"), "tailscale") {
		t.Fatal("tailscale running")
	}
	t.Logf("A45.1 online; hello screen %dx%d caps %v; listeners (loopback only): %s", dc.Hello.Screen.Width, dc.Hello.Screen.Height, dc.Hello.Capabilities, strings.Join(strings.Fields(listeners), " "))

	// ---- A45.4 part 1: Ask me each time → dialog on the device; decline → no screenshot.
	type sres struct {
		id   string
		resp wire.SessionResponse
		err  error
	}
	ask := func() chan sres {
		ch := make(chan sres, 1)
		go func() {
			id, r, err := dc.OpenSession(ctx, []string{"screen", "input", "files", "shell"}, 2*time.Minute)
			ch <- sres{id, r, err}
		}()
		return ch
	}
	pendingID := func() string {
		for i := 0; i < 100; i++ {
			raw, _ := b.agent("consent", "list")
			var list []struct{ SessionID string }
			_ = json.Unmarshal([]byte(raw), &list)
			if len(list) > 0 {
				return list[0].SessionID
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatal("no pending consent on the device")
		return ""
	}
	ch := ask()
	id := pendingID()
	// The native dialog is on the device's screen.
	win := ""
	for i := 0; i < 50 && !strings.Contains(win, "allow remote control"); i++ {
		time.Sleep(100 * time.Millisecond)
		win = b.must("sh", "-c", "DISPLAY=:99 xdotool search --name 'allow remote control' getwindowname %@ 2>/dev/null || true")
	}
	if !strings.Contains(win, "allow remote control") {
		t.Fatalf("consent dialog not shown on the device: %q\n%s", win, b.must("sh", "-c", "tail -5 /tmp/agent.out; ps -eo args | grep -i zenity || true"))
	}
	t.Logf("A45.4 consent dialog on the device: %q", strings.TrimSpace(win))
	b.must(agent, "--home", home, "consent", "deny", id)
	r := <-ch
	if r.err != nil || r.resp.Granted || r.resp.Reason != "declined" {
		t.Fatalf("decline: %+v %v", r.resp, r.err)
	}
	shot, _ := dc.Request(ctx, r.id, "device.screenshot.request", map[string]any{"maxEdge": 1280, "quality": 70})
	if shot.Error == nil || shot.Error.Code != wire.ErrNoSession || shot.Binary != nil {
		t.Fatalf("screenshot after decline: %+v", shot)
	}
	t.Logf("A45.4 decline: session.response granted=false reason=%s; screenshot → %s, no image", r.resp.Reason, shot.Error.Code)

	// Allow.
	ch = ask()
	id = pendingID()
	b.must(agent, "--home", home, "consent", "allow", id)
	r = <-ch
	if r.err != nil || !r.resp.Granted {
		t.Fatalf("allow: %+v %v", r.resp, r.err)
	}
	sid := r.id

	// ---- A45.2: screenshot, open the editor, click, type, save, pull.
	screenshot := func(name string) simdaemon.Reply {
		s, err := dc.Request(ctx, sid, "device.screenshot.request", map[string]any{"maxEdge": 1280, "quality": 70})
		if err != nil || s.Error != nil {
			t.Fatalf("screenshot: %v %v", err, s.Error)
		}
		if _, err := jpeg.Decode(bytes.NewReader(s.Binary)); err != nil {
			t.Fatalf("screenshot is not a JPEG: %v", err)
		}
		save(name, s.Binary)
		return s
	}
	s0 := screenshot("01-desktop.jpg")
	t.Logf("screenshot %vx%v (source %vx%v)", s0.Payload["width"], s0.Payload["height"], s0.Payload["sourceWidth"], s0.Payload["sourceHeight"])
	req := func(typ string, p map[string]any) simdaemon.Reply {
		t.Helper()
		rep, err := dc.Request(ctx, sid, typ, p)
		if err != nil || rep.Error != nil {
			t.Fatalf("%s: %v %+v", typ, err, rep.Error)
		}
		return rep
	}
	req("device.open.request", map[string]any{"app": "mousepad"})
	var editor *wire.UINode
	for i := 0; i < 60 && editor == nil; i++ {
		time.Sleep(500 * time.Millisecond)
		tree, err := dc.Request(ctx, sid, "device.ui_tree.request", map[string]any{"maxNodes": 2000})
		if err != nil || tree.Error != nil {
			continue
		}
		raw, _ := json.Marshal(tree.Payload["nodes"])
		var nodes []wire.UINode
		_ = json.Unmarshal(raw, &nodes)
		for i := range nodes {
			if nodes[i].Role == "text" && nodes[i].App != "" && strings.Contains(strings.ToLower(nodes[i].App), "mousepad") && nodes[i].Bounds.Width > 100 {
				editor = &nodes[i]
				break
			}
		}
		if editor != nil {
			save("02-ui-tree.json", raw)
		}
	}
	screenshot("02-editor-open.jpg")
	var cx, cy float64
	if editor != nil {
		cx, cy = editor.Bounds.X+editor.Bounds.Width/2, editor.Bounds.Y+editor.Bounds.Height/3
		t.Logf("A45.2 ui_tree: mousepad text view at %+v", editor.Bounds)
	} else {
		t.Log("A45.2 ui_tree: no text view found in AT-SPI; clicking the screen centre")
		cx, cy = 800, 500
	}
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": cx, "y": cy, "button": "left", "count": 1}})
	line := "Xin chào từ JAgentDesk — dòng thử nghiệm ữ ỹ 123"
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "type", "text": line}})
	time.Sleep(500 * time.Millisecond)
	screenshot("03-typed.jpg")
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "key", "keys": []string{"ctrl+s"}}})
	time.Sleep(1500 * time.Millisecond)
	screenshot("04-save-dialog.jpg")
	// GTK's save dialog takes a full path in the name field.
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "key", "keys": []string{"ctrl+a"}}})
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "type", "text": "/home/owner/note.txt"}})
	time.Sleep(300 * time.Millisecond)
	// Like device_tap_element("Save"): find the button in the UI tree and click its centre.
	tree := req("device.ui_tree.request", map[string]any{"filter": "Save", "maxNodes": 500})
	raw, _ := json.Marshal(tree.Payload["nodes"])
	var saveNodes []wire.UINode
	_ = json.Unmarshal(raw, &saveNodes)
	var saveBtn *wire.UINode
	for i := range saveNodes {
		if saveNodes[i].Role == "push_button" && saveNodes[i].Label == "Save" {
			saveBtn = &saveNodes[i]
		}
	}
	if saveBtn == nil {
		save("04-save-tree.json", raw)
		t.Fatal("no Save button in the UI tree")
	}
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": saveBtn.Bounds.X + saveBtn.Bounds.Width/2, "y": saveBtn.Bounds.Y + saveBtn.Bounds.Height/2, "button": "left", "count": 1}})
	t.Logf("A45.2 clicked Save at %+v (from ui_tree)", saveBtn.Bounds)
	time.Sleep(1500 * time.Millisecond)
	screenshot("05-saved.jpg")
	got, _, err := dc.Pull(ctx, sid, "pull-note", "/home/owner/note.txt", nil)
	if err != nil {
		t.Fatalf("pull: %v", err)
	}
	if strings.TrimRight(string(got), "\n") != line {
		t.Fatalf("pulled %q, typed %q", got, line)
	}
	save("note.txt", got)
	t.Logf("A45.2 pulled /home/owner/note.txt (%d bytes) == typed line", len(got))

	// ---- A45.3: 200 MB push with two forced disconnects, then pull it back.
	data := make([]byte, 200<<20)
	_, _ = rand.Read(data)
	sum := sha256.Sum256(data)
	cuts, sent := 0, int64(0)
	startPush := time.Now()
	conn := dc
	for attempt := 0; attempt < 10; attempt++ {
		cutAt := int64(-1)
		if cuts < 2 {
			cutAt = int64(len(data)) * int64(cuts+1) / 3
		}
		c := conn
		n, err := c.Push(ctx, sid, "push-200mb", "/home/owner/big.bin", data, func(acked int64) {
			if cutAt >= 0 && acked >= cutAt {
				cutAt = -1
				cuts++
				t.Logf("A45.3 cut #%d at %d MiB", cuts, acked>>20)
				c.Kill()
			}
		})
		sent += n
		if err == nil {
			break
		}
		if conn, err = d.WaitConn(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if cuts != 2 {
		t.Fatalf("cuts %d", cuts)
	}
	remote := strings.Fields(b.must("sha256sum", "/home/owner/big.bin"))[0]
	if remote != hex.EncodeToString(sum[:]) {
		t.Fatalf("device sha256 %s != %s", remote, hex.EncodeToString(sum[:]))
	}
	t.Logf("A45.3 push 200 MiB in %v with %d cuts; %d MiB acknowledged over all attempts; device sha256 matches", time.Since(startPush).Round(time.Millisecond), cuts, sent>>20)
	dc = conn
	// Download side with a cut.
	var have []byte
	for attempt := 0; attempt < 5; attempt++ {
		c := dc
		if attempt == 0 {
			go func() {
				time.Sleep(700 * time.Millisecond)
				c.Kill()
			}()
		}
		have, _, err = c.Pull(ctx, sid, "pull-200mb", "/home/owner/big.bin", have)
		if err == nil {
			break
		}
		t.Logf("A45.3 pull interrupted at %d MiB: %v", len(have)>>20, err)
		if dc, err = d.WaitConn(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if !bytes.Equal(have, data) {
		t.Fatal("pulled 200 MiB differs")
	}
	t.Log("A45.3 pull 200 MiB resumed after a cut; content matches")

	// ---- A45.4 part 2: Stop on the device → next operation refused within 1 s.
	req("device.input.request", map[string]any{"action": map[string]any{"kind": "move", "x": 10, "y": 10}})
	t0 := time.Now()
	b.must(agent, "--home", home, "stop")
	rep, err := dc.Request(ctx, sid, "device.input.request", map[string]any{"action": map[string]any{"kind": "click", "x": 10, "y": 10, "button": "left", "count": 1}})
	elapsed := time.Since(t0)
	if err != nil || rep.Error == nil || rep.Error.Code != wire.ErrNoSession || elapsed > time.Second {
		t.Fatalf("after Stop: %+v %v in %v", rep.Error, err, elapsed)
	}
	t.Logf("A45.4 Stop: next click refused with %s %v after the owner's stop (incl. docker exec)", rep.Error.Code, elapsed.Round(time.Millisecond))
	act := b.must("cat", home+"/activity.jsonl")
	for _, secret := range []string{line, "Xin chào"} {
		if strings.Contains(act, secret) {
			t.Fatal("activity log contains typed text")
		}
	}
}
