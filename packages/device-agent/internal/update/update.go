// Package update keeps the agent on the latest release. Every 6 hours it reads
// the latest GitHub release, downloads this platform's archive, checks it
// against the release's checksums file and — when the build carries a public
// key — that file's Ed25519 signature, then swaps the binary and exits so the
// service manager starts the new one. Without a baked-in key it only logs
// that an update exists: an unsigned checksum list from the same server as
// the archive proves nothing.
package update

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"jagentdesk/device-agent/internal/sysinfo"
)

// Set at build time with -ldflags -X.
var (
	Repo      = "knoobdev/jagentdesk"
	PublicKey = "" // base64 Ed25519 public key for <checksums>.sig
)

const AssetPrefix = "JAgentDesk-Device-Agent-"

type Config struct {
	Home    string
	Log     *slog.Logger
	Allowed func() bool // false while someone controls the device
	API     string      // tests: release API base
	Client  *http.Client
	Exe     string // tests: binary to replace
	Exit    func() // tests: called after a swap instead of os.Exit
}

type release struct {
	TagName string `json:"tag_name"`
	Assets  []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
		Size int64  `json:"size"`
	} `json:"assets"`
}

// ArchiveName is this platform's update archive for version v (no "v").
func ArchiveName(version string) string {
	ext := ".tar.gz"
	if runtime.GOOS != "linux" {
		ext = ".zip"
	}
	return fmt.Sprintf("%s%s-%s-%s%s", AssetPrefix, version, sysinfo.Platform(), sysinfo.Arch(), ext)
}

func ChecksumsName(version string) string { return AssetPrefix + version + "-checksums.txt" }

// Newer compares dotted versions (pre-release suffixes sort before the release).
func Newer(latest, current string) bool {
	parse := func(v string) ([3]int, string) {
		v = strings.TrimPrefix(v, "v")
		pre := ""
		if i := strings.IndexAny(v, "-+"); i >= 0 {
			v, pre = v[:i], v[i:]
		}
		var out [3]int
		for i, p := range strings.SplitN(v, ".", 3) {
			out[i], _ = strconv.Atoi(p)
		}
		return out, pre
	}
	a, ap := parse(latest)
	b, bp := parse(current)
	for i := 0; i < 3; i++ {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return ap == "" && bp != ""
}

func Loop(ctx context.Context, c Config) {
	t := time.NewTimer(2 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if c.Allowed == nil || c.Allowed() {
			if err := Check(ctx, c); err != nil && c.Log != nil {
				c.Log.Info("update check", "err", err)
			}
		}
		t.Reset(6 * time.Hour)
	}
}

func (c Config) client() *http.Client {
	if c.Client != nil {
		return c.Client
	}
	return &http.Client{Timeout: 10 * time.Minute}
}

func (c Config) get(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	req.Header.Set("User-Agent", "jagentdesk-device-agent/"+sysinfo.Version)
	resp, err := c.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d", url, resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("GET %s: larger than %d bytes", url, limit)
	}
	return b, nil
}

// ErrUnsigned means an update exists but this build cannot verify it.
var ErrUnsigned = errors.New("update available, but this build has no update signing key; install it manually")

// Check installs the latest release when it is newer and verifiable.
func Check(ctx context.Context, c Config) error {
	api := c.API
	if api == "" {
		api = "https://api.github.com"
	}
	b, err := c.get(ctx, api+"/repos/"+Repo+"/releases/latest", 4<<20)
	if err != nil {
		return err
	}
	var rel release
	if err := json.Unmarshal(b, &rel); err != nil {
		return err
	}
	version := strings.TrimPrefix(rel.TagName, "v")
	if !Newer(version, sysinfo.Version) {
		return nil
	}
	urls := map[string]string{}
	for _, a := range rel.Assets {
		urls[a.Name] = a.URL
	}
	archive, sums := ArchiveName(version), ChecksumsName(version)
	if urls[archive] == "" || urls[sums] == "" {
		return fmt.Errorf("release %s has no %s", version, archive)
	}
	if PublicKey == "" {
		return ErrUnsigned
	}
	sumText, err := c.get(ctx, urls[sums], 1<<20)
	if err != nil {
		return err
	}
	sig, err := c.get(ctx, urls[sums+".sig"], 4096)
	if err != nil {
		return fmt.Errorf("checksums signature: %w", err)
	}
	if err := VerifySignature(sumText, sig); err != nil {
		return err
	}
	want, err := lookupSum(sumText, archive)
	if err != nil {
		return err
	}
	data, err := c.get(ctx, urls[archive], 512<<20)
	if err != nil {
		return err
	}
	got := sha256.Sum256(data)
	if hex.EncodeToString(got[:]) != want {
		return fmt.Errorf("%s: checksum mismatch", archive)
	}
	exe := c.Exe
	if exe == "" {
		if exe, err = os.Executable(); err != nil {
			return err
		}
	}
	if bundle := appBundle(exe); bundle != "" {
		// macOS: the signature and the owner's Screen Recording/Accessibility
		// grants belong to the whole signed bundle, so replace the bundle.
		if err := ReplaceBundle(bundle, data); err != nil {
			return err
		}
	} else {
		bin, err := extractBinary(archive, data)
		if err != nil {
			return err
		}
		if err := Replace(exe, bin); err != nil {
			return err
		}
	}
	if c.Log != nil {
		c.Log.Info("updated; restarting", "version", version)
	}
	if c.Exit != nil {
		c.Exit()
		return nil
	}
	os.Exit(75) // the service manager restarts us (systemd Restart=always, launchd KeepAlive, Windows launcher)
	return nil
}

// VerifySignature checks sig (raw 64 bytes or base64) over the checksums file.
func VerifySignature(msg, sig []byte) error {
	pub, err := base64.StdEncoding.DecodeString(PublicKey)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return errors.New("update public key is malformed")
	}
	s := sig
	if len(s) != ed25519.SignatureSize {
		if s, err = base64.StdEncoding.DecodeString(strings.TrimSpace(string(sig))); err != nil {
			return errors.New("checksums signature is malformed")
		}
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), msg, s) {
		return errors.New("checksums signature does not verify")
	}
	return nil
}

func lookupSum(sums []byte, name string) (string, error) {
	sc := bufio.NewScanner(bytes.NewReader(sums))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 2 && strings.TrimPrefix(f[1], "*") == name && len(f[0]) == 64 {
			return strings.ToLower(f[0]), nil
		}
	}
	return "", fmt.Errorf("%s is not in the checksums file", name)
}

func binaryName() string {
	if runtime.GOOS == "windows" {
		return "jagentdesk-device-agent.exe"
	}
	return "jagentdesk-device-agent"
}

// extractBinary pulls the agent executable out of the release archive.
func extractBinary(name string, data []byte) ([]byte, error) {
	want := binaryName()
	if strings.HasSuffix(name, ".tar.gz") {
		gz, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		tr := tar.NewReader(gz)
		for {
			h, err := tr.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return nil, err
			}
			if filepath.Base(h.Name) == want && h.Typeflag == tar.TypeReg {
				return io.ReadAll(io.LimitReader(tr, 256<<20))
			}
		}
		return nil, fmt.Errorf("%s not in archive", want)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, err
	}
	for _, f := range zr.File {
		// macOS: JAgentDesk Device Agent.app/Contents/MacOS/jagentdesk-device-agent
		if filepath.Base(f.Name) == want && !f.FileInfo().IsDir() {
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			defer rc.Close()
			return io.ReadAll(io.LimitReader(rc, 256<<20))
		}
	}
	return nil, fmt.Errorf("%s not in archive", want)
}

// Replace swaps exe for bin. Windows cannot overwrite a running exe but can
// rename it, so the old one moves aside first everywhere.
func Replace(exe string, bin []byte) error {
	dir := filepath.Dir(exe)
	tmp, err := os.CreateTemp(dir, ".update-*")
	if err != nil {
		return fmt.Errorf("cannot write next to %s: %w", exe, err)
	}
	if _, err := tmp.Write(bin); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	tmp.Close()
	_ = os.Chmod(tmp.Name(), 0o755)
	old := exe + ".old"
	_ = os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), exe); err != nil {
		_ = os.Rename(old, exe)
		return err
	}
	if runtime.GOOS != "windows" {
		_ = os.Remove(old)
	}
	return nil
}

// appBundle returns the .app around exe on macOS, or "".
func appBundle(exe string) string {
	if runtime.GOOS != "darwin" {
		return ""
	}
	i := strings.Index(exe, ".app/Contents/MacOS/")
	if i < 0 {
		return ""
	}
	return exe[:i+len(".app")]
}

// ReplaceBundle unpacks the .app from a release zip next to bundle and swaps it in.
func ReplaceBundle(bundle string, zipData []byte) error {
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		return err
	}
	stage, err := os.MkdirTemp(filepath.Dir(bundle), ".update-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	var newApp string
	for _, f := range zr.File {
		clean := filepath.Clean(f.Name)
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			return fmt.Errorf("bad path in archive: %s", f.Name)
		}
		dst := filepath.Join(stage, clean)
		if top := strings.SplitN(clean, string(filepath.Separator), 2)[0]; strings.HasSuffix(top, ".app") {
			newApp = filepath.Join(stage, top)
		}
		mode := f.Mode()
		switch {
		case f.FileInfo().IsDir():
			if err := os.MkdirAll(dst, 0o755); err != nil {
				return err
			}
		case mode&os.ModeSymlink != 0:
			rc, err := f.Open()
			if err != nil {
				return err
			}
			target, _ := io.ReadAll(io.LimitReader(rc, 4096))
			rc.Close()
			_ = os.MkdirAll(filepath.Dir(dst), 0o755)
			if err := os.Symlink(string(target), dst); err != nil {
				return err
			}
		default:
			_ = os.MkdirAll(filepath.Dir(dst), 0o755)
			rc, err := f.Open()
			if err != nil {
				return err
			}
			out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode.Perm()|0o600)
			if err != nil {
				rc.Close()
				return err
			}
			_, err = io.Copy(out, io.LimitReader(rc, 512<<20))
			rc.Close()
			out.Close()
			if err != nil {
				return err
			}
		}
	}
	if newApp == "" {
		return errors.New("no .app in the archive")
	}
	old := bundle + ".old"
	_ = os.RemoveAll(old)
	if err := os.Rename(bundle, old); err != nil {
		return err
	}
	if err := os.Rename(newApp, bundle); err != nil {
		_ = os.Rename(old, bundle)
		return err
	}
	return os.RemoveAll(old)
}
