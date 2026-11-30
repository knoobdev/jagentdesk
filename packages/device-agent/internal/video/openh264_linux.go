//go:build linux

package video

import (
	"errors"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
)

// Cisco's OpenH264 binary, loaded at run time when the person installed it (ADR-0076 "Giấy phép":
// only Cisco's own binary carries Cisco's patent license; the agent never ships or downloads it).
// Looked up in this order: $JAGENTDESK_OPENH264_LIB, $XDG_DATA_HOME/jagentdesk/openh264/
// (~/.local/share/...), then the system library path (libopenh264.so.7 / .8 / .6 / .so).
// docs/device-agent.md tells the person where to get it.

type openH264Lib struct {
	once    sync.Once
	err     error
	path    string
	version [4]uint32
	create  uintptr
	destroy uintptr
}

var oh264 openH264Lib

func init() { Register(openH264Backend{}) }

func openH264Candidates() []string {
	if p := os.Getenv("JAGENTDESK_OPENH264_LIB"); p != "" {
		return []string{p}
	}
	var out []string
	data := os.Getenv("XDG_DATA_HOME")
	if data == "" {
		if home, err := os.UserHomeDir(); err == nil {
			data = filepath.Join(home, ".local", "share")
		}
	}
	if data != "" {
		matches, _ := filepath.Glob(filepath.Join(data, "jagentdesk", "openh264", "libopenh264*.so*"))
		out = append(out, matches...)
	}
	return append(out, "libopenh264.so.7", "libopenh264.so.8", "libopenh264.so.6", "libopenh264.so")
}

func (l *openH264Lib) load() error {
	l.once.Do(func() {
		var errs []error
		for _, p := range openH264Candidates() {
			h, err := purego.Dlopen(p, purego.RTLD_NOW|purego.RTLD_LOCAL)
			if err != nil {
				errs = append(errs, err)
				continue
			}
			sym := func(name string) uintptr {
				s, err := purego.Dlsym(h, name)
				if err != nil {
					errs = append(errs, err)
					return 0
				}
				return s
			}
			create, destroy, version := sym("WelsCreateSVCEncoder"), sym("WelsDestroySVCEncoder"), sym("WelsGetCodecVersionEx")
			if create == 0 || destroy == 0 || version == 0 {
				_ = purego.Dlclose(h)
				continue
			}
			purego.SyscallN(version, uintptr(unsafe.Pointer(&l.version)))
			if l.version[0] != 2 {
				_ = purego.Dlclose(h)
				errs = append(errs, fmt.Errorf("%s is OpenH264 %d.%d; need 2.x", p, l.version[0], l.version[1]))
				continue
			}
			l.path, l.create, l.destroy = p, create, destroy
			return
		}
		l.err = errors.Join(append([]error{errors.New("OpenH264 is not installed")}, errs...)...)
	})
	return l.err
}

type openH264Backend struct{}

func (openH264Backend) Name() string { return "openh264" }

func (openH264Backend) Probe() (Capability, error) {
	if err := oh264.load(); err != nil {
		return Capability{}, err
	}
	return Capability{Codec: "h264", API: "openh264", Hardware: false, Profiles: []string{"constrained_baseline"},
		MaxWidth: 3840, MaxHeight: 2160, MaxFPS: 60}, nil
}

type openH264Encoder struct {
	enc  unsafe.Pointer // ISVCEncoder*: points at the vtable pointer
	vtbl *[oh264VtblEntries]uintptr
	cfg  Config
	pic  *I420
	src  *oh264SourcePicture
	bs   *oh264FrameBSInfo
	rate *oh264BitrateInfo
	fps  *float32
	// params is SEncParamExt; heap memory that C reads, never moved.
	params *[oh264ParamBufferSize / 8]uint64
}

func (e *openH264Encoder) call(i int, args ...uintptr) int32 {
	r, _, _ := purego.SyscallN(e.vtbl[i], append([]uintptr{uintptr(e.enc)}, args...)...)
	return int32(r)
}

func (openH264Backend) Open(cfg Config) (Encoder, error) {
	if err := oh264.load(); err != nil {
		return nil, err
	}
	e := &openH264Encoder{cfg: cfg, pic: NewI420(cfg.Width, cfg.Height), src: &oh264SourcePicture{}, bs: &oh264FrameBSInfo{},
		rate: &oh264BitrateInfo{}, fps: new(float32), params: new([oh264ParamBufferSize / 8]uint64)}
	if r, _, _ := purego.SyscallN(oh264.create, uintptr(unsafe.Pointer(&e.enc))); r != 0 || e.enc == nil {
		return nil, fmt.Errorf("WelsCreateSVCEncoder: %d", int32(r))
	}
	e.vtbl = *(**[oh264VtblEntries]uintptr)(e.enc)
	buf := unsafe.Slice((*byte)(unsafe.Pointer(e.params)), oh264ParamBufferSize)
	if rv := e.call(oh264VtblGetDefaultParams, uintptr(unsafe.Pointer(e.params))); rv != 0 {
		e.destroy()
		return nil, fmt.Errorf("OpenH264 GetDefaultParams: %d", rv)
	}
	if err := oh264Params(buf, cfg, runtime.NumCPU()/2); err != nil {
		e.destroy()
		return nil, err
	}
	if rv := e.call(oh264VtblInitializeExt, uintptr(unsafe.Pointer(e.params))); rv != 0 {
		e.destroy()
		return nil, fmt.Errorf("OpenH264 InitializeExt %dx%d: %d", cfg.Width, cfg.Height, rv)
	}
	return e, nil
}

func (e *openH264Encoder) destroy() {
	if e.enc != nil {
		purego.SyscallN(oh264.destroy, uintptr(e.enc))
		e.enc = nil
	}
}

func (e *openH264Encoder) Encode(img *image.RGBA, pts time.Duration, forceKey bool) ([]byte, error) {
	if e.enc == nil {
		return nil, errors.New("encoder closed")
	}
	e.pic.FromRGBA(img)
	w, h := e.cfg.Width, e.cfg.Height
	*e.src = oh264SourcePicture{colorFormat: oh264VideoFormatI420, stride: [4]int32{int32(w), int32(w / 2), int32(w / 2)},
		data:  [4]unsafe.Pointer{unsafe.Pointer(&e.pic.Y[0]), unsafe.Pointer(&e.pic.U[0]), unsafe.Pointer(&e.pic.V[0])},
		width: int32(w), height: int32(h), timestamp: pts.Milliseconds()}
	if forceKey {
		e.call(oh264VtblForceIntraFrame, 1)
	}
	*e.bs = oh264FrameBSInfo{}
	if rv := e.call(oh264VtblEncodeFrame, uintptr(unsafe.Pointer(e.src)), uintptr(unsafe.Pointer(e.bs))); rv != 0 {
		return nil, fmt.Errorf("OpenH264 EncodeFrame: %d", rv)
	}
	runtime.KeepAlive(e.pic)
	return oh264Collect(e.bs)
}

func (e *openH264Encoder) SetRate(kbps int, fps float64) error {
	if e.enc == nil {
		return errors.New("encoder closed")
	}
	if fps > 0 {
		*e.fps = float32(fps)
		e.call(oh264VtblSetOption, oh264OptionFrameRate, uintptr(unsafe.Pointer(e.fps)))
	}
	*e.rate = oh264BitrateInfo{layer: oh264SpatialLayerAll, bitrate: int32(kbps * 1000)}
	if rv := e.call(oh264VtblSetOption, oh264OptionBitrate, uintptr(unsafe.Pointer(e.rate))); rv != 0 {
		return fmt.Errorf("OpenH264 SetOption(bitrate): %d", rv)
	}
	return nil
}

func (e *openH264Encoder) Info() Info { return Info{API: "openh264", Profile: "constrained_baseline"} }

func (e *openH264Encoder) Close() error {
	if e.enc != nil {
		e.call(oh264VtblUninitialize)
	}
	e.destroy()
	return nil
}
