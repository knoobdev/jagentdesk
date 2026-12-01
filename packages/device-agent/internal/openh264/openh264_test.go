package openh264

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

func TestForPicksCiscosArchitectureNames(t *testing.T) {
	cases := []struct {
		goos, goarch, arch string
		ok                 bool
	}{
		{"linux", "amd64", "linux64", true},
		{"linux", "arm64", "linux-arm64", true},
		{"linux", "386", "", false},
		{"linux", "riscv64", "", false},
		{"darwin", "arm64", "", false},
		{"windows", "amd64", "", false},
	}
	for _, c := range cases {
		b, ok := For(c.goos, c.goarch)
		if ok != c.ok || b.Arch != c.arch {
			t.Errorf("For(%s, %s) = %q %v", c.goos, c.goarch, b.Arch, ok)
		}
	}
}

func TestPinnedTableIsCiscos251(t *testing.T) {
	if len(Pinned) != 2 {
		t.Fatalf("%d builds", len(Pinned))
	}
	for _, b := range Pinned {
		u, err := url.Parse(b.URL)
		if err != nil || u.Host != Host || !strings.HasSuffix(u.Path, "/"+b.File+".bz2") {
			t.Errorf("%s: url %s does not name %s on %s", b.Arch, b.URL, b.File, Host)
		}
		if b.Version != "2.5.1" || b.Soname != "libopenh264.so.7" || !strings.HasPrefix(b.File, "libopenh264-2.5.1-"+b.Arch+".7.so") {
			t.Errorf("%+v", b)
		}
		for _, h := range []string{b.SHA256, b.BZ2SHA256} {
			if _, err := hex.DecodeString(h); err != nil || len(h) != 64 {
				t.Errorf("%s: bad hash %q", b.Arch, h)
			}
		}
		if !IsManaged(b.File) || IsManaged("libopenh264-2.5.0-"+b.Arch+".7.so") {
			t.Errorf("IsManaged for %s", b.File)
		}
	}
}

func TestBinaryLicenseIsCiscosTextVerbatim(t *testing.T) {
	sum := sha256.Sum256([]byte(BinaryLicense))
	if got := hex.EncodeToString(sum[:]); got != "bd9f363c5ea11ef723d0304cddacb5273c43c0e1194097c7a045d05273635418" {
		t.Fatalf("license text changed: %s", got)
	}
	for _, s := range []string{Attribution, "1. The Cisco-provided binary is separately downloaded", "4.  Any third-party software"} {
		if !strings.Contains(Licenses(), s) {
			t.Errorf("Licenses() lacks %q", s)
		}
	}
	if !strings.Contains(Notice(), ConsentQuestion) || !strings.Contains(Notice(), Attribution) || !strings.Contains(Notice(), LicenseURL) {
		t.Errorf("notice %q", Notice())
	}
}

// cisco serves bz2 for every pinned URL on a local server; the client reaches it for Host.
type cisco struct {
	srv  *httptest.Server
	body []byte
	mu   sync.Mutex
	hits int
}

func newCisco(t *testing.T, body []byte) *cisco {
	c := &cisco{body: body}
	c.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c.mu.Lock()
		c.hits++
		c.mu.Unlock()
		if r.Host != Host {
			http.Error(w, "wrong host", 400)
			return
		}
		_, _ = w.Write(c.body)
	}))
	t.Cleanup(c.srv.Close)
	return c
}

func (c *cisco) client() *http.Client {
	addr := c.srv.Listener.Addr().String()
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	return &http.Client{Transport: tr}
}

// fakeBuild is a pinned build of testdata/lib.so (made with `bzip2 -9`; Go has no compressor).
func fakeBuild(t *testing.T) (Build, []byte, []byte) {
	t.Helper()
	so, err := os.ReadFile("testdata/lib.so")
	if err != nil {
		t.Fatal(err)
	}
	bz, err := os.ReadFile("testdata/lib.so.bz2")
	if err != nil {
		t.Fatal(err)
	}
	return Build{Version: "2.5.1", Arch: "linux64", URL: "http://" + Host + "/libopenh264-2.5.1-linux64.7.so.bz2",
		SHA256: hashOf(so), BZ2SHA256: hashOf(bz), BZ2Size: int64(len(bz)), Size: int64(len(so)),
		Soname: "libopenh264.so.7", File: "libopenh264-2.5.1-linux64.7.so"}, so, bz
}

func TestFetchVerifiesAndWritesAtomically(t *testing.T) {
	b, so, bz := fakeBuild(t)
	c := newCisco(t, bz)
	dir := filepath.Join(t.TempDir(), "openh264")
	var last int64
	path, err := Fetch(context.Background(), c.client(), b, dir, func(done, total int64) { last = done })
	if err != nil {
		t.Fatal(err)
	}
	if path != filepath.Join(dir, b.File) || last != b.BZ2Size {
		t.Fatalf("path %s progress %d", path, last)
	}
	got, _ := os.ReadFile(path)
	fi, _ := os.Stat(path)
	if !bytes.Equal(got, so) || fi.Mode().Perm() != filePerm(0o644) {
		t.Fatalf("installed %d bytes mode %v", len(got), fi.Mode())
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".download-*")); len(left) != 0 {
		t.Fatalf("temporary files left: %v", left)
	}
	if err := Verify(path, b); err != nil {
		t.Fatal(err)
	}
}

func TestFetchWithAWrongHashLeavesNothing(t *testing.T) {
	b, so, bz := fakeBuild(t)
	dir := t.TempDir()
	// An older good copy under the final name goes too: the owner asked for this download.
	if err := os.WriteFile(filepath.Join(dir, b.File), so, 0o644); err != nil {
		t.Fatal(err)
	}
	tampered := append([]byte(nil), bz...)
	tampered[len(tampered)/2] ^= 1
	_, err := Fetch(context.Background(), newCisco(t, tampered).client(), b, dir, nil)
	if !errors.Is(err, ErrVerification) || err.Error() != "Download failed verification" {
		t.Fatalf("err %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("left %v", entries)
	}
	// A .bz2 that matches its own pin but holds another library is refused too.
	b.BZ2SHA256 = hashOf(tampered)
	if _, err := Fetch(context.Background(), newCisco(t, tampered).client(), b, dir, nil); !errors.Is(err, ErrVerification) {
		t.Fatalf("decompressed mismatch: %v", err)
	}
}

func TestFetchRefusesOtherHostsAndRedirects(t *testing.T) {
	b, _, bz := fakeBuild(t)
	mirror := b
	mirror.URL = "http://mirror.example.org/" + b.File + ".bz2"
	if _, err := Fetch(context.Background(), nil, mirror, t.TempDir(), nil); err == nil || !strings.Contains(err.Error(), "refusing") {
		t.Fatalf("mirror: %v", err)
	}
	redirect := httptest.NewServer(http.RedirectHandler("http://elsewhere.invalid/x", http.StatusFound))
	t.Cleanup(redirect.Close)
	c := &cisco{srv: redirect, body: bz}
	if _, err := Fetch(context.Background(), c.client(), b, t.TempDir(), nil); err == nil || !strings.Contains(err.Error(), "redirect") {
		t.Fatalf("redirect: %v", err)
	}
}

func TestVerifyDeletesACorruptedCopy(t *testing.T) {
	b, so, _ := fakeBuild(t)
	p := filepath.Join(t.TempDir(), b.File)
	_ = os.WriteFile(p, append(so[:len(so)-1:len(so)-1], 'X'), 0o644)
	if err := Verify(p, b); !errors.Is(err, ErrVerification) {
		t.Fatalf("err %v", err)
	}
	if _, err := os.Stat(p); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("corrupted copy kept: %v", err)
	}
	if err := Verify(p, b); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing: %v", err)
	}
}

type applied struct {
	mu       sync.Mutex
	allowed  bool
	verified string
	calls    int
	toggles  []bool
}

func newManager(t *testing.T) (*Manager, *applied, *cisco) {
	b, _, bz := fakeBuild(t)
	c := newCisco(t, bz)
	a := &applied{}
	m := NewFor(t.TempDir(), filepath.Join(t.TempDir(), "openh264"), b)
	m.Client = c.client()
	m.Apply = func(allowed bool, verified string) {
		a.mu.Lock()
		a.allowed, a.verified = allowed, verified
		a.calls++
		a.mu.Unlock()
	}
	m.OnToggle = func(on bool) { a.mu.Lock(); a.toggles = append(a.toggles, on); a.mu.Unlock() }
	return m, a, c
}

func TestManagerToggle(t *testing.T) {
	m, a, c := newManager(t)
	m.Start()
	if st := m.Status(); st.Choice != "" || st.Enabled || st.Installed || !a.allowed || a.verified != "" {
		t.Fatalf("fresh: %+v %+v", st, a)
	}
	// No download without the owner's yes.
	if err := m.EnableAsync(false); !errors.Is(err, ErrNeedsConsent) {
		t.Fatalf("check: %v", err)
	}
	if err := m.Enable(context.Background(), false); !errors.Is(err, ErrNeedsConsent) || c.hits != 0 {
		t.Fatalf("enable without consent: %v, %d downloads", err, c.hits)
	}
	if err := m.Enable(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	st := m.Status()
	if st.Choice != "on" || !st.Enabled || !st.Installed || st.Downloading || st.Error != "" || st.Attribution != Attribution {
		t.Fatalf("on: %+v", st)
	}
	if !a.allowed || a.verified != st.Path || len(a.toggles) != 1 || !a.toggles[0] {
		t.Fatalf("applied %+v", a)
	}
	// Off stops use (the encoder is told), keeps the file; on again does not download.
	if err := m.Disable(); err != nil {
		t.Fatal(err)
	}
	if st := m.Status(); st.Choice != "off" || st.Enabled || !st.Installed || a.allowed {
		t.Fatalf("off: %+v %+v", st, a)
	}
	if err := m.Enable(context.Background(), false); err != nil || c.hits != 1 || !a.allowed {
		t.Fatalf("re-enable: %v, %d downloads", err, c.hits)
	}
	// The choice survives a restart of the agent.
	m2 := NewFor(m.Home, m.Dir, m.Build)
	m2.Apply = func(allowed bool, verified string) { a.allowed, a.verified = allowed, verified }
	m2.Start()
	if m2.Status().Choice != "on" || !a.allowed || a.verified == "" {
		t.Fatalf("restart: %+v", m2.Status())
	}
	_ = m2.Disable()
	m3 := NewFor(m.Home, m.Dir, m.Build)
	m3.Apply = m2.Apply
	m3.Start()
	if m3.Status().Choice != "off" || a.allowed {
		t.Fatalf("restart off: %+v", m3.Status())
	}
	// Remove deletes the download and turns it off.
	if err := m.Remove(); err != nil {
		t.Fatal(err)
	}
	if st := m.Status(); st.Installed || st.Choice != "off" || a.allowed {
		t.Fatalf("removed: %+v", st)
	}
}

func TestManagerRefusesACorruptedFileAndDoesNotLoadIt(t *testing.T) {
	m, a, _ := newManager(t)
	m.Start()
	if err := m.Enable(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	_ = m.Disable()
	path := filepath.Join(m.Dir, m.Build.File)
	f, _ := os.OpenFile(path, os.O_WRONLY, 0)
	_, _ = f.WriteAt([]byte{'!'}, 10)
	_ = f.Close()
	err := m.Enable(context.Background(), false)
	if !errors.Is(err, ErrVerification) {
		t.Fatalf("enable with a corrupted file: %v", err)
	}
	st := m.Status()
	if st.Error != VerificationFailed || st.Installed || st.Choice != "off" || a.allowed {
		t.Fatalf("status %+v applied %+v", st, a)
	}
	// At start, a corrupted copy is deleted before the loader can see it; the choice stays on.
	if err := m.Enable(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(path, []byte("tampered"), 0o644)
	m2 := NewFor(m.Home, m.Dir, m.Build)
	m2.Apply = func(allowed bool, verified string) { a.allowed, a.verified = allowed, verified }
	m2.Start()
	if a.verified != "" || m2.Status().Error != VerificationFailed || m2.Status().Installed {
		t.Fatalf("start with a corrupted copy: %+v %+v", m2.Status(), a)
	}
}

func TestManagerReportsAFailedDownloadAndStaysOff(t *testing.T) {
	m, a, c := newManager(t)
	c.body = []byte("not bzip2 at all")
	m.Start()
	if err := m.Enable(context.Background(), true); !errors.Is(err, ErrVerification) {
		t.Fatalf("err %v", err)
	}
	if st := m.Status(); st.Error != VerificationFailed || st.Enabled || st.Choice != "" || len(a.toggles) != 0 {
		t.Fatalf("status %+v", st)
	}
	if entries, _ := os.ReadDir(m.Dir); len(entries) != 0 {
		t.Fatalf("left %v", entries)
	}
}

func TestUnsupportedMachine(t *testing.T) {
	m := NewFor(t.TempDir(), t.TempDir(), Build{})
	m.Apply = func(bool, string) {}
	m.Start()
	if err := m.Enable(context.Background(), true); !errors.Is(err, ErrUnsupported) {
		t.Fatal(err)
	}
	if st := m.Status(); st.Supported || st.Enabled {
		t.Fatalf("%+v", st)
	}
}

func TestManagerCreatesTheStateDirectory(t *testing.T) {
	m, a, _ := newManager(t)
	m.Home = filepath.Join(m.Home, "not", "yet")
	m.Start()
	if err := m.Enable(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(filepath.Join(m.Home, ChoiceFile)); err != nil || fi.Mode().Perm() != filePerm(0o600) || !a.allowed {
		t.Fatalf("choice file: %v %v", fi, err)
	}
}

// filePerm is the mode the file must have. Windows has no Unix modes: Go
// reports 0666 for any file that is not read-only, and the state directory
// (%LOCALAPPDATA%) keeps other users out through its inherited ACL.
func filePerm(unix os.FileMode) os.FileMode {
	if runtime.GOOS == "windows" {
		return 0o666
	}
	return unix
}
