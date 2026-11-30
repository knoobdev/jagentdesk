//go:build windows && (amd64 || arm64)

package video

import (
	"errors"
	"fmt"
	"image"
	"math"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"jagentdesk/device-agent/internal/wincom"
)

// Media Foundation H.264 encoder (ADR-0076 §1): the GPU vendor's hardware MFT when there is one
// (Intel Quick Sync, NVIDIA NVENC, AMD AMF expose themselves as async MFTs), else Microsoft's
// software H.264 encoder MFT that ships with Windows. Pure syscall COM, no cgo. Every call for one
// encoder runs on its own COM thread (wincom.Thread).
//
// Vtable slots (IUnknown = 0..2) follow the IDL order in mfobjects.idl / mftransform.idl /
// strmif.idl: IMFAttributes 3..32, IMFMediaType/IMFSample/IMFActivate/IMFMediaEvent add theirs
// from 33.

var (
	mfplat = windows.NewLazySystemDLL("mfplat.dll")

	pMFStartup            = mfplat.NewProc("MFStartup")
	pMFCreateMediaType    = mfplat.NewProc("MFCreateMediaType")
	pMFCreateSample       = mfplat.NewProc("MFCreateSample")
	pMFCreateMemoryBuffer = mfplat.NewProc("MFCreateMemoryBuffer")
	pMFTEnumEx            = mfplat.NewProc("MFTEnumEx")
)

var (
	mftCategoryVideoEncoder = wincom.GUID("f79eac7d-e545-4387-bdee-d647d7bde42a")
	mfMediaTypeVideo        = wincom.GUID("73646976-0000-0010-8000-00aa00389b71")
	mfVideoFormatH264       = wincom.GUID("34363248-0000-0010-8000-00aa00389b71") // FCC('H264')
	mfVideoFormatNV12       = wincom.GUID("3231564e-0000-0010-8000-00aa00389b71") // FCC('NV12')

	iidIMFTransform           = wincom.GUID("bf94c121-5b05-4e6f-8000-ba598961414d")
	iidICodecAPI              = wincom.GUID("901db4c7-31ce-41a2-85dc-8fa0bf41b8da")
	iidIMFMediaEventGenerator = wincom.GUID("2cd0bd52-bcd5-4b89-b62c-eadc0c031e7d")

	mfMTMajorType        = wincom.GUID("48eba18e-f8c9-4687-bf11-0a74c9f96a8f")
	mfMTSubtype          = wincom.GUID("f7e34c9a-42e8-4714-b74b-cb29d72c35e5")
	mfMTAvgBitrate       = wincom.GUID("20332624-fb0d-4d9e-bd0d-cbf6786c102e")
	mfMTFrameSize        = wincom.GUID("1652c33d-d6b2-4012-b834-72030849a37d")
	mfMTFrameRate        = wincom.GUID("c459a2e8-3d2c-4e44-b132-fee5156c7bb0")
	mfMTPixelAspectRatio = wincom.GUID("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6")
	mfMTInterlaceMode    = wincom.GUID("e2724bb8-e676-4806-b4b2-a8d6efb44ccd")
	mfMTMPEG2Profile     = wincom.GUID("ad76a80b-2d5c-4e0b-b375-64e520137036")
	mfMTDefaultStride    = wincom.GUID("644b4e48-1e02-4516-b0eb-c01ca9d49ac6")
	mfMTSequenceHeader   = wincom.GUID("3c036de7-3ad0-4c9e-9216-ee6d6ac21cb3")
	mfTransformAsync     = wincom.GUID("f81a699a-649a-497d-8c73-29f8fed6ad7a")
	mfTransformAsyncUnlk = wincom.GUID("e5666d6b-3422-4eb6-a421-da7db1f8e207")
	mfLowLatency         = wincom.GUID("9c27891a-ed7a-40e1-88e8-b22727a024ee")

	codecAPILowLatencyMode       = wincom.GUID("9c27891a-ed7a-40e1-88e8-b22727a024ee")
	codecAPIRateControlMode      = wincom.GUID("1c0608e9-370c-4710-8a58-cb6181c42423")
	codecAPIMeanBitRate          = wincom.GUID("f7222374-2144-4815-b550-a37f8e12ee52")
	codecAPIGOPSize              = wincom.GUID("95f31b26-95a4-41aa-9303-246a7fc6eef1")
	codecAPIDefaultBPictureCount = wincom.GUID("8d390aac-dc5c-4200-b57f-814d04babab2")
	codecAPIForceKeyFrame        = wincom.GUID("398c1b98-8353-475a-9ef2-8f265d260345")
)

const (
	mfVersion = 0x00020070 // MF_SDK_VERSION 2 << 16 | MF_API_VERSION 0x70

	mftEnumSync          = 0x01
	mftEnumHardware      = 0x04
	mftEnumLocal         = 0x10
	mftEnumSortAndFilter = 0x40

	mftMessageNotifyBeginStreaming = 0x10000000
	mftMessageNotifyEndStreaming   = 0x10000001
	mftMessageNotifyEndOfStream    = 0x10000002
	mftMessageNotifyStartOfStream  = 0x10000003

	mftOutputProvidesSamples    = 0x100
	mftOutputCanProvideSamples  = 0x200
	mfEventNoWait               = 1
	meTransformNeedInput        = 601
	meTransformHaveOutput       = 602
	mfeTransformNeedMoreInput   = 0xC00D6D72
	mfeTransformStreamChange    = 0xC00D6D61
	mfeNotAccepting             = 0xC00D36B5
	mfeNoEventsAvailable        = 0xC00D3E80
	mfVideoInterlaceProgressive = 2
	h264ProfileBase             = 66
	h264ProfileMain             = 77

	// eAVEncCommonRateControlMode
	rcCBR         = 0
	rcLowDelayVBR = 4

	vtBool = 11
	vtUI4  = 19
)

// IMFAttributes / IMFMediaType slots.
const (
	attrGetUINT32        = 7
	attrGetAllocatedBlob = 16
	attrSetUINT32        = 21
	attrSetUINT64        = 22
	attrSetGUID          = 24
)

// IMFTransform slots.
const (
	xfGetStreamIDs        = 5
	xfGetOutputStreamInfo = 7
	xfGetAttributes       = 8
	xfGetInputAvailType   = 13
	xfGetOutputAvailType  = 14
	xfSetInputType        = 15
	xfSetOutputType       = 16
	xfGetOutputCurType    = 18
	xfProcessMessage      = 23
	xfProcessInput        = 24
	xfProcessOutput       = 25
)

// IMFSample (IMFAttributes + …), IMFMediaBuffer, IMFActivate, event slots.
const (
	smpSetSampleTime     = 36
	smpSetSampleDuration = 38
	smpConvertToContig   = 41
	smpAddBuffer         = 42
	bufLock              = 3
	bufUnlock            = 4
	bufSetCurrentLength  = 6
	actActivateObject    = 33
	actShutdownObject    = 34
	genGetEvent          = 3
	evGetType            = 33
	evGetStatus          = 35
	codecIsSupported     = 3
	codecSetValue        = 9
)

type mftRegisterTypeInfo struct {
	Major, Sub windows.GUID
}

type mftOutputStreamInfo struct {
	Flags, Size, Alignment uint32
}

type mftOutputDataBuffer struct {
	StreamID uint32
	_        uint32
	Sample   unsafe.Pointer
	Status   uint32
	_        uint32
	Events   unsafe.Pointer
}

// variant is a VARIANT (24 bytes on 64-bit Windows) holding a VT_UI4 or VT_BOOL.
type variant struct {
	VT  uint16
	_   [3]uint16
	Val uint64
	_   uint64
}

var (
	_ [24 - unsafe.Sizeof(variant{})]byte
	_ [unsafe.Sizeof(variant{}) - 24]byte
	_ [32 - unsafe.Sizeof(mftOutputDataBuffer{})]byte
)

var (
	mfStartOnce sync.Once
	mfStartErr  error
)

func mfStartup() error {
	mfStartOnce.Do(func() {
		if err := mfplat.Load(); err != nil {
			// Windows N/KN without the Media Feature Pack has no Media Foundation.
			mfStartErr = fmt.Errorf("Media Foundation is not installed: %w", err)
			return
		}
		r, _, _ := pMFStartup.Call(mfVersion, 0)
		mfStartErr = wincom.HR(r)
	})
	return mfStartErr
}

// mftActivate is one enumerated encoder.
type mftActivate struct {
	obj      unsafe.Pointer // IMFActivate
	hardware bool
}

// enumEncoders lists H.264 encoder MFTs taking NV12, hardware first. Release with releaseActivates.
func enumEncoders() ([]mftActivate, error) {
	in := mftRegisterTypeInfo{mfMediaTypeVideo, mfVideoFormatNV12}
	out := mftRegisterTypeInfo{mfMediaTypeVideo, mfVideoFormatH264}
	var all []mftActivate
	for _, pass := range []struct {
		flags    uintptr
		hardware bool
	}{{mftEnumHardware | mftEnumSortAndFilter, true}, {mftEnumSync | mftEnumLocal | mftEnumSortAndFilter, false}} {
		var arr unsafe.Pointer
		var n uint32
		r := wincom.CallWithGUID(pMFTEnumEx, mftCategoryVideoEncoder, pass.flags,
			uintptr(unsafe.Pointer(&in)), uintptr(unsafe.Pointer(&out)), uintptr(unsafe.Pointer(&arr)), uintptr(unsafe.Pointer(&n)))
		if err := wincom.HR(r); err != nil || arr == nil {
			continue
		}
		for _, a := range unsafe.Slice((*unsafe.Pointer)(arr), n) {
			all = append(all, mftActivate{obj: a, hardware: pass.hardware})
		}
		windows.CoTaskMemFree(arr)
	}
	if len(all) == 0 {
		return nil, errors.New("no H.264 encoder MFT")
	}
	return all, nil
}

func releaseActivates(as []mftActivate) {
	for _, a := range as {
		wincom.Release(a.obj)
	}
}

func setU32(attrs unsafe.Pointer, key *windows.GUID, v uint32) error {
	return wincom.CallHR(attrs, attrSetUINT32, uintptr(unsafe.Pointer(key)), uintptr(v))
}

func setU64(attrs unsafe.Pointer, key *windows.GUID, hi, lo uint32) error {
	return wincom.CallHR(attrs, attrSetUINT64, uintptr(unsafe.Pointer(key)), uintptr(uint64(hi)<<32|uint64(lo)))
}

func setGUID(attrs unsafe.Pointer, key, v *windows.GUID) error {
	return wincom.CallHR(attrs, attrSetGUID, uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(v)))
}

func getU32(attrs unsafe.Pointer, key *windows.GUID) (uint32, error) {
	var v uint32
	err := wincom.CallHR(attrs, attrGetUINT32, uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(&v)))
	return v, err
}

func newMediaType() (unsafe.Pointer, error) {
	var mt unsafe.Pointer
	r, _, _ := pMFCreateMediaType.Call(uintptr(unsafe.Pointer(&mt)))
	if err := wincom.HR(r); err != nil {
		return nil, err
	}
	return mt, nil
}

// fpsRational is the frame rate as MF_MT_FRAME_RATE numerator/denominator.
func fpsRational(fps float64) (uint32, uint32) {
	if fps <= 0 {
		fps = DefaultFPS
	}
	return uint32(math.Round(fps * 1000)), 1000
}

type mfBackend struct {
	once sync.Once
	cap  Capability
	err  error
}

func init() { Register(&mfBackend{}) }

func (b *mfBackend) Name() string { return "mediafoundation" }

// Probe enumerates the encoder MFTs once per process; nothing is activated.
func (b *mfBackend) Probe() (Capability, error) {
	b.once.Do(func() {
		t := wincom.NewThread()
		defer t.Stop()
		t.Do(func() {
			if b.err = mfStartup(); b.err != nil {
				return
			}
			as, err := enumEncoders()
			if err != nil {
				b.err = err
				return
			}
			defer releaseActivates(as)
			b.cap = Capability{Codec: "h264", API: "mediafoundation", Hardware: as[0].hardware, Profiles: []string{"baseline", "main"}, MaxFPS: MaxFPS}
		})
	})
	return b.cap, b.err
}

func (b *mfBackend) Open(cfg Config) (Encoder, error) {
	if _, err := b.Probe(); err != nil {
		return nil, err
	}
	t := wincom.NewThread()
	var (
		enc *mfEncoder
		err error
	)
	t.Do(func() { enc, err = openMF(cfg) })
	if err != nil {
		t.Stop()
		return nil, err
	}
	enc.t = t
	return enc, nil
}

// mfEncoder is one configured MFT. Fields are touched on its thread only.
type mfEncoder struct {
	t         *wincom.Thread
	activate  unsafe.Pointer
	xf        unsafe.Pointer // IMFTransform
	codec     unsafe.Pointer // ICodecAPI, may be nil
	events    unsafe.Pointer // IMFMediaEventGenerator for async MFTs
	inID      uint32
	outID     uint32
	outInfo   mftOutputStreamInfo
	cfg       Config
	info      Info
	needInput int
	pending   [][]byte
	seqHeader []byte // Annex-B SPS/PPS from MF_MT_MPEG_SEQUENCE_HEADER
	keyOK     bool   // CODECAPI_AVEncVideoForceKeyFrame is supported
	closed    bool
}

func openMF(cfg Config) (*mfEncoder, error) {
	if err := mfStartup(); err != nil {
		return nil, err
	}
	as, err := enumEncoders()
	if err != nil {
		return nil, err
	}
	var errs []error
	for i, a := range as {
		enc, err := configureMF(a, cfg)
		if err == nil {
			// Keep the winning activate; release the others.
			for j, o := range as {
				if j != i {
					wincom.Release(o.obj)
				}
			}
			return enc, nil
		}
		errs = append(errs, err)
	}
	releaseActivates(as)
	return nil, errors.Join(errs...)
}

func (e *mfEncoder) setCodec(api *windows.GUID, vt uint16, v uint64) error {
	if e.codec == nil {
		return errors.New("no ICodecAPI")
	}
	val := variant{VT: vt, Val: v}
	return wincom.CallHR(e.codec, codecSetValue, uintptr(unsafe.Pointer(api)), uintptr(unsafe.Pointer(&val)))
}

func (e *mfEncoder) codecSupports(api *windows.GUID) bool {
	return e.codec != nil && wincom.Call(e.codec, codecIsSupported, uintptr(unsafe.Pointer(api))) == 0
}

func configureMF(a mftActivate, cfg Config) (enc *mfEncoder, err error) {
	var xf unsafe.Pointer
	if err := wincom.CallHR(a.obj, actActivateObject, uintptr(unsafe.Pointer(&iidIMFTransform)), uintptr(unsafe.Pointer(&xf))); err != nil {
		return nil, fmt.Errorf("activate: %w", err)
	}
	e := &mfEncoder{activate: a.obj, xf: xf, cfg: cfg, info: Info{API: "mediafoundation", Hardware: a.hardware}}
	defer func() {
		if err != nil {
			// openMF still owns the activate (it releases every one it did not keep).
			e.releaseObjects()
			_ = wincom.CallHR(a.obj, actShutdownObject)
		}
	}()
	var attrs unsafe.Pointer
	if wincom.CallHR(xf, xfGetAttributes, uintptr(unsafe.Pointer(&attrs))) == nil && attrs != nil {
		if async, _ := getU32(attrs, &mfTransformAsync); async != 0 {
			if err := setU32(attrs, &mfTransformAsyncUnlk, 1); err != nil {
				wincom.Release(attrs)
				return nil, fmt.Errorf("unlock async MFT: %w", err)
			}
			if e.events, err = wincom.QueryInterface(xf, &iidIMFMediaEventGenerator); err != nil {
				wincom.Release(attrs)
				return nil, fmt.Errorf("async MFT without events: %w", err)
			}
		}
		_ = setU32(attrs, &mfLowLatency, 1)
		wincom.Release(attrs)
	}
	var ids [2]uint32
	if wincom.CallHR(xf, xfGetStreamIDs, 1, uintptr(unsafe.Pointer(&ids[0])), 1, uintptr(unsafe.Pointer(&ids[1]))) == nil {
		e.inID, e.outID = ids[0], ids[1]
	}
	e.codec, _ = wincom.QueryInterface(xf, &iidICodecAPI)
	// Rate control must be set before the output type on several encoders.
	if e.codec != nil {
		_ = e.setCodec(&codecAPILowLatencyMode, vtBool, 0xFFFF)
		if e.setCodec(&codecAPIRateControlMode, vtUI4, rcLowDelayVBR) != nil {
			_ = e.setCodec(&codecAPIRateControlMode, vtUI4, rcCBR)
		}
		_ = e.setCodec(&codecAPIMeanBitRate, vtUI4, uint64(cfg.Kbps)*1000)
		gop := uint64(math.Round(max(cfg.FPS, 1) * KeyframeInterval.Seconds()))
		_ = e.setCodec(&codecAPIGOPSize, vtUI4, gop)
		_ = e.setCodec(&codecAPIDefaultBPictureCount, vtUI4, 0)
		e.keyOK = e.codecSupports(&codecAPIForceKeyFrame)
	}
	var lastErr error
	for _, profile := range []uint32{h264ProfileMain, h264ProfileBase} {
		if lastErr = e.setOutputType(profile); lastErr == nil {
			e.info.Profile = map[uint32]string{h264ProfileMain: "main", h264ProfileBase: "baseline"}[profile]
			break
		}
	}
	if lastErr != nil {
		return nil, fmt.Errorf("output type: %w", lastErr)
	}
	if err := e.setInputType(); err != nil {
		return nil, fmt.Errorf("input type: %w", err)
	}
	e.readSequenceHeader()
	if err := wincom.CallHR(xf, xfGetOutputStreamInfo, uintptr(e.outID), uintptr(unsafe.Pointer(&e.outInfo))); err != nil {
		return nil, fmt.Errorf("output stream info: %w", err)
	}
	_ = wincom.CallHR(xf, xfProcessMessage, mftMessageNotifyBeginStreaming, 0)
	_ = wincom.CallHR(xf, xfProcessMessage, mftMessageNotifyStartOfStream, 0)
	return e, nil
}

func (e *mfEncoder) setOutputType(profile uint32) error {
	mt, err := newMediaType()
	if err != nil {
		return err
	}
	defer wincom.Release(mt)
	num, den := fpsRational(e.cfg.FPS)
	for _, err := range []error{
		setGUID(mt, &mfMTMajorType, &mfMediaTypeVideo),
		setGUID(mt, &mfMTSubtype, &mfVideoFormatH264),
		setU32(mt, &mfMTAvgBitrate, uint32(e.cfg.Kbps)*1000),
		setU64(mt, &mfMTFrameSize, uint32(e.cfg.Width), uint32(e.cfg.Height)),
		setU64(mt, &mfMTFrameRate, num, den),
		setU64(mt, &mfMTPixelAspectRatio, 1, 1),
		setU32(mt, &mfMTInterlaceMode, mfVideoInterlaceProgressive),
		setU32(mt, &mfMTMPEG2Profile, profile),
	} {
		if err != nil {
			return err
		}
	}
	return wincom.CallHR(e.xf, xfSetOutputType, uintptr(e.outID), uintptr(mt), 0)
}

func (e *mfEncoder) fillVideoType(mt unsafe.Pointer) error {
	num, den := fpsRational(e.cfg.FPS)
	for _, err := range []error{
		setGUID(mt, &mfMTMajorType, &mfMediaTypeVideo),
		setGUID(mt, &mfMTSubtype, &mfVideoFormatNV12),
		setU64(mt, &mfMTFrameSize, uint32(e.cfg.Width), uint32(e.cfg.Height)),
		setU64(mt, &mfMTFrameRate, num, den),
		setU64(mt, &mfMTPixelAspectRatio, 1, 1),
		setU32(mt, &mfMTInterlaceMode, mfVideoInterlaceProgressive),
		setU32(mt, &mfMTDefaultStride, uint32(e.cfg.Width)),
	} {
		if err != nil {
			return err
		}
	}
	return nil
}

// setInputType sets NV12; when the MFT refuses a type built from scratch, it takes the MFT's own
// NV12 entry and fills in size and rate.
func (e *mfEncoder) setInputType() error {
	mt, err := newMediaType()
	if err != nil {
		return err
	}
	if err := e.fillVideoType(mt); err != nil {
		wincom.Release(mt)
		return err
	}
	err = wincom.CallHR(e.xf, xfSetInputType, uintptr(e.inID), uintptr(mt), 0)
	wincom.Release(mt)
	if err == nil {
		return nil
	}
	for i := uintptr(0); i < 32; i++ {
		var avail unsafe.Pointer
		if wincom.CallHR(e.xf, xfGetInputAvailType, uintptr(e.inID), i, uintptr(unsafe.Pointer(&avail))) != nil {
			break
		}
		if e.fillVideoType(avail) == nil && wincom.CallHR(e.xf, xfSetInputType, uintptr(e.inID), uintptr(avail), 0) == nil {
			wincom.Release(avail)
			return nil
		}
		wincom.Release(avail)
	}
	return err
}

// readSequenceHeader keeps the SPS/PPS the MFT announces on its output type, for encoders that
// do not repeat them in front of every IDR.
func (e *mfEncoder) readSequenceHeader() {
	var mt unsafe.Pointer
	if wincom.CallHR(e.xf, xfGetOutputCurType, uintptr(e.outID), uintptr(unsafe.Pointer(&mt))) != nil || mt == nil {
		return
	}
	defer wincom.Release(mt)
	var blob unsafe.Pointer
	var n uint32
	if wincom.CallHR(mt, attrGetAllocatedBlob, uintptr(unsafe.Pointer(&mfMTSequenceHeader)), uintptr(unsafe.Pointer(&blob)), uintptr(unsafe.Pointer(&n))) != nil || blob == nil {
		return
	}
	e.seqHeader = append([]byte(nil), unsafe.Slice((*byte)(blob), n)...)
	windows.CoTaskMemFree(blob)
}

func (e *mfEncoder) Info() Info { return e.info }

func (e *mfEncoder) Encode(img *image.RGBA, pts time.Duration, forceKey bool) (out []byte, err error) {
	if e.closed {
		return nil, errors.New("encoder closed")
	}
	e.t.Do(func() { out, err = e.encode(img, pts, forceKey) })
	return out, err
}

func (e *mfEncoder) SetRate(kbps int, fps float64) (err error) {
	if e.closed {
		return errors.New("encoder closed")
	}
	e.t.Do(func() {
		e.cfg.Kbps, e.cfg.FPS = kbps, fps
		// The frame rate of a configured MFT is fixed; timestamps carry the real pacing.
		err = e.setCodec(&codecAPIMeanBitRate, vtUI4, uint64(kbps)*1000)
	})
	return err
}

func (e *mfEncoder) Close() error {
	if e.closed {
		return nil
	}
	e.closed = true
	e.t.Do(func() {
		_ = wincom.CallHR(e.xf, xfProcessMessage, mftMessageNotifyEndOfStream, 0)
		_ = wincom.CallHR(e.xf, xfProcessMessage, mftMessageNotifyEndStreaming, 0)
		e.releaseObjects()
		// Hardware MFTs hold the GPU session until the activation object shuts them down.
		_ = wincom.CallHR(e.activate, actShutdownObject)
		wincom.Release(e.activate)
		e.activate = nil
	})
	e.t.Stop()
	return nil
}

func (e *mfEncoder) releaseObjects() {
	wincom.Release(e.codec)
	wincom.Release(e.events)
	wincom.Release(e.xf)
	e.codec, e.events, e.xf = nil, nil, nil
}

// inputSample wraps one NV12 frame.
func (e *mfEncoder) inputSample(img *image.RGBA, pts time.Duration) (unsafe.Pointer, error) {
	w, h := e.cfg.Width, e.cfg.Height
	size := w * h * 3 / 2
	var buf unsafe.Pointer
	r, _, _ := pMFCreateMemoryBuffer.Call(uintptr(size), uintptr(unsafe.Pointer(&buf)))
	if err := wincom.HR(r); err != nil {
		return nil, fmt.Errorf("MFCreateMemoryBuffer: %w", err)
	}
	defer wincom.Release(buf)
	var data unsafe.Pointer
	var maxLen, curLen uint32
	if err := wincom.CallHR(buf, bufLock, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&maxLen)), uintptr(unsafe.Pointer(&curLen))); err != nil {
		return nil, err
	}
	if int(maxLen) < size {
		_ = wincom.CallHR(buf, bufUnlock)
		return nil, errors.New("media buffer too small")
	}
	dst := unsafe.Slice((*byte)(data), size)
	ToNV12(img, w, h, dst[:w*h], w, dst[w*h:], w)
	_ = wincom.CallHR(buf, bufUnlock)
	if err := wincom.CallHR(buf, bufSetCurrentLength, uintptr(size)); err != nil {
		return nil, err
	}
	var s unsafe.Pointer
	r, _, _ = pMFCreateSample.Call(uintptr(unsafe.Pointer(&s)))
	if err := wincom.HR(r); err != nil {
		return nil, fmt.Errorf("MFCreateSample: %w", err)
	}
	if err := wincom.CallHR(s, smpAddBuffer, uintptr(buf)); err != nil {
		wincom.Release(s)
		return nil, err
	}
	_ = wincom.CallHR(s, smpSetSampleTime, uintptr(pts/100))
	_ = wincom.CallHR(s, smpSetSampleDuration, uintptr(time.Duration(float64(time.Second)/max(e.cfg.FPS, 1))/100))
	return s, nil
}

func (e *mfEncoder) encode(img *image.RGBA, pts time.Duration, forceKey bool) ([]byte, error) {
	if img.Rect.Dx() < e.cfg.Width || img.Rect.Dy() < e.cfg.Height {
		return nil, fmt.Errorf("frame %dx%d smaller than the encoder's %dx%d", img.Rect.Dx(), img.Rect.Dy(), e.cfg.Width, e.cfg.Height)
	}
	if forceKey && e.keyOK {
		_ = e.setCodec(&codecAPIForceKeyFrame, vtUI4, 1)
	}
	s, err := e.inputSample(img, pts)
	if err != nil {
		return nil, err
	}
	defer wincom.Release(s)
	if e.events != nil {
		err = e.encodeAsync(s)
	} else {
		err = e.encodeSync(s)
	}
	if err != nil {
		return nil, err
	}
	if len(e.pending) == 0 {
		return nil, nil
	}
	au := e.pending[0]
	e.pending = e.pending[1:]
	return au, nil
}

func (e *mfEncoder) encodeSync(s unsafe.Pointer) error {
	err := wincom.CallHR(e.xf, xfProcessInput, uintptr(e.inID), uintptr(s), 0)
	if wincom.Is(err, mfeNotAccepting) {
		if err := e.drainSync(); err != nil {
			return err
		}
		err = wincom.CallHR(e.xf, xfProcessInput, uintptr(e.inID), uintptr(s), 0)
	}
	if err != nil {
		return fmt.Errorf("ProcessInput: %w", err)
	}
	return e.drainSync()
}

func (e *mfEncoder) drainSync() error {
	for i := 0; i < 8; i++ {
		got, err := e.processOutput()
		if err != nil || !got {
			return err
		}
	}
	return nil
}

// pumpEvents reads every queued event of an async MFT without waiting.
func (e *mfEncoder) pumpEvents() error {
	for {
		var ev unsafe.Pointer
		err := wincom.CallHR(e.events, genGetEvent, mfEventNoWait, uintptr(unsafe.Pointer(&ev)))
		if wincom.Is(err, mfeNoEventsAvailable) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("GetEvent: %w", err)
		}
		var typ, status uint32
		_ = wincom.CallHR(ev, evGetType, uintptr(unsafe.Pointer(&typ)))
		_ = wincom.CallHR(ev, evGetStatus, uintptr(unsafe.Pointer(&status)))
		wincom.Release(ev)
		if err := wincom.HR(uintptr(status)); err != nil {
			return fmt.Errorf("MFT event %d: %w", typ, err)
		}
		switch typ {
		case meTransformNeedInput:
			e.needInput++
		case meTransformHaveOutput:
			if _, err := e.processOutput(); err != nil {
				return err
			}
		}
	}
}

// encodeAsync feeds an async (hardware) MFT: wait for METransformNeedInput, give it the frame,
// then wait briefly for the output. An encoder that wants more input before it emits leaves its
// output for the next call (one access unit per call either way).
func (e *mfEncoder) encodeAsync(s unsafe.Pointer) error {
	deadline := time.Now().Add(time.Second)
	for e.needInput == 0 {
		if err := e.pumpEvents(); err != nil {
			return err
		}
		if e.needInput > 0 {
			break
		}
		if time.Now().After(deadline) {
			return errors.New("hardware encoder asked for no input for 1 s")
		}
		time.Sleep(time.Millisecond)
	}
	if err := wincom.CallHR(e.xf, xfProcessInput, uintptr(e.inID), uintptr(s), 0); err != nil {
		return fmt.Errorf("ProcessInput: %w", err)
	}
	e.needInput--
	before := len(e.pending)
	start := time.Now()
	for len(e.pending) == before {
		if err := e.pumpEvents(); err != nil {
			return err
		}
		waited := time.Since(start)
		if len(e.pending) > before || waited > 50*time.Millisecond || (e.needInput > 0 && waited > 10*time.Millisecond) {
			break
		}
		time.Sleep(time.Millisecond)
	}
	return nil
}

// processOutput fetches one output sample; got=false means the MFT needs more input.
func (e *mfEncoder) processOutput() (got bool, err error) {
	for attempt := 0; attempt < 2; attempt++ {
		db := mftOutputDataBuffer{StreamID: e.outID}
		own := e.outInfo.Flags&(mftOutputProvidesSamples|mftOutputCanProvideSamples) == 0
		if own {
			if db.Sample, err = e.outputSample(); err != nil {
				return false, err
			}
		}
		var status uint32
		err = wincom.CallHR(e.xf, xfProcessOutput, 0, 1, uintptr(unsafe.Pointer(&db)), uintptr(unsafe.Pointer(&status)))
		if db.Events != nil {
			wincom.Release(db.Events)
		}
		switch {
		case wincom.Is(err, mfeTransformNeedMoreInput):
			wincom.Release(db.Sample)
			return false, nil
		case wincom.Is(err, mfeTransformStreamChange):
			wincom.Release(db.Sample)
			if err := e.renegotiateOutput(); err != nil {
				return false, err
			}
			continue
		case err != nil:
			wincom.Release(db.Sample)
			return false, fmt.Errorf("ProcessOutput: %w", err)
		}
		data, err := sampleBytes(db.Sample)
		wincom.Release(db.Sample)
		if err != nil {
			return false, err
		}
		if len(data) > 0 {
			e.pending = append(e.pending, e.withParamSets(data))
		}
		return true, nil
	}
	return false, errors.New("output type keeps changing")
}

func (e *mfEncoder) outputSample() (unsafe.Pointer, error) {
	size := max(int(e.outInfo.Size), e.cfg.Width*e.cfg.Height*3/2)
	var buf, s unsafe.Pointer
	r, _, _ := pMFCreateMemoryBuffer.Call(uintptr(size), uintptr(unsafe.Pointer(&buf)))
	if err := wincom.HR(r); err != nil {
		return nil, err
	}
	defer wincom.Release(buf)
	r, _, _ = pMFCreateSample.Call(uintptr(unsafe.Pointer(&s)))
	if err := wincom.HR(r); err != nil {
		return nil, err
	}
	if err := wincom.CallHR(s, smpAddBuffer, uintptr(buf)); err != nil {
		wincom.Release(s)
		return nil, err
	}
	return s, nil
}

func (e *mfEncoder) renegotiateOutput() error {
	var mt unsafe.Pointer
	if err := wincom.CallHR(e.xf, xfGetOutputAvailType, uintptr(e.outID), 0, uintptr(unsafe.Pointer(&mt))); err != nil {
		return fmt.Errorf("stream change: %w", err)
	}
	defer wincom.Release(mt)
	if err := wincom.CallHR(e.xf, xfSetOutputType, uintptr(e.outID), uintptr(mt), 0); err != nil {
		return fmt.Errorf("stream change: %w", err)
	}
	e.readSequenceHeader()
	return wincom.CallHR(e.xf, xfGetOutputStreamInfo, uintptr(e.outID), uintptr(unsafe.Pointer(&e.outInfo)))
}

func sampleBytes(s unsafe.Pointer) ([]byte, error) {
	if s == nil {
		return nil, nil
	}
	var buf unsafe.Pointer
	if err := wincom.CallHR(s, smpConvertToContig, uintptr(unsafe.Pointer(&buf))); err != nil {
		return nil, err
	}
	defer wincom.Release(buf)
	var data unsafe.Pointer
	var maxLen, curLen uint32
	if err := wincom.CallHR(buf, bufLock, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&maxLen)), uintptr(unsafe.Pointer(&curLen))); err != nil {
		return nil, err
	}
	out := append([]byte(nil), unsafe.Slice((*byte)(data), curLen)...)
	_ = wincom.CallHR(buf, bufUnlock)
	return out, nil
}

// withParamSets puts the announced SPS/PPS in front of an IDR that arrives without them.
func (e *mfEncoder) withParamSets(au []byte) []byte {
	return PrependParamSets(au, e.seqHeader)
}
