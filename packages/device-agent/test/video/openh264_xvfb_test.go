//go:build xvfb

// A45.17 on a real X server (Xvfb in Docker): the agent starts with NO OpenH264 and streams JPEG;
// `openh264 enable --yes` downloads Cisco's pinned binary from ciscobinary.openh264.org inside the
// container, and the next live.start negotiates H.264 without restarting the agent; `disable`
// moves the running stream to JPEG; a file changed by one byte fails verification and is not
// loaded. Same image as video_xvfb_test.go (VIDEO_XVFB_IMAGE picks another tag).
//
//	docker build -t jagentdesk-videoagent-xvfb:test test/video
//	go test -tags xvfb -run OpenH264 -v -timeout 10m ./test/video/
package video

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/openh264"
	"jagentdesk/device-agent/internal/simdaemon"
)

func testImage() string {
	if v := os.Getenv("VIDEO_XVFB_IMAGE"); v != "" {
		return v
	}
	return image
}

// agentCmd runs the agent CLI in the container without a terminal.
func agentCmd(name string, args ...string) (string, int) {
	cmd := exec.Command("docker", append([]string{"exec", name, agent, "--home", home}, args...)...)
	out, err := cmd.CombinedOutput()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		code = -1
	}
	return string(out), code
}

// encodersOf reads features.videoEncoders' APIs from a device.update.
func encodersOf(msg map[string]any) ([]string, bool) {
	if msg["type"] != "device.update" {
		return nil, false
	}
	f, _ := msg["features"].(map[string]any)
	var apis []string
	if encs, ok := f["videoEncoders"].([]any); ok {
		for _, e := range encs {
			if m, ok := e.(map[string]any); ok {
				apis = append(apis, fmt.Sprint(m["api"]))
			}
		}
	}
	return apis, true
}

func waitUpdate(t *testing.T, dc *simdaemon.DeviceConn, want func([]string) bool) []string {
	t.Helper()
	deadline := time.After(20 * time.Second)
	for {
		select {
		case m := <-dc.Events:
			if apis, ok := encodersOf(m); ok && want(apis) {
				return apis
			}
		case <-deadline:
			t.Fatal("no matching device.update")
		}
	}
}

func TestOpenH264EnableWithoutRestartOnXvfb(t *testing.T) {
	binDir := t.TempDir()
	build := exec.Command("go", "build", "-tags", "notray", "-o", filepath.Join(binDir, "jagentdesk-device-agent"), "./cmd/jagentdesk-device-agent")
	build.Dir = "../.."
	build.Env = append(os.Environ(), "GOOS=linux", "GOARCH="+runtime.GOARCH, "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	b, _ := openh264.For("linux", runtime.GOARCH)
	d, err := simdaemon.New()
	if err != nil {
		t.Fatal(err)
	}
	addr, err := d.Listen("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	endpoint := "host.docker.internal:" + addr[strings.LastIndex(addr, ":")+1:]
	name := fmt.Sprintf("jad-oh264-%d", time.Now().UnixNano()%1_000_000)
	docker(t, "run", "-d", "--rm", "--name", name, "--add-host", "host.docker.internal:host-gateway",
		"-e", "SCREEN=1280x720x24", "-v", binDir+":/opt/agent:ro", testImage(), "/usr/local/bin/session.sh")
	t.Cleanup(func() { _ = exec.Command("docker", "rm", "-f", name).Run() })
	docker(t, "exec", name, "sh", "-c", "mkdir -p "+home+" && "+agent+" --home "+home+
		" settings --name 'Xvfb OpenH264' --mode unattended --shell off --files off --auto-update off >/dev/null")
	docker(t, "exec", "-d", name, "sh", "-c", "exec "+agent+" --home "+home+" run --headless --backend x11 >/tmp/agent.out 2>&1")
	t.Cleanup(func() {
		if t.Failed() {
			out, _ := exec.Command("docker", "exec", name, "cat", "/tmp/agent.out").CombinedOutput()
			t.Logf("agent log:\n%s", out)
		}
	})
	for i := 0; i < 100; i++ {
		if _, code := agentCmd(name, "status"); code == 0 {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	if out, code := agentCmd(name, "pair", "--link", d.Offer(endpoint), "--yes"); code != 0 {
		t.Fatalf("pair: %d\n%s", code, out)
	}
	dc, err := d.WaitConn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if dc.Hello.Features != nil && len(dc.Hello.Features.VideoEncoders) != 0 {
		t.Fatalf("encoders before OpenH264: %+v", dc.Hello.Features.VideoEncoders)
	}
	if out, _ := agentCmd(name, "openh264", "status"); !strings.Contains(out, "off (never turned on)") || !strings.Contains(out, openh264.Attribution) {
		t.Fatalf("status before: %s", out)
	}
	session, resp, err := dc.OpenSession(ctx, []string{"screen", "input"}, time.Minute)
	if err != nil || !resp.Granted {
		t.Fatalf("session: %v %+v", err, resp)
	}
	liveStart := func(id string) string {
		t.Helper()
		r, err := dc.Request(ctx, session, "device.live.start.request", map[string]any{"streamId": id, "maxFps": 30,
			"maxEdge": 1280, "quality": 60, "codec": "h264", "minKbps": 500, "maxKbps": 4000})
		if err != nil || r.Error != nil {
			t.Fatalf("live.start: %v %+v", err, r.Error)
		}
		return fmt.Sprint(r.Payload["codec"])
	}
	liveStop := func(id string) {
		_, _ = dc.Request(ctx, session, "device.live.stop.request", map[string]any{"streamId": id})
	}
	jpegFrame := func(id string) {
		t.Helper()
		deadline := time.After(10 * time.Second)
		for {
			select {
			case f := <-dc.Frames:
				seq := int(f.Payload["seq"].(float64))
				_ = dc.Ack(ctx, fmt.Sprint(f.Payload["streamId"]), seq)
				if f.Payload["streamId"] == id && len(f.Binary) > 2 && f.Binary[0] == 0xff && f.Binary[1] == 0xd8 {
					return
				}
			case <-deadline:
				t.Fatalf("no JPEG frame on %s", id)
			}
		}
	}

	// 1. No encoder: JPEG.
	if c := liveStart("lv1"); c != "jpeg" {
		t.Fatalf("codec without OpenH264: %s", c)
	}
	jpegFrame("lv1")
	liveStop("lv1")

	// 2. No terminal and no --yes: refused, nothing downloaded.
	out, code := agentCmd(name, "openh264", "enable")
	if code != 2 || !strings.Contains(out, "--yes") || !strings.Contains(out, openh264.ConsentQuestion) {
		t.Fatalf("enable without --yes: exit %d\n%s", code, out)
	}

	// 3. enable --yes: the real download from Cisco inside the container, verified, loaded.
	t0 := time.Now()
	out, code = agentCmd(name, "openh264", "enable", "--yes")
	t.Logf("enable --yes (%s): exit %d\n%s", time.Since(t0).Round(time.Millisecond), code, out)
	if code != 0 || !strings.Contains(out, openh264.MenuTitle+": on") || !strings.Contains(out, openh264.Attribution) {
		t.Fatalf("enable: exit %d", code)
	}
	sum := docker(t, "exec", name, "sh", "-c", "sha256sum /home/owner/.local/share/jagentdesk/openh264/"+b.File+"; stat -c '%a %s' /home/owner/.local/share/jagentdesk/openh264/"+b.File)
	t.Logf("installed: %s", strings.TrimSpace(sum))
	if !strings.Contains(sum, b.SHA256) || !strings.Contains(sum, "644 ") {
		t.Fatalf("installed file %s", sum)
	}
	waitUpdate(t, dc, func(apis []string) bool { return len(apis) == 1 && apis[0] == "openh264" })

	// 4. The next live.start is H.264, same agent process.
	if c := liveStart("lv2"); c != "h264" {
		t.Fatalf("codec after enable: %s", c)
	}
	packets := 0
	for packets < 10 {
		select {
		case r := <-dc.Video:
			if r.Type != "device.live.video" {
				continue
			}
			_ = dc.Ack(ctx, "lv2", int(r.Payload["seq"].(float64)))
			packets++
		case <-time.After(10 * time.Second):
			t.Fatalf("%d H.264 packets", packets)
		}
	}
	// Keep acking H.264 while disable runs, as the daemon does.
	stopAck := make(chan struct{})
	ackDone := make(chan struct{})
	go func() {
		defer close(ackDone)
		for {
			select {
			case r := <-dc.Video:
				if r.Type == "device.live.video" {
					_ = dc.Ack(ctx, "lv2", int(r.Payload["seq"].(float64)))
				}
			case <-stopAck:
				return
			}
		}
	}()

	// 5. disable: the running stream continues as JPEG under the same id; H.264 is no longer offered.
	out, code = agentCmd(name, "openh264", "disable")
	if code != 0 || !strings.Contains(out, openh264.MenuTitle+": off") {
		t.Fatalf("disable: exit %d\n%s", code, out)
	}
	jpegFrame("lv2")
	close(stopAck)
	<-ackDone
	waitUpdate(t, dc, func(apis []string) bool { return len(apis) == 0 })
	liveStop("lv2")
	if c := liveStart("lv3"); c != "jpeg" {
		t.Fatalf("codec after disable: %s", c)
	}
	liveStop("lv3")

	// 6. One byte changed: turning on again fails verification, the file goes, still JPEG.
	docker(t, "exec", name, "sh", "-c", "printf X | dd of=/home/owner/.local/share/jagentdesk/openh264/"+b.File+" bs=1 seek=4096 conv=notrunc 2>/dev/null")
	out, code = agentCmd(name, "openh264", "enable", "--yes")
	t.Logf("enable with a corrupted file: exit %d\n%s", code, out)
	if code == 0 || !strings.Contains(out, openh264.VerificationFailed) {
		t.Fatalf("corrupted file accepted")
	}
	if out, _ := agentCmd(name, "openh264", "status"); !strings.Contains(out, "Downloaded: no") || !strings.Contains(out, "Last error: "+openh264.VerificationFailed) {
		t.Fatalf("status after corruption: %s", out)
	}
	if c := liveStart("lv4"); c != "jpeg" {
		t.Fatalf("codec after a failed verification: %s", c)
	}
	liveStop("lv4")

	// 7. The license text is there for the owner.
	out, code = agentCmd(name, "licenses")
	if code != 0 || !strings.Contains(out, openh264.Attribution) || !strings.Contains(out, "4.  Any third-party software that makes use of the Cisco-provided binary") {
		t.Fatalf("licenses: exit %d\n%s", code, out)
	}
	if log := docker(t, "exec", name, "sh", "-c", "grep -c 'OpenH264 turned' /tmp/agent.out; grep -c 'device agent started' /tmp/agent.out"); !strings.HasSuffix(strings.TrimSpace(log), "\n1") {
		t.Fatalf("agent restarted or toggles not logged: %q", log)
	}
}
