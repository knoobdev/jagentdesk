package video

import (
	"sync"
	"time"
)

// The owner's OpenH264 switch (ADR-0077; internal/openh264 decides, the Linux loader obeys). Off,
// the backend probes and opens nothing, so device.hello/update stop offering H.264 and the next
// live.start streams JPEG; a library already loaded stays mapped but unused (unloading code that
// its own threads may still run is how the agent crashed before, see live_video.go). Compiled on
// every OS so callers need no build tags; only Linux has the backend.

var oh264Policy = struct {
	mu       sync.Mutex
	allowed  bool
	verified string
}{allowed: true}

// SetOpenH264 sets whether OpenH264 may be used and which downloaded file passed the pinned
// hash ("" none; libraries the owner installed by hand are still looked up). The encoder list is
// probed again on the next Available.
func SetOpenH264(allowed bool, verified string) {
	oh264Policy.mu.Lock()
	oh264Policy.allowed, oh264Policy.verified = allowed, verified
	oh264Policy.mu.Unlock()
	regMu.Lock()
	probeAt = time.Time{}
	regMu.Unlock()
}

func openH264Policy() (allowed bool, verified string) {
	oh264Policy.mu.Lock()
	defer oh264Policy.mu.Unlock()
	return oh264Policy.allowed, oh264Policy.verified
}
