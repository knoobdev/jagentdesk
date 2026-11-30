//go:build darwin

package video

/*
#cgo CFLAGS: -mmacosx-version-min=13.0
#cgo LDFLAGS: -mmacosx-version-min=13.0 -framework VideoToolbox -framework CoreMedia -framework CoreVideo -framework CoreFoundation
#include <stdlib.h>
#include <string.h>
#include <VideoToolbox/VideoToolbox.h>

typedef struct {
	VTCompressionSessionRef session;
	int width, height;
	int hardware;
	// Output of the last frame (filled by the callback, read after CompleteFrames).
	OSStatus status;
	int produced;
	int keyframe;
	unsigned char *data; size_t len, cap;
	unsigned char sps[256]; size_t spsLen;
	unsigned char pps[256]; size_t ppsLen;
	int nalLength;
} jad_vt;

static void jad_vt_output(void *refcon, void *frameRefcon, OSStatus status, VTEncodeInfoFlags flags, CMSampleBufferRef sample) {
	jad_vt *e = (jad_vt *)refcon;
	e->status = status;
	if (status != noErr || sample == NULL || (flags & kVTEncodeInfo_FrameDropped)) return;
	CFArrayRef atts = CMSampleBufferGetSampleAttachmentsArray(sample, false);
	int key = 1;
	if (atts != NULL && CFArrayGetCount(atts) > 0) {
		CFDictionaryRef a = (CFDictionaryRef)CFArrayGetValueAtIndex(atts, 0);
		CFBooleanRef notSync = NULL;
		if (CFDictionaryGetValueIfPresent(a, kCMSampleAttachmentKey_NotSync, (const void **)&notSync) && notSync == kCFBooleanTrue) key = 0;
	}
	e->keyframe = key;
	CMFormatDescriptionRef fmt = CMSampleBufferGetFormatDescription(sample);
	if (key && fmt != NULL) {
		const uint8_t *p; size_t n; size_t count; int nal;
		if (CMVideoFormatDescriptionGetH264ParameterSetAtIndex(fmt, 0, &p, &n, &count, &nal) == noErr && n <= sizeof(e->sps)) {
			memcpy(e->sps, p, n); e->spsLen = n; e->nalLength = nal;
		}
		if (CMVideoFormatDescriptionGetH264ParameterSetAtIndex(fmt, 1, &p, &n, &count, &nal) == noErr && n <= sizeof(e->pps)) {
			memcpy(e->pps, p, n); e->ppsLen = n;
		}
	}
	CMBlockBufferRef block = CMSampleBufferGetDataBuffer(sample);
	if (block == NULL) return;
	size_t total = CMBlockBufferGetDataLength(block);
	if (total > e->cap) {
		unsigned char *grown = realloc(e->data, total);
		if (grown == NULL) { e->status = -1; return; }
		e->data = grown; e->cap = total;
	}
	if (CMBlockBufferCopyDataBytes(block, 0, total, e->data) != kCMBlockBufferNoErr) { e->status = -1; return; }
	e->len = total;
	e->produced = 1;
}

static void jad_set_int(VTCompressionSessionRef s, CFStringRef key, int v) {
	CFNumberRef n = CFNumberCreate(NULL, kCFNumberIntType, &v);
	VTSessionSetProperty(s, key, n);
	CFRelease(n);
}

static void jad_set_double(VTCompressionSessionRef s, CFStringRef key, double v) {
	CFNumberRef n = CFNumberCreate(NULL, kCFNumberDoubleType, &v);
	VTSessionSetProperty(s, key, n);
	CFRelease(n);
}

static OSStatus jad_vt_rate(jad_vt *e, int kbps, double fps) {
	int bps = kbps * 1000;
	CFNumberRef n = CFNumberCreate(NULL, kCFNumberIntType, &bps);
	OSStatus st = VTSessionSetProperty(e->session, kVTCompressionPropertyKey_AverageBitRate, n);
	CFRelease(n);
	// Hard cap: 1.5× the average over any one second, so a burst cannot queue a second of video.
	int64_t bytes = (int64_t)bps * 3 / 16;
	double secs = 1.0;
	CFNumberRef b = CFNumberCreate(NULL, kCFNumberSInt64Type, &bytes);
	CFNumberRef d = CFNumberCreate(NULL, kCFNumberDoubleType, &secs);
	const void *vals[2] = {b, d};
	CFArrayRef limits = CFArrayCreate(NULL, vals, 2, &kCFTypeArrayCallBacks);
	VTSessionSetProperty(e->session, kVTCompressionPropertyKey_DataRateLimits, limits);
	CFRelease(limits); CFRelease(b); CFRelease(d);
	if (fps > 0) jad_set_double(e->session, kVTCompressionPropertyKey_ExpectedFrameRate, fps);
	return st;
}

// jad_vt_open: hardware=1 requires a hardware encoder (with low-latency rate control), 0 allows
// the software one.
static jad_vt *jad_vt_open(int w, int h, int kbps, double fps, int hardware, OSStatus *out) {
	jad_vt *e = calloc(1, sizeof(jad_vt));
	e->width = w; e->height = h;
	CFMutableDictionaryRef spec = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	if (hardware) {
		CFDictionarySetValue(spec, kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder, kCFBooleanTrue);
		CFDictionarySetValue(spec, kVTVideoEncoderSpecification_EnableLowLatencyRateControl, kCFBooleanTrue);
	} else {
		CFDictionarySetValue(spec, kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder, kCFBooleanFalse);
	}
	int fmt = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange;
	CFNumberRef fmtN = CFNumberCreate(NULL, kCFNumberIntType, &fmt);
	CFNumberRef wN = CFNumberCreate(NULL, kCFNumberIntType, &w);
	CFNumberRef hN = CFNumberCreate(NULL, kCFNumberIntType, &h);
	const void *k[3] = {kCVPixelBufferPixelFormatTypeKey, kCVPixelBufferWidthKey, kCVPixelBufferHeightKey};
	const void *v[3] = {fmtN, wN, hN};
	CFDictionaryRef src = CFDictionaryCreate(NULL, k, v, 3, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	OSStatus st = VTCompressionSessionCreate(NULL, w, h, kCMVideoCodecType_H264, spec, src, NULL, jad_vt_output, e, &e->session);
	CFRelease(spec); CFRelease(src); CFRelease(fmtN); CFRelease(wN); CFRelease(hN);
	if (st != noErr) { *out = st; free(e); return NULL; }
	VTSessionSetProperty(e->session, kVTCompressionPropertyKey_RealTime, kCFBooleanTrue);
	VTSessionSetProperty(e->session, kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse);
	OSStatus prof = VTSessionSetProperty(e->session, kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel);
	if (prof != noErr) VTSessionSetProperty(e->session, kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_Main_AutoLevel);
	// The stream forces IDRs (start, request, every 4 s); this is only a backstop.
	jad_set_int(e->session, kVTCompressionPropertyKey_MaxKeyFrameInterval, (int)(fps * 8));
	jad_set_double(e->session, kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, 8.0);
	jad_vt_rate(e, kbps, fps);
	CFBooleanRef hw = NULL;
	if (VTSessionCopyProperty(e->session, kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder, NULL, &hw) == noErr && hw != NULL) {
		e->hardware = hw == kCFBooleanTrue;
		CFRelease(hw);
	}
	st = VTCompressionSessionPrepareToEncodeFrames(e->session);
	if (st != noErr) {
		VTCompressionSessionInvalidate(e->session); CFRelease(e->session); free(e);
		*out = st; return NULL;
	}
	*out = noErr;
	return e;
}

// jad_vt_frame returns a pixel buffer from the session's pool, locked, with its plane pointers.
static void *jad_vt_frame(jad_vt *e, unsigned char **y, size_t *yStride, unsigned char **uv, size_t *uvStride, OSStatus *out) {
	CVPixelBufferPoolRef pool = VTCompressionSessionGetPixelBufferPool(e->session);
	CVPixelBufferRef pb = NULL;
	if (pool == NULL) { *out = -2; return NULL; }
	*out = CVPixelBufferPoolCreatePixelBuffer(NULL, pool, &pb);
	if (*out != kCVReturnSuccess) return NULL;
	CVPixelBufferLockBaseAddress(pb, 0);
	*y = CVPixelBufferGetBaseAddressOfPlane(pb, 0);
	*yStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0);
	*uv = CVPixelBufferGetBaseAddressOfPlane(pb, 1);
	*uvStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 1);
	return (void *)pb;
}

static OSStatus jad_vt_encode(jad_vt *e, void *buffer, int64_t ptsUs, int forceKey) {
	CVPixelBufferRef pb = (CVPixelBufferRef)buffer;
	CVPixelBufferUnlockBaseAddress(pb, 0);
	e->produced = 0; e->len = 0; e->status = noErr; e->keyframe = 0;
	CFDictionaryRef props = NULL;
	if (forceKey) {
		const void *k[1] = {kVTEncodeFrameOptionKey_ForceKeyFrame};
		const void *v[1] = {kCFBooleanTrue};
		props = CFDictionaryCreate(NULL, k, v, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	}
	CMTime pts = CMTimeMake(ptsUs, 1000000);
	OSStatus st = VTCompressionSessionEncodeFrame(e->session, pb, pts, kCMTimeInvalid, props, NULL, NULL);
	if (props) CFRelease(props);
	CVPixelBufferRelease(pb);
	if (st != noErr) return st;
	st = VTCompressionSessionCompleteFrames(e->session, pts);
	if (st != noErr) return st;
	return e->status;
}

static void jad_vt_close(jad_vt *e) {
	if (e == NULL) return;
	VTCompressionSessionCompleteFrames(e->session, kCMTimeInvalid);
	VTCompressionSessionInvalidate(e->session);
	CFRelease(e->session);
	free(e->data);
	free(e);
}
*/
import "C"

import (
	"errors"
	"fmt"
	"image"
	"sync"
	"time"
	"unsafe"
)

// VideoToolbox (ADR-0076): the hardware H.264 encoder of every Mac since 2011, with low-latency
// rate control (macOS 11.3+), else Apple's software encoder. Frames go in as NV12 from the
// session's own pixel buffer pool (converted on the CPU here; the live view captures RGBA).

func init() {
	Register(vtBackend{hardware: true})
	Register(vtBackend{hardware: false})
}

type vtBackend struct{ hardware bool }

func (b vtBackend) Name() string {
	if b.hardware {
		return "videotoolbox"
	}
	return "videotoolbox-software"
}

var vtProbe struct {
	once sync.Once
	ok   [2]error
}

// Probe opens and closes a small session once per process: VideoToolbox has no cheaper way to
// ask whether a hardware H.264 encoder is there.
func (b vtBackend) Probe() (Capability, error) {
	vtProbe.once.Do(func() {
		for i, hw := range []int{1, 0} {
			var st C.OSStatus
			e := C.jad_vt_open(320, 240, 1000, 30, C.int(hw), &st)
			if e == nil {
				vtProbe.ok[i] = fmt.Errorf("VTCompressionSessionCreate: %d", int32(st))
				continue
			}
			C.jad_vt_close(e)
		}
	})
	i := 1
	if b.hardware {
		i = 0
	}
	if err := vtProbe.ok[i]; err != nil {
		return Capability{}, err
	}
	return Capability{Codec: "h264", API: "videotoolbox", Hardware: b.hardware, Profiles: []string{"constrained_baseline", "main"},
		MaxWidth: 4096, MaxHeight: 2304, MaxFPS: 60}, nil
}

type vtEncoder struct {
	e   *C.jad_vt
	cfg Config
	hw  bool
}

func (b vtBackend) Open(cfg Config) (Encoder, error) {
	hw := 0
	if b.hardware {
		hw = 1
	}
	var st C.OSStatus
	e := C.jad_vt_open(C.int(cfg.Width), C.int(cfg.Height), C.int(cfg.Kbps), C.double(cfg.FPS), C.int(hw), &st)
	if e == nil {
		return nil, fmt.Errorf("VTCompressionSessionCreate %dx%d: %d", cfg.Width, cfg.Height, int32(st))
	}
	// A session created with RequireHardwareAcceleratedVideoEncoder is hardware; in low-latency
	// mode the UsingHardwareAcceleratedVideoEncoder property is not reported.
	return &vtEncoder{e: e, cfg: cfg, hw: b.hardware || e.hardware != 0}, nil
}

func (v *vtEncoder) Encode(img *image.RGBA, pts time.Duration, forceKey bool) ([]byte, error) {
	if v.e == nil {
		return nil, errors.New("encoder closed")
	}
	var (
		y, uv             *C.uchar
		yStride, uvStride C.size_t
		st                C.OSStatus
	)
	pb := C.jad_vt_frame(v.e, &y, &yStride, &uv, &uvStride, &st)
	if pb == nil {
		return nil, fmt.Errorf("pixel buffer: %d", int32(st))
	}
	w, h := v.cfg.Width, v.cfg.Height
	yPlane := unsafe.Slice((*byte)(unsafe.Pointer(y)), int(yStride)*h)
	uvPlane := unsafe.Slice((*byte)(unsafe.Pointer(uv)), int(uvStride)*h/2)
	ToNV12(img, w, h, yPlane, int(yStride), uvPlane, int(uvStride))
	force := 0
	if forceKey {
		force = 1
	}
	if st := C.jad_vt_encode(v.e, pb, C.int64_t(pts.Microseconds()), C.int(force)); st != 0 {
		return nil, fmt.Errorf("VTCompressionSessionEncodeFrame: %d", int32(st))
	}
	if v.e.produced == 0 {
		return nil, nil
	}
	nalLen := int(v.e.nalLength)
	if nalLen == 0 {
		nalLen = 4
	}
	data := C.GoBytes(unsafe.Pointer(v.e.data), C.int(v.e.len))
	annexB, err := AVCCToAnnexB(data, nalLen)
	if err != nil {
		return nil, err
	}
	if v.e.keyframe != 0 && v.e.spsLen > 0 && v.e.ppsLen > 0 {
		sps := C.GoBytes(unsafe.Pointer(&v.e.sps[0]), C.int(v.e.spsLen))
		pps := C.GoBytes(unsafe.Pointer(&v.e.pps[0]), C.int(v.e.ppsLen))
		annexB = append(JoinAnnexB(sps, pps), annexB...)
	}
	return annexB, nil
}

func (v *vtEncoder) SetRate(kbps int, fps float64) error {
	if v.e == nil {
		return errors.New("encoder closed")
	}
	if st := C.jad_vt_rate(v.e, C.int(kbps), C.double(fps)); st != 0 {
		return fmt.Errorf("VideoToolbox bitrate: %d", int32(st))
	}
	return nil
}

func (v *vtEncoder) Info() Info {
	return Info{API: "videotoolbox", Hardware: v.hw, Profile: "constrained_baseline"}
}

func (v *vtEncoder) Close() error {
	if v.e != nil {
		C.jad_vt_close(v.e)
		v.e = nil
	}
	return nil
}
