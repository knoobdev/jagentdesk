// Package state persists the device agent's identity, pairing and the
// owner's settings as 0600 JSON files written atomically.
package state

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
)

// AccessMode is the owner's choice for control sessions (spec 45.1).
type AccessMode string

const (
	AskEachTime AccessMode = "ask"
	Unattended  AccessMode = "unattended"
)

// Settings are chosen by the device owner on the device and never by the daemon.
type Settings struct {
	DeviceName        string     `json:"deviceName"`
	AccessMode        AccessMode `json:"accessMode"`
	AllowShell        bool       `json:"allowShell"`
	AllowFileTransfer bool       `json:"allowFileTransfer"`
	// AllowClipboard shares the clipboard with the host while it watches (ADR-0076 §2). Off by
	// default.
	AllowClipboard bool `json:"allowClipboard"`
	// FileRoots limits file transfer; empty means the owner's home directory.
	FileRoots []string `json:"fileRoots,omitempty"`
	// AutoUpdate installs verified releases announced by the paired daemon.
	AutoUpdate bool `json:"autoUpdate"`
	// IOSHost turns on iPhone/iPad host mode (macOS/Linux).
	IOSHost bool `json:"iosHost"`
	// Completed is false until the owner finished first-run setup.
	Completed bool `json:"completed"`
}

// Pairing is the daemon this device belongs to.
type Pairing struct {
	ServerID           string `json:"serverId"`
	DaemonPublicKeyB64 string `json:"daemonPublicKeyB64"`
	RelayEndpoint      string `json:"relayEndpoint"`
	RelayUseTLS        bool   `json:"relayUseTls"`
	DeviceID           string `json:"deviceId,omitempty"`
	HostName           string `json:"hostName,omitempty"`
	PairedAtMs         int64  `json:"pairedAtMs"`
}

type identityFile struct {
	PrivateKeyB64 string `json:"privateKeyB64"`
}

// Store is the agent's state directory.
type Store struct {
	Dir string
	mu  sync.Mutex
}

// DefaultDir is the per-user state directory.
func DefaultDir() string {
	if d := os.Getenv("JAGENTDESK_DEVICE_HOME"); d != "" {
		return d
	}
	switch runtime.GOOS {
	case "darwin":
		home, _ := os.UserHomeDir()
		return filepath.Join(home, "Library", "Application Support", "JAgentDesk Device Agent")
	case "windows":
		if d := os.Getenv("LOCALAPPDATA"); d != "" {
			return filepath.Join(d, "JAgentDesk Device Agent")
		}
	}
	if d := os.Getenv("XDG_CONFIG_HOME"); d != "" {
		return filepath.Join(d, "jagentdesk-device-agent")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "jagentdesk-device-agent")
}

func Open(dir string) (*Store, error) {
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("state dir must be absolute: %q", dir)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &Store{Dir: dir}, nil
}

func (s *Store) path(name string) string { return filepath.Join(s.Dir, name) }

// WriteJSON writes v atomically with mode 0600.
func WriteJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil && runtime.GOOS != "windows" {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(append(b, '\n')); err != nil {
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

func readJSON(path string, v any) (bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, json.Unmarshal(b, v)
}

// Identity returns the device's Ed25519 signing key, creating it once.
func (s *Store) Identity() (ed25519.PrivateKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var f identityFile
	ok, err := readJSON(s.path("device-key.json"), &f)
	if err != nil {
		return nil, err
	}
	if ok {
		seed, err := base64.StdEncoding.DecodeString(f.PrivateKeyB64)
		if err != nil || len(seed) != ed25519.SeedSize {
			return nil, errors.New("device-key.json is corrupt")
		}
		return ed25519.NewKeyFromSeed(seed), nil
	}
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	f.PrivateKeyB64 = base64.StdEncoding.EncodeToString(priv.Seed())
	if err := WriteJSON(s.path("device-key.json"), f); err != nil {
		return nil, err
	}
	return priv, nil
}

func DefaultSettings() Settings {
	name, _ := os.Hostname()
	if name == "" {
		name = runtime.GOOS + " device"
	}
	return Settings{DeviceName: name, AccessMode: AskEachTime, AllowShell: false, AllowFileTransfer: false, AutoUpdate: true}
}

func (s *Store) Settings() (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := DefaultSettings()
	_, err := readJSON(s.path("settings.json"), &st)
	if st.AccessMode != Unattended {
		st.AccessMode = AskEachTime
	}
	return st, err
}

func (s *Store) SaveSettings(st Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if st.AccessMode != Unattended {
		st.AccessMode = AskEachTime
	}
	return WriteJSON(s.path("settings.json"), st)
}

func (s *Store) Pairing() (*Pairing, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var p Pairing
	ok, err := readJSON(s.path("pairing.json"), &p)
	if err != nil || !ok {
		return nil, err
	}
	return &p, nil
}

func (s *Store) SavePairing(p *Pairing) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p == nil {
		err := os.Remove(s.path("pairing.json"))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	return WriteJSON(s.path("pairing.json"), p)
}

// PublicKeyB64 is the standard base64 of the raw 32-byte Ed25519 public key.
func PublicKeyB64(k ed25519.PrivateKey) string {
	return base64.StdEncoding.EncodeToString(k.Public().(ed25519.PublicKey))
}
