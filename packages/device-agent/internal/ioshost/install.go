package ioshost

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Pinned iphone-control release (MIT, github.com/Derrors/iphone-control).
// The publisher key is the one its signed install.sh carries (PUBLIC_KEYS).
const (
	PinnedVersion   = "0.3.3"
	PublisherKeyHex = "236a448214f88c1867e9f318e65d0a567fc0ed63ce771e586a0507abd0f8906f"
	Publisher       = "Derrors/iphone-control"
	maxArchiveBytes = 128 << 20
)

var allowedHosts = map[string]bool{
	"github.com": true, "api.github.com": true, "release-assets.githubusercontent.com": true, "objects.githubusercontent.com": true,
}

// Target is the release target name for this host, as in its installer.
func Target() (string, error) {
	switch runtime.GOOS + "/" + runtime.GOARCH {
	case "darwin/arm64":
		return "macos-arm64", nil
	case "darwin/amd64":
		return "macos-x86_64", nil
	case "linux/amd64":
		return "linux-x86_64", nil
	case "linux/arm64":
		return "linux-aarch64", nil
	}
	return "", fmt.Errorf("iPhone host mode needs macOS or Linux (x86-64/arm64), not %s/%s", runtime.GOOS, runtime.GOARCH)
}

type manifest struct {
	Schema     int    `json:"schema"`
	Publisher  string `json:"publisher"`
	Version    string `json:"version"`
	Target     string `json:"target"`
	Asset      string `json:"asset"`
	SHA256     string `json:"sha256"`
	Size       int64  `json:"size"`
	Unattended *bool  `json:"unattended"`
}

// Installer downloads and verifies the pinned sidecar.
type Installer struct {
	Dir     string // <home>/ios
	BaseURL string // tests; default GitHub releases download base
	Client  *http.Client
	KeyHex  string // tests may swap the publisher key
}

func (in *Installer) BinPath() string { return filepath.Join(in.Dir, "bin", "iphone-control") }

func (in *Installer) client() *http.Client {
	if in.Client != nil {
		return in.Client
	}
	return &http.Client{Timeout: 10 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 5 || !allowedHosts[req.URL.Hostname()] || req.URL.Scheme != "https" {
			return fmt.Errorf("refusing redirect to %s", req.URL.Host)
		}
		return nil
	}}
}

func (in *Installer) get(ctx context.Context, u string, limit int64) ([]byte, error) {
	if in.BaseURL == "" {
		pu, err := url.Parse(u)
		if err != nil || pu.Scheme != "https" || !allowedHosts[pu.Hostname()] {
			return nil, fmt.Errorf("refusing to download from %s", u)
		}
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	resp, err := in.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d", u, resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("GET %s: too large", u)
	}
	return b, nil
}

// Install fetches the pinned release, verifying the publisher signature on
// the manifest, the manifest fields, the archive size and sha256, and the
// binary's own --version answer. It replaces nothing until all checks pass.
func (in *Installer) Install(ctx context.Context) error {
	target, err := Target()
	if err != nil {
		return err
	}
	base := in.BaseURL
	if base == "" {
		base = "https://github.com/" + Publisher + "/releases/download"
	}
	stem := fmt.Sprintf("%s/v%s/iphone-control-v%s-%s", base, PinnedVersion, PinnedVersion, target)
	man, err := in.get(ctx, stem+".manifest.json", 64<<10)
	if err != nil {
		return err
	}
	sig, err := in.get(ctx, stem+".manifest.json.sig", 1024)
	if err != nil {
		return err
	}
	keyHex := in.KeyHex
	if keyHex == "" {
		keyHex = PublisherKeyHex
	}
	if err := VerifyManifest(man, sig, keyHex); err != nil {
		return err
	}
	var m manifest
	if err := json.Unmarshal(man, &m); err != nil {
		return fmt.Errorf("manifest: %w", err)
	}
	if m.Schema != 1 || m.Publisher != Publisher || m.Version != PinnedVersion || m.Target != target ||
		len(m.SHA256) != 64 || m.Size <= 0 || m.Size > maxArchiveBytes || m.Unattended == nil {
		return errors.New("iphone-control manifest does not match the pinned release")
	}
	wantAsset := fmt.Sprintf("iphone-control-v%s-%s.tar.gz", PinnedVersion, target)
	if m.Asset != wantAsset {
		return fmt.Errorf("manifest names %q, expected %q", m.Asset, wantAsset)
	}
	data, err := in.get(ctx, fmt.Sprintf("%s/v%s/%s", base, PinnedVersion, m.Asset), m.Size)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	if int64(len(data)) != m.Size || hex.EncodeToString(sum[:]) != strings.ToLower(m.SHA256) {
		return errors.New("iphone-control archive does not match its signed manifest")
	}
	bin, err := extract(data, "iphone-control")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(in.BinPath()), 0o755); err != nil {
		return err
	}
	tmp := in.BinPath() + ".new"
	if err := os.WriteFile(tmp, bin, 0o755); err != nil {
		return err
	}
	vctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(vctx, tmp, "--version").Output()
	if err != nil || strings.TrimSpace(string(out)) != "iphone-control "+PinnedVersion {
		os.Remove(tmp)
		return fmt.Errorf("downloaded iphone-control reports %q", strings.TrimSpace(string(out)))
	}
	return os.Rename(tmp, in.BinPath())
}

// VerifyManifest checks the raw 64-byte Ed25519 signature over the manifest bytes.
func VerifyManifest(man, sig []byte, keyHex string) error {
	key, err := hex.DecodeString(keyHex)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return errors.New("bad publisher key")
	}
	if len(sig) != ed25519.SignatureSize {
		return errors.New("iphone-control manifest signature has the wrong size")
	}
	if !ed25519.Verify(ed25519.PublicKey(key), man, sig) {
		return errors.New("iphone-control manifest signature does not verify")
	}
	return nil
}

func extract(tgz []byte, name string) ([]byte, error) {
	gz, err := gzip.NewReader(bytes.NewReader(tgz))
	if err != nil {
		return nil, err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil, fmt.Errorf("%s not in archive", name)
		}
		if err != nil {
			return nil, err
		}
		if filepath.Base(h.Name) == name && h.Typeflag == tar.TypeReg {
			return io.ReadAll(io.LimitReader(tr, maxArchiveBytes))
		}
	}
}
