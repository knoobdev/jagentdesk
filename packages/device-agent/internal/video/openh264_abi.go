package video

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"unsafe"
)

// OpenH264 C ABI (codec_api.h / codec_app_def.h of Cisco's OpenH264 2.x, LP64). The struct
// layouts were taken from the 2.5.0 headers with offsetof; 2.5.1 has the same headers. 2.6.0 and
// 2.7.0 append rPsnr[3] to SLayerBSInfo and bPsnrY/U/V to SSourcePicture and SEncParamExt, so the
// loader refuses minor versions above oh264MaxMinor. Kept free of build tags so the layout tests
// run on every OS.

const (
	oh264MaxMinor             = 5
	oh264VideoFormatI420      = 23
	oh264FrameTypeSkip        = 4
	oh264UsageScreenRealTime  = 1
	oh264RCBitrateMode        = 1
	oh264SpatialLayerAll      = 4
	oh264ProfileBaseline      = 66
	oh264SliceFixedNum        = 1
	oh264ConstantID           = 0
	oh264LowComplexity        = 0
	oh264MaxLayers            = 128
	oh264OptionFrameRate      = 4
	oh264OptionBitrate        = 5
	oh264VtblInitializeExt    = 1
	oh264VtblGetDefaultParams = 2
	oh264VtblUninitialize     = 3
	oh264VtblEncodeFrame      = 4
	oh264VtblForceIntraFrame  = 6
	oh264VtblSetOption        = 7
	oh264VtblEntries          = 9
	oh264EncParamExtSize      = 920
	oh264ParamBufferSize      = 1024
	oh264SpatialLayersOffset  = 32
	oh264SpatialLayerSize     = 200
	oh264OffComplexity        = 832
	oh264OffIntraPeriod       = 836
	oh264OffSpsPpsIDStrategy  = 844
	oh264OffEntropyCoding     = 856
	oh264OffEnableFrameSkip   = 860
	oh264OffMultipleThreadIdc = 892
	oh264OffEnableDenoise     = 908
	oh264OffSceneChangeDetect = 912
	oh264OffLongTermRef       = 880
	oh264OffLTRRefNum         = 884
	oh264OffLayerWidth        = 0
	oh264OffLayerHeight       = 4
	oh264OffLayerFrameRate    = 8
	oh264OffLayerBitrate      = 12
	oh264OffLayerProfile      = 20
	oh264OffLayerSliceMode    = 32
	oh264OffLayerSliceNum     = 36
	oh264OffTemporalLayerNum  = 24
	oh264OffSpatialLayerNum   = 28
	oh264OffUsageType         = 0
	oh264OffPicWidth          = 4
	oh264OffPicHeight         = 8
	oh264OffTargetBitrate     = 12
	oh264OffRCMode            = 16
	oh264OffMaxFrameRate      = 20
)

// oh264LayerBSInfo is SLayerBSInfo (40 bytes).
type oh264LayerBSInfo struct {
	temporalID, spatialID, qualityID uint8
	frameType                        int32
	layerType                        uint8
	subSeqID                         int32
	nalCount                         int32
	nalLengths                       unsafe.Pointer // *int32, C memory
	bsBuf                            unsafe.Pointer // C memory
}

// oh264FrameBSInfo is SFrameBSInfo (5144 bytes).
type oh264FrameBSInfo struct {
	layerNum  int32
	layers    [oh264MaxLayers]oh264LayerBSInfo
	frameType int32
	frameSize int32
	timestamp int64
}

// oh264SourcePicture is SSourcePicture (72 bytes).
type oh264SourcePicture struct {
	colorFormat int32
	stride      [4]int32
	data        [4]unsafe.Pointer
	width       int32
	height      int32
	timestamp   int64
}

// oh264BitrateInfo is SBitrateInfo.
type oh264BitrateInfo struct {
	layer   int32
	bitrate int32
}

// oh264Params patches an SEncParamExt that GetDefaultParams filled: one spatial and temporal
// layer, screen content in real time, bitrate rate control, baseline profile, CAVLC, constant
// SPS/PPS ids (so the parameter sets of every IDR match), frame skipping on (OpenH264's rate
// control cannot hold a bitrate without it: it skips a frame after an expensive one, and the
// stream just sends nothing for that tick), no periodic IDR (the packetizer forces them),
// no scene-change IDRs, `threads` slices encoded in parallel.
func oh264Params(buf []byte, cfg Config, threads int) error {
	if len(buf) < oh264EncParamExtSize {
		return errors.New("parameter buffer too small")
	}
	le := binary.LittleEndian
	put32 := func(off int, v int32) { le.PutUint32(buf[off:], uint32(v)) }
	putF := func(off int, v float32) { le.PutUint32(buf[off:], math.Float32bits(v)) }
	fps := float32(cfg.FPS)
	if fps <= 0 {
		fps = DefaultFPS
	}
	bps := int32(cfg.Kbps * 1000)
	put32(oh264OffUsageType, oh264UsageScreenRealTime)
	put32(oh264OffPicWidth, int32(cfg.Width))
	put32(oh264OffPicHeight, int32(cfg.Height))
	put32(oh264OffTargetBitrate, bps)
	put32(oh264OffRCMode, oh264RCBitrateMode)
	putF(oh264OffMaxFrameRate, fps)
	put32(oh264OffTemporalLayerNum, 1)
	put32(oh264OffSpatialLayerNum, 1)
	l := oh264SpatialLayersOffset
	put32(l+oh264OffLayerWidth, int32(cfg.Width))
	put32(l+oh264OffLayerHeight, int32(cfg.Height))
	putF(l+oh264OffLayerFrameRate, fps)
	put32(l+oh264OffLayerBitrate, bps)
	put32(l+oh264OffLayerProfile, oh264ProfileBaseline)
	threads = min(max(threads, 1), 4)
	put32(l+oh264OffLayerSliceMode, oh264SliceFixedNum)
	put32(l+oh264OffLayerSliceNum, int32(threads))
	put32(oh264OffComplexity, oh264LowComplexity)
	put32(oh264OffIntraPeriod, 0)
	put32(oh264OffSpsPpsIDStrategy, oh264ConstantID)
	put32(oh264OffEntropyCoding, 0)
	buf[oh264OffEnableFrameSkip] = 1
	le.PutUint16(buf[oh264OffMultipleThreadIdc:], uint16(threads))
	buf[oh264OffEnableDenoise] = 0
	// A window switch would otherwise become an unplanned IDR: a burst that stalls a slow link.
	buf[oh264OffSceneChangeDetect] = 0
	// Long-term references expect delivery feedback (ENCODER_LTR_MARKING_FEEDBACK) this stream
	// never sends; without it the encoder falls back to IDRs every few frames.
	buf[oh264OffLongTermRef] = 0
	put32(oh264OffLTRRefNum, 0)
	return nil
}

// oh264Collect copies the access unit out of the encoder's buffers, checking every length
// against the frame size the encoder reports (a layout mismatch fails here, not in a crash
// later).
func oh264Collect(bs *oh264FrameBSInfo) ([]byte, error) {
	if bs.frameType == oh264FrameTypeSkip || bs.layerNum == 0 {
		return nil, nil
	}
	if bs.layerNum < 0 || bs.layerNum > oh264MaxLayers || bs.frameSize <= 0 || bs.frameSize > 64<<20 {
		return nil, fmt.Errorf("OpenH264 returned %d layers / %d bytes", bs.layerNum, bs.frameSize)
	}
	out := make([]byte, 0, bs.frameSize)
	for i := 0; i < int(bs.layerNum); i++ {
		l := &bs.layers[i]
		if l.nalCount < 0 || l.nalCount > 4096 || (l.nalCount > 0 && (l.nalLengths == nil || l.bsBuf == nil)) {
			return nil, fmt.Errorf("OpenH264 layer %d: %d NAL units", i, l.nalCount)
		}
		n := 0
		for _, ln := range unsafe.Slice((*int32)(l.nalLengths), l.nalCount) {
			if ln < 0 {
				return nil, errors.New("negative NAL length")
			}
			n += int(ln)
		}
		if len(out)+n > int(bs.frameSize) {
			return nil, errors.New("OpenH264 NAL lengths exceed the frame size")
		}
		if n > 0 {
			out = append(out, unsafe.Slice((*byte)(l.bsBuf), n)...)
		}
	}
	if len(out) != int(bs.frameSize) {
		return nil, fmt.Errorf("OpenH264 frame is %d bytes, NAL units add up to %d", bs.frameSize, len(out))
	}
	return out, nil
}
