// Package audit is the device's append-only activity log (ADR-0072 §7): who,
// which agent, what kind of operation, when. It never stores screenshots,
// typed text, file contents or command output — only sizes and outcomes.
package audit

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type Entry struct {
	TsMs      int64  `json:"ts_ms"`
	SessionID string `json:"sessionId,omitempty"`
	Host      string `json:"host,omitempty"`  // daemon host name
	Agent     string `json:"agent,omitempty"` // agent holding the lease
	Op        string `json:"op"`
	// Detail is metadata only: coordinates, key names, byte counts, paths.
	Detail map[string]any `json:"detail,omitempty"`
	Result string         `json:"result"` // ok | denied | error
	Error  string         `json:"error,omitempty"`
}

// Log appends JSON lines to activity.jsonl and rotates at MaxBytes.
type Log struct {
	mu       sync.Mutex
	path     string
	MaxBytes int64
	now      func() time.Time
}

func Open(dir string) *Log {
	return &Log{path: filepath.Join(dir, "activity.jsonl"), MaxBytes: 20 << 20, now: time.Now}
}

func (l *Log) Path() string { return l.path }

func (l *Log) Append(e Entry) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if e.TsMs == 0 {
		e.TsMs = l.now().UnixMilli()
	}
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if fi, err := os.Stat(l.path); err == nil && fi.Size() > l.MaxBytes {
		// Keep one previous file; the log stays append-only within a file.
		_ = os.Rename(l.path, l.path+".1")
	}
	f, err := os.OpenFile(l.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(append(b, '\n'))
	return err
}

// Tail returns up to n most recent entries, newest last.
func (l *Log) Tail(n int) ([]Entry, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	f, err := os.Open(l.path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var all []Entry
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		var e Entry
		if json.Unmarshal(sc.Bytes(), &e) == nil {
			all = append(all, e)
			if len(all) > n*2 && n > 0 {
				all = all[len(all)-n:]
			}
		}
	}
	if n > 0 && len(all) > n {
		all = all[len(all)-n:]
	}
	return all, sc.Err()
}
