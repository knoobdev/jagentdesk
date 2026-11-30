//go:build windows

package windows

import (
	"errors"
	"fmt"
	"image"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"jagentdesk/device-agent/internal/platform"
	"jagentdesk/device-agent/internal/wincom"
)

// DXGI Desktop Duplication for the live view (ADR-0076): the compositor hands over each new
// desktop image as a GPU texture, so a frame costs one GPU copy and one mapped read instead of a
// GDI blit of the whole screen. It is the first choice in CaptureScaled; GDI StretchBlt stays the
// fallback because duplication is unavailable in some sessions (RDP before Windows 10 2004, a
// Basic Display Adapter, rotated outputs we do not handle, more than four duplicators per output)
// and is lost on every desktop switch (UAC prompt, lock screen, resolution change).
//
// Fallback rules:
//   - DXGI_ERROR_WAIT_TIMEOUT (nothing changed): the last staged frame is returned again.
//   - DXGI_ERROR_ACCESS_LOST: the duplication is rebuilt once, right away.
//   - E_ACCESSDENIED (secure desktop): this frame goes to GDI; duplication is retried next frame.
//   - Anything else, or a rebuild that fails: this frame goes to GDI; after three failures in a row
//     DXGI is left alone for five minutes.
//   - Unused for 10 s: the duplication and its textures are released.
//
// Vtable slots follow the IDL order (dxgi.idl, dxgi1_2.idl, d3d11.idl): IDXGIObject 3..6,
// IDXGIFactory 7..11 + EnumAdapters1 12, IDXGIAdapter EnumOutputs 7, IDXGIOutput GetDesc 7,
// IDXGIOutput1 DuplicateOutput 22, IDXGIOutputDuplication AcquireNextFrame 8 / ReleaseFrame 14,
// ID3D11Device CreateTexture2D 5, ID3D11DeviceContext Map 14 / Unmap 15 / CopyResource 47,
// ID3D11Texture2D GetDesc 10.

var (
	dxgiDLL  = windows.NewLazySystemDLL("dxgi.dll")
	d3d11DLL = windows.NewLazySystemDLL("d3d11.dll")

	pCreateDXGIFactory1 = dxgiDLL.NewProc("CreateDXGIFactory1")
	pD3D11CreateDevice  = d3d11DLL.NewProc("D3D11CreateDevice")

	iidIDXGIFactory1   = wincom.GUID("770aae78-f26f-4dba-a829-253c83d1b387")
	iidIDXGIOutput1    = wincom.GUID("00cddea8-939b-4b83-a340-a685226666cc")
	iidID3D11Texture2D = wincom.GUID("6f15aaf2-d208-4e89-9ab4-489535d34f9c")
)

const (
	dxgiErrorNotFound    = 0x887A0002
	dxgiErrorAccessLost  = 0x887A0026
	dxgiErrorWaitTimeout = 0x887A0027
	eAccessDenied        = 0x80070005

	dxgiFormatB8G8R8A8 = 87
	d3d11UsageStaging  = 3
	d3d11CPUAccessRead = 0x20000
	d3d11MapRead       = 1
	d3d11CreateBGRA    = 0x20
	d3d11SDKVersion    = 7

	dxgiRotationUnspecified = 0
	dxgiRotationIdentity    = 1

	dxgiIdleClose     = 10 * time.Second
	dxgiFailuresLimit = 3
	dxgiBackoff       = 5 * time.Minute
)

type dxgiOutputDesc struct {
	DeviceName [32]uint16
	Coords     rect
	Attached   int32
	Rotation   uint32
	Monitor    uintptr
}

type dxgiFrameInfo struct {
	LastPresentTime     int64
	LastMouseUpdateTime int64
	AccumulatedFrames   uint32
	RectsCoalesced      int32
	ProtectedMasked     int32
	PointerX, PointerY  int32
	PointerVisible      int32
	TotalMetadataSize   uint32
	PointerShapeSize    uint32
}

type texture2DDesc struct {
	Width, Height, MipLevels, ArraySize, Format uint32
	SampleCount, SampleQuality                  uint32
	Usage, BindFlags, CPUAccessFlags, MiscFlags uint32
}

type mappedSubresource struct {
	Data       unsafe.Pointer
	RowPitch   uint32
	DepthPitch uint32
}

// duplication is one output's duplication with its device and staging texture.
type duplication struct {
	name    string
	bounds  platform.Rect
	device  unsafe.Pointer // ID3D11Device
	ctx     unsafe.Pointer // ID3D11DeviceContext
	dup     unsafe.Pointer // IDXGIOutputDuplication
	staging unsafe.Pointer // ID3D11Texture2D, CPU readable
	sw, sh  int
	staged  bool // staging holds a desktop image
	lastUse time.Time
}

func (d *duplication) release() {
	wincom.Release(d.staging)
	wincom.Release(d.dup)
	wincom.Release(d.ctx)
	wincom.Release(d.device)
	d.staging, d.dup, d.ctx, d.device = nil, nil, nil, nil
	d.staged = false
}

// dxgiCapture owns every duplication; all DXGI/D3D calls run on its COM thread.
type dxgiCapture struct {
	mu        sync.Mutex
	thread    *wincom.Thread
	dups      map[string]*duplication
	failures  int
	offUntil  time.Time
	janitorOn bool
}

var errDXGIOff = errors.New("dxgi: backing off after repeated failures")

// capture fills dst with display d. Any error means: use GDI for this frame.
func (c *dxgiCapture) capture(d platform.Display, dst *image.RGBA) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Now().Before(c.offUntil) {
		return errDXGIOff
	}
	if dxgiDLL.Load() != nil || d3d11DLL.Load() != nil {
		c.offUntil = time.Now().Add(24 * time.Hour)
		return errors.New("dxgi: not available")
	}
	if c.thread == nil {
		c.thread = wincom.NewThread()
		c.dups = map[string]*duplication{}
	}
	var err error
	c.thread.Do(func() { err = c.captureOn(d, dst) })
	if err != nil && !wincom.Is(err, eAccessDenied) {
		c.failures++
		if c.failures >= dxgiFailuresLimit {
			c.offUntil = time.Now().Add(dxgiBackoff)
			c.failures = 0
			c.thread.Do(c.releaseAll)
		}
	} else if err == nil {
		c.failures = 0
	}
	if !c.janitorOn {
		c.janitorOn = true
		go c.janitor()
	}
	return err
}

func (c *dxgiCapture) captureOn(d platform.Display, dst *image.RGBA) error {
	key := d.Name + "|" + fmt.Sprint(d.Bounds)
	dp := c.dups[key]
	for attempt := 0; attempt < 2; attempt++ {
		if dp == nil || dp.dup == nil {
			var err error
			if dp, err = openDuplication(d); err != nil {
				return err
			}
			c.dups[key] = dp
		}
		dp.lastUse = time.Now()
		err := dp.grab(dst)
		if wincom.Is(err, dxgiErrorAccessLost) {
			dp.release()
			delete(c.dups, key)
			dp = nil
			continue
		}
		return err
	}
	return errors.New("dxgi: duplication lost twice")
}

func (c *dxgiCapture) releaseAll() {
	for k, dp := range c.dups {
		dp.release()
		delete(c.dups, k)
	}
}

// janitor releases duplications nobody used for dxgiIdleClose, and stops when none is left.
func (c *dxgiCapture) janitor() {
	for {
		time.Sleep(2 * time.Second)
		c.mu.Lock()
		c.thread.Do(func() {
			for k, dp := range c.dups {
				if time.Since(dp.lastUse) > dxgiIdleClose {
					dp.release()
					delete(c.dups, k)
				}
			}
		})
		if len(c.dups) == 0 {
			c.janitorOn = false
			c.mu.Unlock()
			return
		}
		c.mu.Unlock()
	}
}

// findOutput returns the IDXGIOutput (one reference) and its adapter (one reference) showing d:
// same GDI device name (\\.\DISPLAYn), or failing that the same desktop rectangle.
func findOutput(d platform.Display) (adapter, output unsafe.Pointer, desc dxgiOutputDesc, err error) {
	var factory unsafe.Pointer
	r, _, _ := pCreateDXGIFactory1.Call(uintptr(unsafe.Pointer(&iidIDXGIFactory1)), uintptr(unsafe.Pointer(&factory)))
	if err := wincom.HR(r); err != nil {
		return nil, nil, desc, fmt.Errorf("dxgi: CreateDXGIFactory1: %w", err)
	}
	defer wincom.Release(factory)
	var byRect struct {
		adapter, output unsafe.Pointer
		desc            dxgiOutputDesc
	}
	for i := uintptr(0); ; i++ {
		var a unsafe.Pointer
		if err := wincom.CallHR(factory, 12, i, uintptr(unsafe.Pointer(&a))); err != nil {
			break // DXGI_ERROR_NOT_FOUND ends the list
		}
		for j := uintptr(0); ; j++ {
			var o unsafe.Pointer
			if err := wincom.CallHR(a, 7, j, uintptr(unsafe.Pointer(&o))); err != nil {
				break
			}
			var od dxgiOutputDesc
			_ = wincom.CallHR(o, 7, uintptr(unsafe.Pointer(&od)))
			name := windows.UTF16ToString(od.DeviceName[:])
			rectMatch := int(od.Coords.Left) == d.Bounds.X && int(od.Coords.Top) == d.Bounds.Y &&
				int(od.Coords.Right-od.Coords.Left) == d.Bounds.W && int(od.Coords.Bottom-od.Coords.Top) == d.Bounds.H
			if d.Name != "" && strings.EqualFold(name, d.Name) {
				if byRect.output != nil {
					wincom.Release(byRect.output)
					wincom.Release(byRect.adapter)
				}
				return a, o, od, nil
			}
			if rectMatch && byRect.output == nil {
				wincom.Call(a, 1) // AddRef: byRect keeps its own reference
				byRect.adapter, byRect.output, byRect.desc = a, o, od
				continue
			}
			wincom.Release(o)
		}
		wincom.Release(a)
	}
	if byRect.output != nil {
		return byRect.adapter, byRect.output, byRect.desc, nil
	}
	return nil, nil, desc, fmt.Errorf("dxgi: no output for display %q", d.Name)
}

func openDuplication(d platform.Display) (*duplication, error) {
	adapter, output, desc, err := findOutput(d)
	if err != nil {
		return nil, err
	}
	defer wincom.Release(adapter)
	defer wincom.Release(output)
	if desc.Rotation != dxgiRotationIdentity && desc.Rotation != dxgiRotationUnspecified {
		return nil, errors.New("dxgi: rotated output")
	}
	dp := &duplication{name: d.Name, bounds: d.Bounds}
	const driverUnknown = 0 // required when an adapter is given
	r, _, _ := pD3D11CreateDevice.Call(uintptr(adapter), driverUnknown, 0, d3d11CreateBGRA, 0, 0, d3d11SDKVersion,
		uintptr(unsafe.Pointer(&dp.device)), 0, uintptr(unsafe.Pointer(&dp.ctx)))
	if err := wincom.HR(r); err != nil {
		return nil, fmt.Errorf("dxgi: D3D11CreateDevice: %w", err)
	}
	out1, err := wincom.QueryInterface(output, &iidIDXGIOutput1)
	if err != nil {
		dp.release()
		return nil, fmt.Errorf("dxgi: IDXGIOutput1: %w", err)
	}
	defer wincom.Release(out1)
	if err := wincom.CallHR(out1, 22, uintptr(dp.device), uintptr(unsafe.Pointer(&dp.dup))); err != nil {
		dp.release()
		return nil, fmt.Errorf("dxgi: DuplicateOutput: %w", err)
	}
	return dp, nil
}

// grab copies the newest desktop image into the staging texture (when there is one) and converts
// the staged image into dst.
func (dp *duplication) grab(dst *image.RGBA) error {
	timeout := uintptr(0) // the caller paces; never block on a still screen
	if !dp.staged {
		timeout = 100 // the first frame after DuplicateOutput comes right away
	}
	var info dxgiFrameInfo
	var res unsafe.Pointer
	err := wincom.CallHR(dp.dup, 8, timeout, uintptr(unsafe.Pointer(&info)), uintptr(unsafe.Pointer(&res)))
	switch {
	case wincom.Is(err, dxgiErrorWaitTimeout):
		if !dp.staged {
			return errors.New("dxgi: no first frame")
		}
		return dp.convert(dst)
	case err != nil:
		return err
	}
	copyErr := func() error {
		defer wincom.Release(res)
		if info.LastPresentTime == 0 && dp.staged {
			return nil // only the pointer moved
		}
		tex, err := wincom.QueryInterface(res, &iidID3D11Texture2D)
		if err != nil {
			return err
		}
		defer wincom.Release(tex)
		var desc texture2DDesc
		wincom.Call(tex, 10, uintptr(unsafe.Pointer(&desc)))
		if desc.Format != dxgiFormatB8G8R8A8 {
			return fmt.Errorf("dxgi: desktop format %d", desc.Format)
		}
		if dp.staging == nil || dp.sw != int(desc.Width) || dp.sh != int(desc.Height) {
			wincom.Release(dp.staging)
			dp.staging = nil
			sd := texture2DDesc{Width: desc.Width, Height: desc.Height, MipLevels: 1, ArraySize: 1, Format: desc.Format,
				SampleCount: 1, Usage: d3d11UsageStaging, CPUAccessFlags: d3d11CPUAccessRead}
			if err := wincom.CallHR(dp.device, 5, uintptr(unsafe.Pointer(&sd)), 0, uintptr(unsafe.Pointer(&dp.staging))); err != nil {
				return fmt.Errorf("dxgi: staging texture: %w", err)
			}
			dp.sw, dp.sh = int(desc.Width), int(desc.Height)
		}
		wincom.Call(dp.ctx, 47, uintptr(dp.staging), uintptr(tex))
		dp.staged = true
		return nil
	}()
	_ = wincom.CallHR(dp.dup, 14) // ReleaseFrame as soon as the copy is queued
	if copyErr != nil {
		return copyErr
	}
	return dp.convert(dst)
}

func (dp *duplication) convert(dst *image.RGBA) error {
	var m mappedSubresource
	if err := wincom.CallHR(dp.ctx, 14, uintptr(dp.staging), 0, d3d11MapRead, 0, uintptr(unsafe.Pointer(&m))); err != nil {
		return fmt.Errorf("dxgi: Map: %w", err)
	}
	defer wincom.Call(dp.ctx, 15, uintptr(dp.staging), 0)
	pitch := int(m.RowPitch)
	if pitch < dp.sw*4 || m.Data == nil {
		return errors.New("dxgi: bad mapping")
	}
	src := unsafe.Slice((*byte)(m.Data), pitch*(dp.sh-1)+dp.sw*4)
	ScaleBGRAToRGBA(dst, src, dp.sw, dp.sh, pitch)
	return nil
}
