// Package video turns captured frames into the H.264 stream of the live view (ADR-0076,
// docs/remote-devices-protocol.md § H.264 video). Encoders come from the operating system only:
// Media Foundation (Windows), VideoToolbox (macOS), VAAPI or Cisco's OpenH264 binary loaded at run
// time (Linux). No x264/FFmpeg code is linked. Each OS file registers its backends in init();
// everything here is OS-independent and unit-tested with a fake backend.
package video

import (
	"errors"
	"fmt"
	"image"
	"log/slog"
	"sync"
	"time"
)

// Config opens an encoder. Width and Height are even.
type Config struct {
	Width, Height int
	FPS           float64
	Kbps          int
	// KeyframeInterval is the longest gap between IDRs the encoder may produce on its own; the
	// stream forces IDRs itself too.
	KeyframeInterval time.Duration
}

// Info describes a running encoder for stats and the start response.
type Info struct {
	API      string
	Hardware bool
	Profile  string
}

// Encoder is one open H.264 encoder. Calls come from one goroutine.
type Encoder interface {
	// Encode takes the top-left Width×Height pixels of img. The result is one Annex-B access unit,
	// or nil when the encoder skipped the frame (its own rate control). forceKey asks for an IDR.
	// pts increases.
	Encode(img *image.RGBA, pts time.Duration, forceKey bool) ([]byte, error)
	// SetRate changes the target bitrate and frame rate without a new keyframe.
	SetRate(kbps int, fps float64) error
	Info() Info
	Close() error
}

// Capability is what a backend announces in device.hello `features.videoEncoders`.
type Capability struct {
	Codec     string   `json:"codec"`
	API       string   `json:"api"`
	Hardware  bool     `json:"hardware"`
	Profiles  []string `json:"profiles,omitempty"`
	MaxWidth  int      `json:"maxWidth,omitempty"`
	MaxHeight int      `json:"maxHeight,omitempty"`
	MaxFPS    float64  `json:"maxFps,omitempty"`
}

// Backend is one way to get an encoder on this OS.
type Backend interface {
	Name() string
	// Probe checks, cheaply and without side effects, whether this backend can encode here.
	Probe() (Capability, error)
	Open(cfg Config) (Encoder, error)
}

var (
	regMu    sync.Mutex
	registry []Backend
	probed   []probeResult
	probeAt  time.Time
)

type probeResult struct {
	backend Backend
	cap     Capability
}

// Register adds a backend; earlier ones are preferred.
func Register(b Backend) {
	regMu.Lock()
	defer regMu.Unlock()
	registry = append(registry, b)
	probeAt = time.Time{}
}

// Unregister removes one backend (tests, a backend that keeps crashing).
func Unregister(b Backend) {
	regMu.Lock()
	defer regMu.Unlock()
	for i, r := range registry {
		if r == b {
			registry = append(registry[:i:i], registry[i+1:]...)
			break
		}
	}
	probeAt = time.Time{}
}

// ReplaceBackends swaps the whole registry and returns the previous one (tests that must not
// reach the OS encoders).
func ReplaceBackends(bs ...Backend) []Backend {
	regMu.Lock()
	defer regMu.Unlock()
	prev := registry
	registry, probed, probeAt = append([]Backend(nil), bs...), nil, time.Time{}
	return prev
}

// Backends lists the registered backends, best first.
func Backends() []Backend {
	regMu.Lock()
	defer regMu.Unlock()
	return append([]Backend(nil), registry...)
}

// resetRegistry removes every backend (tests).
func resetRegistry() {
	regMu.Lock()
	defer regMu.Unlock()
	registry, probed, probeAt = nil, nil, time.Time{}
}

// Disabled turns H.264 off (JAGENTDESK_DEVICE_VIDEO=off, or a backend that keeps failing).
var Disabled bool

// Available lists the backends that work here, best first. The probe result is cached for a
// minute: hello and update ask for it, and probing loads OS libraries.
func Available(log *slog.Logger) []Capability {
	regMu.Lock()
	defer regMu.Unlock()
	if Disabled {
		return nil
	}
	if probeAt.IsZero() || time.Since(probeAt) > time.Minute {
		probed = probed[:0]
		for _, b := range registry {
			c, err := b.Probe()
			if err != nil {
				if log != nil {
					log.Debug("video encoder unavailable", "backend", b.Name(), "err", err)
				}
				continue
			}
			probed = append(probed, probeResult{b, c})
		}
		probeAt = time.Now()
	}
	out := make([]Capability, 0, len(probed))
	for _, p := range probed {
		out = append(out, p.cap)
	}
	return out
}

// ErrNoEncoder means no backend could open an encoder; the stream falls back to JPEG.
var ErrNoEncoder = errors.New("no H.264 encoder available")

// Open opens the first backend that works for cfg, trying hardware first, and reports every
// failure so the stream can log why it fell back.
func Open(cfg Config, log *slog.Logger) (Encoder, error) {
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width%2 != 0 || cfg.Height%2 != 0 {
		return nil, fmt.Errorf("bad picture size %dx%d", cfg.Width, cfg.Height)
	}
	caps := Available(log)
	regMu.Lock()
	candidates := append([]probeResult(nil), probed...)
	regMu.Unlock()
	if len(caps) == 0 {
		return nil, ErrNoEncoder
	}
	var errs []error
	for _, p := range candidates {
		if p.cap.MaxWidth > 0 && (cfg.Width > p.cap.MaxWidth || cfg.Height > p.cap.MaxHeight) {
			errs = append(errs, fmt.Errorf("%s: %dx%d is above %dx%d", p.backend.Name(), cfg.Width, cfg.Height, p.cap.MaxWidth, p.cap.MaxHeight))
			continue
		}
		enc, err := p.backend.Open(cfg)
		if err == nil {
			return enc, nil
		}
		errs = append(errs, fmt.Errorf("%s: %w", p.backend.Name(), err))
	}
	return nil, errors.Join(append([]error{ErrNoEncoder}, errs...)...)
}
