package relay

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// TestInteropWithTypeScriptDaemon runs packages/relay's openDaemonSecureChannel
// (built dist) and talks to it with the Go client. Skips when the dist or node
// is unavailable; set JAGENTDESK_INTEROP=1 to make that a failure.
func TestInteropWithTypeScriptDaemon(t *testing.T) {
	repo, _ := filepath.Abs("../../../..")
	if _, err := os.Stat(filepath.Join(repo, "packages/relay/dist/index.js")); err != nil {
		if os.Getenv("JAGENTDESK_INTEROP") == "1" {
			t.Fatal("packages/relay/dist missing; run npm run build --workspace=@jagentdesk/relay")
		}
		t.Skip("packages/relay/dist not built")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, node, filepath.Join(repo, "packages/device-agent/interop/ts-daemon-echo.mjs"))
	cmd.Dir = repo
	cmd.Stderr = os.Stderr
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	line, err := bufio.NewReader(out).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	var info struct {
		Port int    `json:"port"`
		Key  string `json:"daemonPublicKeyB64"`
	}
	if err := json.Unmarshal([]byte(line), &info); err != nil {
		t.Fatal(err)
	}
	key, _ := base64.StdEncoding.DecodeString(info.Key)
	conn, err := Dial(ctx, fmt.Sprintf("ws://127.0.0.1:%d/ws", info.Port))
	if err != nil {
		t.Fatal(err)
	}
	ch, err := OpenClient(ctx, conn, key)
	if err != nil {
		t.Fatal(err)
	}
	if err := ch.SendJSON(ctx, map[string]string{"type": "ping", "text": "Xin chào"}); err != nil {
		t.Fatal(err)
	}
	m, err := ch.Recv(ctx)
	if err != nil || string(m.Data) != `{"text":"Xin chào","type":"ping"}` {
		t.Fatalf("text echo %q %v", m.Data, err)
	}
	big := bytes.Repeat([]byte("jpeg"), 300_000) // multi-chunk binary record
	if err := ch.Send(ctx, Message{Binary: true, Data: big}); err != nil {
		t.Fatal(err)
	}
	m, err = ch.Recv(ctx)
	if err != nil || !m.Binary || !bytes.Equal(m.Data, big) {
		t.Fatalf("binary echo mismatch: %v", err)
	}
}
