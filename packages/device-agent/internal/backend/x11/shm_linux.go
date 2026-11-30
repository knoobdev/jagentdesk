//go:build linux

package x11

import (
	"context"
	"fmt"
	"image"
	"runtime"
	"sync"

	"github.com/jezek/xgb/shm"
	"github.com/jezek/xgb/xproto"
	"golang.org/x/image/draw"
	"golang.org/x/sys/unix"

	"jagentdesk/device-agent/internal/platform"
)

// shmBuf is a System V shared memory segment the X server writes screen pixels into (MIT-SHM).
// A core GetImage of a 1600×1000 desktop moves 6.4 MB through the X socket and took 100–180 ms in
// the Xvfb test; the live view needs a frame every 66 ms.
type shmBuf struct {
	seg  shm.Seg
	id   int
	data []byte
}

// CaptureScaled grabs the display through MIT-SHM and scales it into dst (platform.ScaledScreen).
// It answers platform.ErrUnsupported when MIT-SHM cannot be used (a remote X server, another IPC
// namespace, an unusual pixel format); the caller then falls back to Capture.
func (x *X) CaptureScaled(_ context.Context, d platform.Display, dst *image.RGBA) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.shmOff {
		return platform.ErrUnsupported
	}
	if !x.lsbFirst32() {
		x.shmOff = true
		return platform.ErrUnsupported
	}
	w, h := d.Bounds.W, d.Bounds.H
	if err := x.ensureShm(w * h * 4); err != nil {
		x.shmOff = true
		return fmt.Errorf("%w: MIT-SHM: %v", platform.ErrUnsupported, err)
	}
	if _, err := shm.GetImage(x.conn, xproto.Drawable(x.screen.Root), int16(d.Bounds.X), int16(d.Bounds.Y),
		uint16(w), uint16(h), 0xffffffff, xproto.ImageFormatZPixmap, x.shm.seg, 0).Reply(); err != nil {
		x.shmOff = true
		return fmt.Errorf("%w: MIT-SHM GetImage: %v", platform.ErrUnsupported, err)
	}
	// B G R X read as R G B A: scale with the channels swapped, then swap back in the small
	// result and make it opaque.
	src := &image.RGBA{Pix: x.shm.data[:w*h*4], Stride: w * 4, Rect: image.Rect(0, 0, w, h)}
	scaleBands(dst, src)
	p := dst.Pix
	for i := 0; i+3 < len(p); i += 4 {
		p[i], p[i+2], p[i+3] = p[i+2], p[i], 0xff
	}
	return nil
}

func (x *X) lsbFirst32() bool {
	setup := xproto.Setup(x.conn)
	if setup.ImageByteOrder != xproto.ImageOrderLSBFirst {
		return false
	}
	for _, f := range setup.PixmapFormats {
		if f.Depth == x.screen.RootDepth {
			return f.BitsPerPixel == 32 && f.ScanlinePad == 32
		}
	}
	return false
}

func (x *X) ensureShm(size int) error {
	if x.shm != nil && len(x.shm.data) >= size {
		return nil
	}
	x.releaseShm()
	if !x.shmInit {
		if err := shm.Init(x.conn); err != nil {
			return err
		}
		x.shmInit = true
	}
	id, err := unix.SysvShmGet(unix.IPC_PRIVATE, size, unix.IPC_CREAT|0o600)
	if err != nil {
		return err
	}
	data, err := unix.SysvShmAttach(id, 0, 0)
	if err != nil {
		_, _ = unix.SysvShmCtl(id, unix.IPC_RMID, nil)
		return err
	}
	seg, err := shm.NewSegId(x.conn)
	if err == nil {
		err = shm.AttachChecked(x.conn, seg, uint32(id), false).Check()
	}
	// Marked for removal now: the kernel frees it once both sides detach, even after a crash.
	_, _ = unix.SysvShmCtl(id, unix.IPC_RMID, nil)
	if err != nil {
		_ = unix.SysvShmDetach(data)
		return err
	}
	x.shm = &shmBuf{seg: seg, id: id, data: data}
	return nil
}

// releaseShm detaches the segment; callers hold x.mu.
func (x *X) releaseShm() {
	if x.shm == nil {
		return
	}
	_ = shm.DetachChecked(x.conn, x.shm.seg).Check()
	_ = unix.SysvShmDetach(x.shm.data)
	x.shm = nil
}

// scaleBands scales src into dst in horizontal bands on several cores.
func scaleBands(dst *image.RGBA, src *image.RGBA) {
	sb := src.Rect
	h := dst.Rect.Dy()
	n := min(max(runtime.GOMAXPROCS(0)/2, 1), 4, max(h/64, 1))
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		y0, y1 := h*i/n, h*(i+1)/n
		sy0 := sb.Min.Y + sb.Dy()*y0/h
		sy1 := sb.Min.Y + sb.Dy()*y1/h
		wg.Add(1)
		go func() {
			defer wg.Done()
			draw.ApproxBiLinear.Scale(dst, image.Rect(0, y0, dst.Rect.Dx(), y1), src, image.Rect(sb.Min.X, sy0, sb.Max.X, sy1), draw.Src, nil)
		}()
	}
	wg.Wait()
}
