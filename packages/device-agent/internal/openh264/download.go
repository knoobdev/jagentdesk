package openh264

import (
	"bytes"
	"compress/bzip2"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

// Timeout bounds one download (ADR-0077 §5); a retry is the owner's click.
const Timeout = 60 * time.Second

// ErrVerification is a file that does not match the pinned hash. Its text is what the owner sees.
var ErrVerification = errors.New(VerificationFailed)

// Fetch downloads b from Cisco into dir and returns the installed path. The .bz2 must match its
// pinned size and SHA-256, the .so its pinned SHA-256; then it is written to a temporary file in
// dir (0644, synced) and renamed into place, so the final name only ever holds a verified
// library. On a mismatch nothing is left behind, an older copy under the final name included,
// and the error is ErrVerification. progress (may be nil) gets bytes received and the total.
func Fetch(ctx context.Context, client *http.Client, b Build, dir string, progress func(done, total int64)) (string, error) {
	u, err := url.Parse(b.URL)
	if err != nil || u.Host != Host {
		return "", fmt.Errorf("refusing to download OpenH264 from %q", b.URL)
	}
	if client == nil {
		client = http.DefaultClient
	}
	// No redirects: Cisco serves the file directly, and a redirect would be a mirror.
	c := *client
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return errors.New("OpenH264 download redirected") }
	ctx, cancel := context.WithTimeout(ctx, Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, b.URL, nil)
	if err != nil {
		return "", err
	}
	resp, err := c.Do(req)
	if err != nil {
		return "", fmt.Errorf("download from %s failed: %w", Host, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download from %s failed: HTTP %d", Host, resp.StatusCode)
	}
	target := filepath.Join(dir, b.File)
	var bz bytes.Buffer
	n, err := io.Copy(&bz, &progressReader{r: io.LimitReader(resp.Body, b.BZ2Size+1), total: b.BZ2Size, f: progress})
	if err != nil {
		return "", fmt.Errorf("download from %s failed: %w", Host, err)
	}
	if n != b.BZ2Size || hashOf(bz.Bytes()) != b.BZ2SHA256 {
		_ = os.Remove(target)
		return "", ErrVerification
	}
	so, err := io.ReadAll(io.LimitReader(bzip2.NewReader(&bz), b.Size+1))
	if err != nil || int64(len(so)) != b.Size || hashOf(so) != b.SHA256 {
		_ = os.Remove(target)
		return "", ErrVerification
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	if err := writeAtomic(target, so, 0o644); err != nil {
		return "", err
	}
	return target, nil
}

// Verify checks an installed copy against the pin. A file that does not match is deleted and the
// error is ErrVerification; a missing file is os.ErrNotExist.
func Verify(path string, b Build) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if hashOf(data) != b.SHA256 {
		_ = os.Remove(path)
		return ErrVerification
	}
	return nil
}

func hashOf(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// writeAtomic writes data next to path and renames it over path: a reader (the loader, a second
// agent) sees either nothing or the whole file. Temporary names start with ".download-", which
// the loader never picks up.
func writeAtomic(path string, data []byte, mode os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".download-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

type progressReader struct {
	r     io.Reader
	done  int64
	total int64
	f     func(done, total int64)
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, err := p.r.Read(b)
	p.done += int64(n)
	if p.f != nil && n > 0 {
		p.f(p.done, p.total)
	}
	return n, err
}
