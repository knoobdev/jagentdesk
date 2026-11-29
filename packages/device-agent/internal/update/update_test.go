package update

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"jagentdesk/device-agent/internal/sysinfo"
)

func TestNewer(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"0.13.0", "0.12.5", true}, {"0.12.5", "0.12.5", false}, {"0.12.5", "0.13.0", false}, {"1.0.0", "1.0.0-beta.1", true}, {"0.12.10", "0.12.9", true}} {
		if Newer(c.a, c.b) != c.want {
			t.Fatalf("%s vs %s", c.a, c.b)
		}
	}
}

func tgz(name string, body []byte) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	_ = tw.WriteHeader(&tar.Header{Name: "pkg/" + name, Mode: 0o755, Size: int64(len(body)), Typeflag: tar.TypeReg})
	_, _ = tw.Write(body)
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

func TestSignedUpdateReplacesBinary(t *testing.T) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" {
		t.Skip("archive layout differs")
	}
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	oldKey, oldVer := PublicKey, sysinfo.Version
	PublicKey, sysinfo.Version = base64.StdEncoding.EncodeToString(pub), "0.12.5"
	defer func() { PublicKey, sysinfo.Version = oldKey, oldVer }()

	newBin := []byte("#!/bin/sh\necho new\n")
	archive := ArchiveName("0.13.0")
	var data []byte
	if runtime.GOOS == "linux" {
		data = tgz("jagentdesk-device-agent", newBin)
	} else {
		data = zipWith(t, "jagentdesk-device-agent", newBin)
	}
	sum := sha256.Sum256(data)
	sums := []byte(fmt.Sprintf("%s  %s\n", hex.EncodeToString(sum[:]), archive))
	sig := ed25519.Sign(priv, sums)
	tamper := false
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/repos/"+Repo+"/releases/latest", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"tag_name": "v0.13.0", "assets": []map[string]any{
			{"name": archive, "browser_download_url": srv.URL + "/a"},
			{"name": ChecksumsName("0.13.0"), "browser_download_url": srv.URL + "/s"},
			{"name": ChecksumsName("0.13.0") + ".sig", "browser_download_url": srv.URL + "/sig"},
		}})
	})
	mux.HandleFunc("/a", func(w http.ResponseWriter, r *http.Request) {
		if tamper {
			_, _ = w.Write(append([]byte(nil), append(data, 0)...))
			return
		}
		_, _ = w.Write(data)
	})
	mux.HandleFunc("/s", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(sums) })
	mux.HandleFunc("/sig", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(sig) })
	srv = httptest.NewServer(mux)
	defer srv.Close()

	exe := filepath.Join(t.TempDir(), "jagentdesk-device-agent")
	_ = os.WriteFile(exe, []byte("old"), 0o755)
	exited := false
	cfg := Config{API: srv.URL, Exe: exe, Exit: func() { exited = true }}

	tamper = true
	if err := Check(context.Background(), cfg); err == nil {
		t.Fatal("tampered archive accepted")
	}
	if b, _ := os.ReadFile(exe); string(b) != "old" {
		t.Fatal("binary replaced by a tampered archive")
	}
	tamper = false
	if err := Check(context.Background(), cfg); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(exe); !bytes.Equal(b, newBin) || !exited {
		t.Fatalf("not replaced: %q", b)
	}
	PublicKey = ""
	sysinfo.Version = "0.12.5"
	if err := Check(context.Background(), cfg); !errors.Is(err, ErrUnsigned) {
		t.Fatalf("unsigned build installed an update: %v", err)
	}
}
