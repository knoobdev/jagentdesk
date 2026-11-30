//go:build xvfb

// The Go agent's H.264 live view on a real X server (Xvfb in Docker) with Cisco's OpenH264,
// against the simulated daemon on host loopback — no relay, no TypeScript daemon: this is what
// the agent itself delivers. The relay measurement is
// packages/server/src/server/remote-devices/remote-devices.video.go-agent.e2e.test.ts.
//
//	docker build -t jagentdesk-videoagent-xvfb:test test/video
//	go test -tags xvfb -run VideoAgent -v -timeout 10m ./test/video/
package video

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/simdaemon"
)

const (
	image = "jagentdesk-videoagent-xvfb:test"
	home  = "/home/owner/.config/jagentdesk-device-agent"
	agent = "/opt/agent/jagentdesk-device-agent"
)

func docker(t *testing.T, args ...string) string {
	t.Helper()
	out, err := exec.Command("docker", args...).CombinedOutput()
	if err != nil {
		t.Fatalf("docker %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func TestVideoAgentStreamsH264OnXvfb(t *testing.T) {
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
	addr, err := d.Listen("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(d.Close)
	endpoint := "host.docker.internal:" + addr[strings.LastIndex(addr, ":")+1:]
	name := fmt.Sprintf("jad-videoagent-%d", time.Now().UnixNano()%1_000_000)
	docker(t, "run", "-d", "--rm", "--name", name, "--add-host", "host.docker.internal:host-gateway",
		"-v", binDir+":/opt/agent:ro", testImage(), "/usr/local/bin/session.sh")
	t.Cleanup(func() { _ = exec.Command("docker", "rm", "-f", name).Run() })
	t.Logf("OpenH264: %s", strings.TrimSpace(docker(t, "exec", name, "/usr/local/bin/get-openh264.sh")))
	docker(t, "exec", name, "sh", "-c", "mkdir -p "+home+" && "+agent+" --home "+home+
		" settings --name 'Xvfb video' --mode unattended --shell off --files off --auto-update off --clipboard on >/dev/null")
	docker(t, "exec", "-d", name, "sh", "-c", "exec "+agent+" --home "+home+" run --headless --backend x11 >/tmp/agent.out 2>&1")
	for i := 0; i < 100; i++ {
		if _, err := exec.Command("docker", "exec", name, agent, "--home", home, "status").CombinedOutput(); err == nil {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if out, err := exec.Command("docker", "exec", name, agent, "--home", home, "pair", "--link", d.Offer(endpoint), "--yes").CombinedOutput(); err != nil {
		t.Fatalf("pair: %v\n%s", err, out)
	}
	dc, err := d.WaitConn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if dc.Hello.Features == nil || len(dc.Hello.Features.VideoEncoders) == 0 || dc.Hello.Features.VideoEncoders[0].API != "openh264" {
		t.Fatalf("hello features %+v", dc.Hello.Features)
	}
	t.Logf("hello: screen %dx%d, features %+v", dc.Hello.Screen.Width, dc.Hello.Screen.Height, *dc.Hello.Features)
	session, resp, err := dc.OpenSession(ctx, []string{"screen", "input"}, time.Minute)
	if err != nil || !resp.Granted {
		t.Fatalf("session: %v %+v", err, resp)
	}
	start, err := dc.Request(ctx, session, "device.live.start.request", map[string]any{"streamId": "lv", "maxFps": 30,
		"maxEdge": 1280, "quality": 60, "codec": "h264", "minKbps": 500, "maxKbps": 8000, "cursor": true})
	if err != nil || start.Error != nil {
		t.Fatalf("live.start: %v %+v", err, start.Error)
	}
	t.Logf("live.start response %v", start.Payload)
	if start.Payload["codec"] != "h264" {
		t.Fatalf("codec %v", start.Payload["codec"])
	}

	var (
		stream                 []byte
		latencies              []float64
		videoFrames, keyframes int
		cursorFrames, bytes    int
		inputMs                []float64
		lastStats              map[string]any
	)
	measureFrom := time.Now().Add(3 * time.Second)
	end := measureFrom.Add(30 * time.Second)
	inputDone := make(chan struct{})
	go func() {
		defer close(inputDone)
		x := 100
		for time.Now().Before(end) {
			t0 := time.Now()
			r, err := dc.Request(ctx, session, "device.input.request", map[string]any{"action": map[string]any{"kind": "move", "x": x, "y": 300}})
			if err == nil && r.Error == nil && time.Now().After(measureFrom) {
				inputMs = append(inputMs, float64(time.Since(t0).Microseconds())/1000)
			}
			x = 1000 - x
			time.Sleep(500 * time.Millisecond)
		}
	}()
	for time.Now().Before(end) {
		var r simdaemon.Reply
		select {
		case r = <-dc.Video:
		case <-time.After(5 * time.Second):
			t.Fatal("no packet for 5 s")
		}
		if r.Type == "device.live.cursor" {
			cursorFrames++
			continue
		}
		seq := int(r.Payload["seq"].(float64))
		if err := dc.Ack(ctx, "lv", seq); err != nil {
			t.Fatal(err)
		}
		stream = append(stream, r.Binary...)
		if time.Now().Before(measureFrom) {
			continue
		}
		videoFrames++
		bytes += len(r.Binary)
		if r.Payload["keyframe"] == true {
			keyframes++
		}
		if c, ok := r.Payload["capturedAtMs"].(float64); ok {
			latencies = append(latencies, float64(time.Now().UnixMilli())-c)
		}
		lastStats, _ = r.Payload["stats"].(map[string]any)
	}
	<-inputDone
	_, _ = dc.Request(ctx, session, "device.live.stop.request", map[string]any{"streamId": "lv"})
	sort.Float64s(latencies)
	sort.Float64s(inputMs)
	pct := func(v []float64, p float64) float64 {
		if len(v) == 0 {
			return -1
		}
		return v[min(len(v)-1, int(float64(len(v))*p))]
	}
	fps := float64(videoFrames) / 30
	t.Logf("H.264 30 s: %.1f fps, %d keyframes, %d kbit/s, frame latency median %.0f ms p95 %.0f ms (device clock → host), input round trip median %.1f ms max %.1f ms, %d cursor frames; last stats %v",
		fps, keyframes, bytes*8/30/1000, pct(latencies, 0.5), pct(latencies, 0.95), pct(inputMs, 0.5), pct(inputMs, 1), cursorFrames, lastStats)
	out := filepath.Join(t.TempDir(), "received.h264")
	if err := os.WriteFile(out, stream, 0o644); err != nil {
		t.Fatal(err)
	}
	docker(t, "cp", out, name+":/tmp/received.h264")
	decoded := docker(t, "exec", name, "sh", "-c", "ffmpeg -v error -i /tmp/received.h264 -f null - 2>&1 | tail -3; ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=profile,width,height,nb_read_frames -of compact /tmp/received.h264")
	t.Logf("ffmpeg: %s", strings.TrimSpace(decoded))
	if evidence := os.Getenv("VIDEO_EVIDENCE_DIR"); evidence != "" {
		_ = os.MkdirAll(evidence, 0o755)
		_ = os.WriteFile(filepath.Join(evidence, "received.h264"), stream, 0o644)
		agentOut, _ := exec.Command("docker", "exec", name, "cat", "/tmp/agent.out").CombinedOutput()
		_ = os.WriteFile(filepath.Join(evidence, "agent.out"), agentOut, 0o644)
	}
	if strings.Contains(decoded, "rror") {
		t.Fatalf("decode errors: %s", decoded)
	}
	if videoFrames == 0 || cursorFrames == 0 {
		t.Fatalf("%d video, %d cursor frames", videoFrames, cursorFrames)
	}
}
