//go:build !linux

package video

// OpenH264Library is Linux-only (the OpenH264 backend); other OSes use their own encoder.
func OpenH264Library() string { return "" }
