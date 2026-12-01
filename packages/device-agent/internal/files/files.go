// Package files serves device.file.* (docs/remote-devices-protocol.md § Files):
// listing inside the owner's file roots, resumable pushes into a partial file
// next to the target, and windowed resumable pulls with a whole-file sha256.
package files

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"jagentdesk/device-agent/internal/wire"
)

const maxListEntries = 5000

// Root is one owner-allowed directory.
type Root struct {
	ID, Path, Label string
}

// Sink sends to the daemon. Implemented by the connection.
type Sink interface {
	SendJSON(v any) error
	SendBinary(header any, payload []byte) error
}

type Manager struct {
	mu       sync.Mutex
	roots    []Root
	spoolDir string // transfer metadata (state dir)
	pushes   map[string]*push
	pulls    map[string]*pull
	now      func() time.Time
}

type pushMeta struct {
	TransferID string `json:"transferId"`
	Path       string `json:"path"`
	Partial    string `json:"partial"`
	Size       int64  `json:"size"`
	SHA256     string `json:"sha256"`
	UpdatedMs  int64  `json:"updatedMs"`
}

type push struct {
	meta pushMeta
	f    *os.File
	end  int64
}

type pull struct {
	cancel context.CancelFunc
	mu     sync.Mutex
	cond   *sync.Cond
	acked  int64
	done   bool
}

func NewManager(roots []Root, spoolDir string) (*Manager, error) {
	if err := os.MkdirAll(spoolDir, 0o700); err != nil {
		return nil, err
	}
	m := &Manager{roots: roots, spoolDir: spoolDir, pushes: map[string]*push{}, pulls: map[string]*pull{}, now: time.Now}
	m.cleanStale(24 * time.Hour)
	return m, nil
}

func (m *Manager) SetRoots(roots []Root) {
	m.mu.Lock()
	m.roots = roots
	m.mu.Unlock()
}

func (m *Manager) Roots() []wire.FileRoot {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]wire.FileRoot, 0, len(m.roots))
	for _, r := range m.roots {
		out = append(out, wire.FileRoot{ID: r.ID, Path: r.Path, Label: r.Label})
	}
	return out
}

func samePathFold() bool { return runtime.GOOS == "windows" || runtime.GOOS == "darwin" }

func within(root, p string) bool {
	if samePathFold() {
		root, p = strings.ToLower(root), strings.ToLower(p)
	}
	if p == root {
		return true
	}
	return strings.HasPrefix(p, strings.TrimSuffix(root, string(filepath.Separator))+string(filepath.Separator))
}

// resolve checks that p is absolute and inside a root after resolving
// symlinks of the longest existing prefix.
func (m *Manager) resolve(p string) (string, *wire.Error) {
	if p == "" || !filepath.IsAbs(p) {
		return "", wire.Errorf(wire.ErrBadRequest, "path must be absolute")
	}
	clean := filepath.Clean(p)
	real := realPrefix(clean)
	m.mu.Lock()
	roots := m.roots
	m.mu.Unlock()
	for _, r := range roots {
		rootReal := realPrefix(filepath.Clean(r.Path))
		if within(rootReal, real) {
			return clean, nil
		}
	}
	return "", wire.Errorf(wire.ErrNotPermitted, "path is outside the folders the device owner allows")
}

// realPrefix resolves symlinks for the existing part of p and re-appends the rest.
func realPrefix(p string) string {
	rest := ""
	cur := p
	for {
		if r, err := filepath.EvalSymlinks(cur); err == nil {
			if rest == "" {
				return r
			}
			return filepath.Join(r, rest)
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return p
		}
		rest = filepath.Join(filepath.Base(cur), rest)
		cur = parent
	}
}

func ioErr(err error) *wire.Error {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return wire.Errorf(wire.ErrNotFound, "%s", trimErr(err))
	case errors.Is(err, fs.ErrPermission):
		return wire.Errorf(wire.ErrNotPermitted, "%s", trimErr(err))
	case errors.Is(err, syscall.ENOSPC):
		return wire.Errorf(wire.ErrNoSpace, "the device is out of disk space")
	}
	return wire.Errorf(wire.ErrIO, "%s", trimErr(err))
}

func trimErr(err error) string {
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return pe.Op + ": " + pe.Err.Error()
	}
	return err.Error()
}

func entryOf(name string, fi fs.FileInfo) wire.FileEntry {
	t := "other"
	switch {
	case fi.Mode()&fs.ModeSymlink != 0:
		t = "symlink"
	case fi.IsDir():
		t = "dir"
	case fi.Mode().IsRegular():
		t = "file"
	}
	size := fi.Size()
	if size < 0 || fi.IsDir() {
		size = 0
	}
	return wire.FileEntry{Name: name, Type: t, Size: size, MtimeMs: fi.ModTime().UnixMilli()}
}

func (m *Manager) List(p string) ([]wire.FileEntry, bool, *wire.Error) {
	clean, werr := m.resolve(p)
	if werr != nil {
		return nil, false, werr
	}
	des, err := os.ReadDir(clean)
	if err != nil {
		return nil, false, ioErr(err)
	}
	truncated := len(des) > maxListEntries
	if truncated {
		des = des[:maxListEntries]
	}
	out := make([]wire.FileEntry, 0, len(des))
	for _, d := range des {
		fi, err := d.Info()
		if err != nil {
			continue
		}
		out = append(out, entryOf(d.Name(), fi))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, truncated, nil
}

func (m *Manager) Stat(p string) (bool, *wire.FileEntry, *wire.Error) {
	clean, werr := m.resolve(p)
	if werr != nil {
		return false, nil, werr
	}
	fi, err := os.Lstat(clean)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil, nil
	}
	if err != nil {
		return false, nil, ioErr(err)
	}
	e := entryOf(filepath.Base(clean), fi)
	return true, &e, nil
}

func (m *Manager) Mkdir(p string) *wire.Error {
	clean, werr := m.resolve(p)
	if werr != nil {
		return werr
	}
	if err := os.MkdirAll(clean, 0o755); err != nil {
		return ioErr(err)
	}
	return nil
}

// ---------------------------------------------------------------- push

func (m *Manager) metaPath(transferID string) string {
	sum := sha256.Sum256([]byte(transferID))
	return filepath.Join(m.spoolDir, hex.EncodeToString(sum[:12])+".json")
}

func (m *Manager) loadMeta(transferID string) *pushMeta {
	b, err := os.ReadFile(m.metaPath(transferID))
	if err != nil {
		return nil
	}
	var pm pushMeta
	if json.Unmarshal(b, &pm) != nil || pm.TransferID != transferID {
		return nil
	}
	return &pm
}

func (m *Manager) saveMeta(pm *pushMeta) error {
	b, _ := json.Marshal(pm)
	return os.WriteFile(m.metaPath(pm.TransferID), b, 0o600)
}

// PushBegin answers the resume offset for transferID.
func (m *Manager) PushBegin(transferID, path string, size int64, sum string, overwrite bool) (int64, *wire.Error) {
	clean, werr := m.resolve(path)
	if werr != nil {
		return 0, werr
	}
	if fi, err := os.Stat(clean); err == nil {
		if fi.IsDir() {
			return 0, wire.Errorf(wire.ErrExists, "a folder exists at that path")
		}
		if !overwrite {
			return 0, wire.Errorf(wire.ErrExists, "the file already exists")
		}
	}
	if err := os.MkdirAll(filepath.Dir(clean), 0o755); err != nil {
		return 0, ioErr(err)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if old := m.pushes[transferID]; old != nil {
		old.f.Close()
		delete(m.pushes, transferID)
	}
	pm := m.loadMeta(transferID)
	if pm != nil && (pm.Path != clean || pm.Size != size || pm.SHA256 != sum) {
		_ = os.Remove(pm.Partial)
		pm = nil
	}
	if pm == nil {
		pm = &pushMeta{TransferID: transferID, Path: clean, Size: size, SHA256: sum,
			Partial: filepath.Join(filepath.Dir(clean), "."+filepath.Base(clean)+"."+shortID(transferID)+".jdpart")}
		_ = os.Remove(pm.Partial)
	}
	f, err := os.OpenFile(pm.Partial, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return 0, ioErr(err)
	}
	fi, err := f.Stat()
	if err != nil {
		f.Close()
		return 0, ioErr(err)
	}
	end := fi.Size()
	if end > size {
		_ = f.Truncate(0)
		end = 0
	}
	pm.UpdatedMs = m.now().UnixMilli()
	if err := m.saveMeta(pm); err != nil {
		f.Close()
		return 0, ioErr(err)
	}
	m.pushes[transferID] = &push{meta: *pm, f: f, end: end}
	return end, nil
}

func shortID(id string) string {
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:6])
}

// PushChunk appends bytes at offset when it is the current end; returns the
// offset to acknowledge (the end after this chunk, or the unchanged end).
func (m *Manager) PushChunk(transferID string, offset int64, data []byte) (int64, *wire.Error) {
	m.mu.Lock()
	p := m.pushes[transferID]
	m.mu.Unlock()
	if p == nil {
		return 0, wire.Errorf(wire.ErrNotFound, "unknown transfer")
	}
	if offset != p.end {
		return p.end, nil
	}
	if p.end+int64(len(data)) > p.meta.Size {
		return p.end, wire.Errorf(wire.ErrBadRequest, "chunk goes past the announced size")
	}
	if _, err := p.f.WriteAt(data, offset); err != nil {
		return p.end, ioErr(err)
	}
	p.end += int64(len(data))
	return p.end, nil
}

// PushCommit verifies and moves the partial into place.
func (m *Manager) PushCommit(transferID string) (int64, string, *wire.Error) {
	m.mu.Lock()
	p := m.pushes[transferID]
	delete(m.pushes, transferID)
	m.mu.Unlock()
	if p == nil {
		return 0, "", wire.Errorf(wire.ErrNotFound, "unknown transfer")
	}
	defer p.f.Close()
	if err := p.f.Sync(); err != nil {
		return 0, "", ioErr(err)
	}
	if _, err := p.f.Seek(0, io.SeekStart); err != nil {
		return 0, "", ioErr(err)
	}
	h := sha256.New()
	n, err := io.Copy(h, p.f)
	if err != nil {
		return 0, "", ioErr(err)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if n != p.meta.Size || sum != p.meta.SHA256 {
		p.f.Close()
		_ = os.Remove(p.meta.Partial)
		_ = os.Remove(m.metaPath(transferID))
		return 0, "", wire.Errorf(wire.ErrChecksumMismatch, "received %d bytes with sha256 %s; expected %d bytes with %s", n, sum[:12], p.meta.Size, p.meta.SHA256[:12])
	}
	p.f.Close()
	if err := renameIntoPlace(p.meta.Partial, p.meta.Path); err != nil {
		return 0, "", ioErr(err)
	}
	_ = os.Remove(m.metaPath(transferID))
	return n, sum, nil
}

// renameIntoPlace retries for a few seconds while another process holds the
// file open (Windows only; see transientRenameErr).
func renameIntoPlace(from, to string) error {
	deadline := time.Now().Add(5 * time.Second)
	for {
		err := os.Rename(from, to)
		if err == nil || !transientRenameErr(err) || time.Now().After(deadline) {
			return err
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// ---------------------------------------------------------------- pull

// FileSHA256 hashes a whole file.
func FileSHA256(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

type PullInfo struct {
	Size    int64
	SHA256  string
	MtimeMs int64
	path    string
}

// PullBegin stats and hashes the file; StartPull then streams it.
func (m *Manager) PullBegin(path string) (*PullInfo, *wire.Error) {
	clean, werr := m.resolve(path)
	if werr != nil {
		return nil, werr
	}
	fi, err := os.Stat(clean)
	if err != nil {
		return nil, ioErr(err)
	}
	if !fi.Mode().IsRegular() {
		return nil, wire.Errorf(wire.ErrBadRequest, "not a regular file")
	}
	sum, n, err := FileSHA256(clean)
	if err != nil {
		return nil, ioErr(err)
	}
	return &PullInfo{Size: n, SHA256: sum, MtimeMs: fi.ModTime().UnixMilli(), path: clean}, nil
}

// StartPull streams chunks from offset within the window of the last ack, then
// sends device.file.pull.done. ctx ends it (session stop, disconnect, cancel).
func (m *Manager) StartPull(ctx context.Context, transferID string, info *PullInfo, offset int64, sink Sink) {
	ctx, cancel := context.WithCancel(ctx)
	pl := &pull{cancel: cancel, acked: offset}
	pl.cond = sync.NewCond(&pl.mu)
	m.mu.Lock()
	if old := m.pulls[transferID]; old != nil {
		old.stop()
	}
	m.pulls[transferID] = pl
	m.mu.Unlock()
	go func() {
		<-ctx.Done()
		pl.mu.Lock()
		pl.done = true
		pl.cond.Broadcast()
		pl.mu.Unlock()
	}()
	go func() {
		defer func() {
			cancel()
			m.mu.Lock()
			if m.pulls[transferID] == pl {
				delete(m.pulls, transferID)
			}
			m.mu.Unlock()
		}()
		f, err := os.Open(info.path)
		if err != nil {
			return
		}
		defer f.Close()
		buf := make([]byte, wire.FileChunkBytes)
		pos := offset
		for pos < info.Size {
			pl.mu.Lock()
			for !pl.done && pos-pl.acked >= wire.FileWindowBytes {
				pl.cond.Wait()
			}
			done := pl.done
			pl.mu.Unlock()
			if done {
				return
			}
			n, err := f.ReadAt(buf[:min(int64(len(buf)), info.Size-pos)], pos)
			if n == 0 && err != nil {
				return
			}
			if err := sink.SendBinary(map[string]any{"type": "device.file.chunk", "transferId": transferID, "offset": pos}, buf[:n]); err != nil {
				return
			}
			pos += int64(n)
		}
		if ctx.Err() == nil {
			_ = sink.SendJSON(map[string]any{"type": "device.file.pull.done", "transferId": transferID, "size": info.Size})
		}
	}()
}

func (p *pull) stop() { p.cancel() }

// PullAck records the daemon's progress and opens the window.
func (m *Manager) PullAck(transferID string, offset int64) {
	m.mu.Lock()
	pl := m.pulls[transferID]
	m.mu.Unlock()
	if pl == nil {
		return
	}
	pl.mu.Lock()
	if offset > pl.acked {
		pl.acked = offset
	}
	pl.cond.Broadcast()
	pl.mu.Unlock()
}

// Cancel stops a pull and forgets an open push (the partial stays for resume).
func (m *Manager) Cancel(transferID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if pl := m.pulls[transferID]; pl != nil {
		pl.stop()
		delete(m.pulls, transferID)
	}
	if p := m.pushes[transferID]; p != nil {
		p.f.Close()
		delete(m.pushes, transferID)
	}
}

// StopAll ends every running pull (Stop, disconnect). Push partials stay for resume.
func (m *Manager) StopAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, pl := range m.pulls {
		pl.stop()
		delete(m.pulls, id)
	}
	for id, p := range m.pushes {
		p.f.Close()
		delete(m.pushes, id)
	}
}

// cleanStale deletes partials untouched for longer than age.
func (m *Manager) cleanStale(age time.Duration) {
	entries, err := os.ReadDir(m.spoolDir)
	if err != nil {
		return
	}
	cutoff := m.now().Add(-age).UnixMilli()
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		p := filepath.Join(m.spoolDir, e.Name())
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var pm pushMeta
		if json.Unmarshal(b, &pm) != nil || pm.UpdatedMs < cutoff {
			if pm.Partial != "" {
				_ = os.Remove(pm.Partial)
			}
			_ = os.Remove(p)
		}
	}
}

// DefaultRoots is the owner's home directory.
func DefaultRoots() []Root {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	return []Root{{ID: "home", Path: home, Label: "Home"}}
}

func RootsFromPaths(paths []string) []Root {
	if len(paths) == 0 {
		return DefaultRoots()
	}
	out := make([]Root, 0, len(paths))
	for i, p := range paths {
		out = append(out, Root{ID: fmt.Sprintf("root%d", i+1), Path: p, Label: filepath.Base(p)})
	}
	return out
}
