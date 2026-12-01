package files

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

func newMgr(t *testing.T) (*Manager, string) {
	root := t.TempDir()
	m, err := NewManager([]Root{{ID: "r", Path: root, Label: "r"}}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return m, root
}

func TestOutsideRootRefused(t *testing.T) {
	m, root := newMgr(t)
	if _, _, werr := m.List(filepath.Dir(root)); werr == nil || werr.Code != wire.ErrNotPermitted {
		t.Fatalf("%v", werr)
	}
	if _, _, werr := m.List(filepath.Join(root, "..", "x")); werr == nil || werr.Code != wire.ErrNotPermitted {
		t.Fatalf("dotdot: %v", werr)
	}
	// On Windows "/" and "\\Users" are relative to the current drive, not
	// absolute; the Files tab opens at a root's own path instead.
	if runtime.GOOS == "windows" {
		for _, p := range []string{"/", `\Users`} {
			if _, _, werr := m.List(p); werr == nil || werr.Code != wire.ErrBadRequest {
				t.Fatalf("%s: %v", p, werr)
			}
		}
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "link")); err == nil {
		if _, werr := m.PushBegin("t", filepath.Join(root, "link", "f"), 1, hex.EncodeToString(make([]byte, 32)), false); werr == nil || werr.Code != wire.ErrNotPermitted {
			t.Fatalf("symlink escape: %v", werr)
		}
	}
}

func TestPushResumeAcrossRestart(t *testing.T) {
	m, root := newMgr(t)
	data := make([]byte, 3*wire.FileChunkBytes+123)
	_, _ = rand.Read(data)
	sum := sha256.Sum256(data)
	hexsum := hex.EncodeToString(sum[:])
	target := filepath.Join(root, "sub", "big.bin")
	off, werr := m.PushBegin("tx1", target, int64(len(data)), hexsum, false)
	if werr != nil || off != 0 {
		t.Fatalf("%d %v", off, werr)
	}
	ack, _ := m.PushChunk("tx1", 0, data[:wire.FileChunkBytes])
	// Out-of-order chunk is dropped; ack stays at the end.
	if a, _ := m.PushChunk("tx1", 5, data[5:10]); a != ack {
		t.Fatalf("ack %d", a)
	}
	// Restart: the old manager lets go of the partial (StopAll on disconnect,
	// or the process exits) and a fresh one over the same spool resumes. On
	// Windows a partial still open would block the final rename.
	m.StopAll()
	m2, _ := NewManager(m.roots, m.spoolDir)
	off, werr = m2.PushBegin("tx1", target, int64(len(data)), hexsum, false)
	if werr != nil || off != int64(wire.FileChunkBytes) {
		t.Fatalf("resume offset %d %v", off, werr)
	}
	for pos := off; pos < int64(len(data)); {
		end := min(pos+wire.FileChunkBytes, int64(len(data)))
		a, werr := m2.PushChunk("tx1", pos, data[pos:end])
		if werr != nil {
			t.Fatal(werr)
		}
		pos = a
	}
	n, s, werr := m2.PushCommit("tx1")
	if werr != nil || n != int64(len(data)) || s != hexsum {
		t.Fatalf("%d %s %v", n, s, werr)
	}
	got, _ := os.ReadFile(target)
	if !bytes.Equal(got, data) {
		t.Fatal("content mismatch")
	}
	if _, werr := m2.PushBegin("tx2", target, 1, hexsum, false); werr == nil || werr.Code != wire.ErrExists {
		t.Fatalf("overwrite=false: %v", werr)
	}
}

func TestPushChecksumMismatch(t *testing.T) {
	m, root := newMgr(t)
	bad := hex.EncodeToString(make([]byte, 32))
	if _, werr := m.PushBegin("t", filepath.Join(root, "f"), 3, bad, true); werr != nil {
		t.Fatal(werr)
	}
	_, _ = m.PushChunk("t", 0, []byte("abc"))
	if _, _, werr := m.PushCommit("t"); werr == nil || werr.Code != wire.ErrChecksumMismatch {
		t.Fatalf("%v", werr)
	}
	if _, err := os.Stat(filepath.Join(root, "f")); !os.IsNotExist(err) {
		t.Fatal("target created on mismatch")
	}
}

type capture struct {
	mu     sync.Mutex
	chunks map[int64][]byte
	done   chan int64
}

func (c *capture) SendJSON(v any) error {
	b, _ := json.Marshal(v)
	var m struct {
		Type string `json:"type"`
		Size int64  `json:"size"`
	}
	_ = json.Unmarshal(b, &m)
	if m.Type == "device.file.pull.done" {
		c.done <- m.Size
	}
	return nil
}

func (c *capture) SendBinary(h any, p []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.chunks[h.(map[string]any)["offset"].(int64)] = append([]byte(nil), p...)
	return nil
}

func TestPullWindowAndResume(t *testing.T) {
	m, root := newMgr(t)
	data := make([]byte, 10*wire.FileChunkBytes+7)
	_, _ = rand.Read(data)
	p := filepath.Join(root, "out.bin")
	_ = os.WriteFile(p, data, 0o600)
	info, werr := m.PullBegin(p)
	if werr != nil {
		t.Fatal(werr)
	}
	c := &capture{chunks: map[int64][]byte{}, done: make(chan int64, 1)}
	m.StartPull(context.Background(), "p1", info, 2*wire.FileChunkBytes, c)
	// Without acks the device stops at the 8 MiB window.
	time.Sleep(200 * time.Millisecond)
	c.mu.Lock()
	n := len(c.chunks)
	c.mu.Unlock()
	if n != 8 {
		t.Fatalf("sent %d chunks before ack, want 8", n)
	}
	m.PullAck("p1", int64(len(data)))
	select {
	case size := <-c.done:
		if size != int64(len(data)) {
			t.Fatal(size)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no done")
	}
	var got []byte
	for off := int64(2 * wire.FileChunkBytes); off < int64(len(data)); off += wire.FileChunkBytes {
		got = append(got, c.chunks[off]...)
	}
	if !bytes.Equal(got, data[2*wire.FileChunkBytes:]) {
		t.Fatal("pulled bytes differ")
	}
}
