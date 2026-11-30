//go:build !linux

package x11

// shmBuf exists on Linux only (MIT-SHM capture).
type shmBuf struct{}

func (x *X) releaseShm() {}
