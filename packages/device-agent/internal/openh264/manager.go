package openh264

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"jagentdesk/device-agent/internal/state"
)

// ChoiceFile is the owner's choice in the agent's state directory. No file means the owner never
// chose: an OpenH264 they installed by hand is used as before ADR-0077, the downloaded copy only
// if it verifies, and nothing is downloaded.
const ChoiceFile = "openh264.json"

var (
	// ErrNeedsConsent is an enable that would download without the owner having said yes.
	ErrNeedsConsent = errors.New("turning on H.264 downloads OpenH264 from Cisco; confirm first")
	// ErrBusy is a second request while a download runs.
	ErrBusy = errors.New("OpenH264 is downloading")
	// ErrUnsupported is an OS or architecture without a Cisco binary in the table.
	ErrUnsupported = errors.New("OpenH264 downloads are only for Linux on x86-64 and arm64")
)

// DataDir is where downloads go: $XDG_DATA_HOME/jagentdesk/openh264, else
// ~/.local/share/jagentdesk/openh264.
func DataDir() string {
	data := os.Getenv("XDG_DATA_HOME")
	if data == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		data = filepath.Join(home, ".local", "share")
	}
	return filepath.Join(data, "jagentdesk", "openh264")
}

// IsManaged reports whether name is a file this package writes (a pinned library or a download in
// progress). The loader treats every other libopenh264* in DataDir as installed by hand.
func IsManaged(name string) bool {
	if strings.HasPrefix(name, ".download-") {
		return true
	}
	for _, b := range Pinned {
		if name == b.File {
			return true
		}
	}
	return false
}

// Status is what the tray, the owner page and `openh264 status` show.
type Status struct {
	Supported bool   `json:"supported"`
	Version   string `json:"version,omitempty"`
	Arch      string `json:"arch,omitempty"`
	// Choice is "on", "off" or "" (never chosen).
	Choice string `json:"choice"`
	// Enabled: the live view may use OpenH264 now.
	Enabled bool `json:"enabled"`
	// Installed: the pinned, verified download is on disk at Path.
	Installed bool   `json:"installed"`
	Path      string `json:"path,omitempty"`
	// Library is the OpenH264 the encoder loaded, downloaded or installed by hand ("" none).
	Library string `json:"library,omitempty"`
	// Busy: turning on is in progress (verifying or downloading); Downloading: the download part.
	Busy        bool `json:"busy"`
	Downloading bool `json:"downloading"`
	// Progress is the download's percent.
	Progress    int    `json:"progress,omitempty"`
	Error       string `json:"error,omitempty"`
	Attribution string `json:"attribution"`
}

// Manager owns the choice and the download. Set the fields before Start.
type Manager struct {
	// Home is the agent's state directory (ChoiceFile).
	Home string
	// Dir is the download directory (DataDir()).
	Dir    string
	Build  Build
	Client *http.Client
	// Apply hands the decision to the encoder: whether OpenH264 may be used, and the verified
	// downloaded file ("" when there is none). Required.
	Apply func(allowed bool, verified string)
	// Library reports the OpenH264 the encoder has loaded or can load ("" none). Optional.
	Library func() string
	// OnToggle runs after the codec was turned on or off (the agent sends device.update and, on
	// off, moves running H.264 streams to JPEG). OnStatus runs after any status change (the tray).
	// Both run on the caller's goroutine or the download's; neither may call back into Enable.
	OnToggle func(enabled bool)
	OnStatus func()

	mu          sync.Mutex
	supported   bool
	choice      string
	busy        bool
	downloading bool
	progress    int
	err         string
}

// New is a Manager for this machine.
func New(home string) *Manager {
	b, ok := Current()
	return &Manager{Home: home, Dir: DataDir(), Build: b, supported: ok}
}

// NewFor is a Manager for a given build (tests, and the CLI when the agent is not running).
func NewFor(home, dir string, b Build) *Manager {
	return &Manager{Home: home, Dir: dir, Build: b, supported: b.File != ""}
}

func (m *Manager) path() string { return filepath.Join(m.Dir, m.Build.File) }

func (m *Manager) readChoice() string {
	b, err := os.ReadFile(filepath.Join(m.Home, ChoiceFile))
	if err != nil {
		return ""
	}
	var f struct {
		Enabled *bool `json:"enabled"`
	}
	if json.Unmarshal(b, &f) != nil || f.Enabled == nil {
		return ""
	}
	if *f.Enabled {
		return "on"
	}
	return "off"
}

func (m *Manager) saveChoice(on bool) error {
	// The CLI may run before the agent ever created its state directory.
	if err := os.MkdirAll(m.Home, 0o700); err != nil {
		return err
	}
	return state.WriteJSON(filepath.Join(m.Home, ChoiceFile), map[string]bool{"enabled": on})
}

// Start reads the choice and applies it. A downloaded copy that no longer matches the pin is
// deleted here and never reaches the loader.
func (m *Manager) Start() {
	m.mu.Lock()
	m.choice = m.readChoice()
	choice := m.choice
	m.mu.Unlock()
	if choice == "off" {
		m.apply(false, "")
		return
	}
	m.apply(true, m.verified())
}

// verified returns the pinned file when it is present and matches; a mismatch deletes it and is
// reported in the status.
func (m *Manager) verified() string {
	if !m.supported {
		return ""
	}
	err := Verify(m.path(), m.Build)
	if err == nil {
		return m.path()
	}
	if errors.Is(err, ErrVerification) {
		m.setErr(VerificationFailed)
	}
	return ""
}

func (m *Manager) apply(allowed bool, verified string) {
	if m.Apply != nil {
		m.Apply(allowed, verified)
	}
}

func (m *Manager) setErr(s string) {
	m.mu.Lock()
	m.err = s
	m.mu.Unlock()
}

func (m *Manager) status() {
	if m.OnStatus != nil {
		m.OnStatus()
	}
}

// NeedsDownload reports whether turning on would download (the pinned file is not there).
func (m *Manager) NeedsDownload() bool {
	_, err := os.Stat(m.path())
	return m.supported && err != nil
}

// Enable turns the codec on, downloading it first when it is not on disk (only with consent). It
// blocks for the download; run it on a goroutine from the UI. A failed download or verification
// leaves the codec as it was and the reason in the status.
func (m *Manager) Enable(ctx context.Context, consented bool) error {
	if err := m.begin(consented); err != nil {
		return err
	}
	return m.enable(ctx, consented)
}

// EnableAsync is Enable on a goroutine; a refusal (no consent for a download, busy, unsupported)
// comes back right away, and the status shows the download from the moment it returns.
func (m *Manager) EnableAsync(consented bool) error {
	if err := m.begin(consented); err != nil {
		return err
	}
	go func() { _ = m.enable(context.Background(), consented) }()
	return nil
}

func (m *Manager) begin(consented bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	switch {
	case !m.supported:
		return ErrUnsupported
	case m.busy:
		return ErrBusy
	case !consented && m.NeedsDownload():
		return ErrNeedsConsent
	}
	m.busy, m.progress, m.err = true, 0, ""
	return nil
}

func (m *Manager) enable(ctx context.Context, consented bool) error {
	defer func() {
		m.mu.Lock()
		m.busy, m.downloading = false, false
		m.mu.Unlock()
		m.status()
	}()
	path := m.path()
	err := Verify(path, m.Build)
	switch {
	case err == nil:
	case errors.Is(err, os.ErrNotExist):
		if !consented {
			return ErrNeedsConsent
		}
		m.mu.Lock()
		m.downloading = true
		m.mu.Unlock()
		m.status()
		path, err = Fetch(ctx, m.Client, m.Build, m.Dir, func(done, total int64) {
			p := int(done * 100 / max(total, 1))
			m.mu.Lock()
			changed := p != m.progress
			m.progress = p
			m.mu.Unlock()
			if changed {
				m.status()
			}
		})
		if err != nil {
			m.setErr(err.Error())
			return err
		}
	default:
		m.setErr(err.Error())
		return err
	}
	if err := m.saveChoice(true); err != nil {
		m.setErr(err.Error())
		return err
	}
	m.mu.Lock()
	m.choice = "on"
	m.mu.Unlock()
	m.apply(true, path)
	if m.OnToggle != nil {
		m.OnToggle(true)
	}
	return nil
}

// Disable stops using OpenH264 (downloaded or installed by hand) and keeps the file, so turning
// it on again does not download.
func (m *Manager) Disable() error {
	if err := m.saveChoice(false); err != nil {
		return err
	}
	m.mu.Lock()
	m.choice, m.err = "off", ""
	m.mu.Unlock()
	m.apply(false, "")
	if m.OnToggle != nil {
		m.OnToggle(false)
	}
	m.status()
	return nil
}

// Remove turns the codec off and deletes the downloaded file. A library installed by hand stays
// where the owner put it.
func (m *Manager) Remove() error {
	m.mu.Lock()
	busy := m.busy
	m.mu.Unlock()
	if busy {
		return ErrBusy
	}
	if err := m.Disable(); err != nil {
		return err
	}
	if !m.supported {
		return nil
	}
	if err := os.Remove(m.path()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	leftovers, _ := filepath.Glob(filepath.Join(m.Dir, ".download-*"))
	for _, p := range leftovers {
		_ = os.Remove(p)
	}
	m.status()
	return nil
}

// Status is the current state.
func (m *Manager) Status() Status {
	m.mu.Lock()
	st := Status{Supported: m.supported, Version: m.Build.Version, Arch: m.Build.Arch, Choice: m.choice,
		Busy: m.busy, Downloading: m.downloading, Progress: m.progress, Error: m.err, Attribution: Attribution}
	m.mu.Unlock()
	if !st.Supported {
		return st
	}
	if _, err := os.Stat(m.path()); err == nil {
		st.Installed, st.Path = true, m.path()
	}
	if st.Choice != "off" && m.Library != nil {
		st.Library = m.Library()
	}
	st.Enabled = st.Choice == "on" || (st.Choice == "" && st.Library != "")
	return st
}
