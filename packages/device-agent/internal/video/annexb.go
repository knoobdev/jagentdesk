package video

import (
	"encoding/base64"
	"errors"
	"fmt"
)

// H.264 bitstream helpers (ITU-T H.264 §7.3, ISO/IEC 14496-15 §5.3.3). The wire carries Annex-B
// access units (docs/remote-devices-protocol.md § H.264 video): NAL units behind 00 00 00 01 start
// codes, every IDR preceded by SPS and PPS. VideoToolbox emits length-prefixed NAL units (AVCC);
// Media Foundation and OpenH264 emit Annex-B.

// NAL unit types used here.
const (
	NALSlice = 1
	NALIDR   = 5
	NALSEI   = 6
	NALSPS   = 7
	NALPPS   = 8
	NALAUD   = 9
)

var startCode = []byte{0, 0, 0, 1}

// SplitAnnexB returns the NAL units of an Annex-B buffer without their start codes. Three- and
// four-byte start codes are both accepted; trailing zero bytes of a NAL belong to the next start
// code and are dropped.
func SplitAnnexB(b []byte) [][]byte {
	var nals [][]byte
	start := -1
	i := 0
	for i+2 < len(b) {
		if b[i] == 0 && b[i+1] == 0 && b[i+2] == 1 {
			if start >= 0 {
				end := i
				for end > start && b[end-1] == 0 {
					end--
				}
				if end > start {
					nals = append(nals, b[start:end])
				}
			}
			i += 3
			start = i
			continue
		}
		i++
	}
	if start >= 0 && start < len(b) {
		nals = append(nals, b[start:])
	}
	return nals
}

// NALType is the nal_unit_type of a NAL unit (without start code).
func NALType(nal []byte) int {
	if len(nal) == 0 {
		return -1
	}
	return int(nal[0] & 0x1f)
}

// JoinAnnexB writes NAL units behind four-byte start codes.
func JoinAnnexB(nals ...[]byte) []byte {
	n := 0
	for _, nal := range nals {
		n += 4 + len(nal)
	}
	out := make([]byte, 0, n)
	for _, nal := range nals {
		out = append(out, startCode...)
		out = append(out, nal...)
	}
	return out
}

// AVCCToAnnexB converts length-prefixed NAL units (lengthSize 1, 2 or 4 bytes) to Annex-B.
func AVCCToAnnexB(b []byte, lengthSize int) ([]byte, error) {
	if lengthSize != 1 && lengthSize != 2 && lengthSize != 4 {
		return nil, fmt.Errorf("NAL length size %d", lengthSize)
	}
	out := make([]byte, 0, len(b)+16)
	for len(b) > 0 {
		if len(b) < lengthSize {
			return nil, errors.New("truncated NAL length")
		}
		n := 0
		for i := 0; i < lengthSize; i++ {
			n = n<<8 | int(b[i])
		}
		b = b[lengthSize:]
		if n > len(b) {
			return nil, errors.New("NAL longer than the buffer")
		}
		out = append(out, startCode...)
		out = append(out, b[:n]...)
		b = b[n:]
	}
	return out, nil
}

// AccessUnit is one encoded picture as it goes on the wire.
type AccessUnit struct {
	// Data is Annex-B; a keyframe starts with SPS and PPS.
	Data     []byte
	Keyframe bool
	SPS, PPS []byte
}

// ParamSets remembers the last SPS/PPS an encoder produced so every IDR can carry them, as the
// protocol requires, even from encoders that emit them only once.
type ParamSets struct {
	SPS, PPS []byte
}

// Normalize drops access unit delimiters and SEI, records SPS/PPS, marks IDR access units as
// keyframes and puts the current SPS and PPS in front of every IDR.
func (p *ParamSets) Normalize(annexB []byte) (AccessUnit, error) {
	nals := SplitAnnexB(annexB)
	var body [][]byte
	key := false
	for _, nal := range nals {
		switch NALType(nal) {
		case NALSPS:
			p.SPS = append([]byte(nil), nal...)
		case NALPPS:
			p.PPS = append([]byte(nil), nal...)
		case NALAUD, NALSEI:
		case NALIDR:
			key = true
			body = append(body, nal)
		default:
			body = append(body, nal)
		}
	}
	if len(body) == 0 {
		return AccessUnit{}, nil
	}
	if key {
		if p.SPS == nil || p.PPS == nil {
			return AccessUnit{}, errors.New("IDR without SPS/PPS")
		}
		body = append([][]byte{p.SPS, p.PPS}, body...)
	}
	return AccessUnit{Data: JoinAnnexB(body...), Keyframe: key, SPS: p.SPS, PPS: p.PPS}, nil
}

// SPSInfo is what a decoder needs to know up front.
type SPSInfo struct {
	Profile, Constraints, Level int
	Width, Height               int
}

// CodecString is the RFC 6381 string WebCodecs configure() takes, e.g. avc1.42E01F.
func (s SPSInfo) CodecString() string {
	return fmt.Sprintf("avc1.%02X%02X%02X", s.Profile, s.Constraints, s.Level)
}

// unescape removes emulation prevention bytes (00 00 03 → 00 00).
func unescape(nal []byte) []byte {
	out := make([]byte, 0, len(nal))
	zeros := 0
	for _, b := range nal {
		if zeros >= 2 && b == 3 {
			zeros = 0
			continue
		}
		out = append(out, b)
		if b == 0 {
			zeros++
		} else {
			zeros = 0
		}
	}
	return out
}

type bitReader struct {
	b   []byte
	pos int
}

func (r *bitReader) bit() (int, error) {
	if r.pos >= len(r.b)*8 {
		return 0, errors.New("SPS truncated")
	}
	v := int(r.b[r.pos/8]>>(7-r.pos%8)) & 1
	r.pos++
	return v, nil
}

func (r *bitReader) bits(n int) (int, error) {
	v := 0
	for i := 0; i < n; i++ {
		b, err := r.bit()
		if err != nil {
			return 0, err
		}
		v = v<<1 | b
	}
	return v, nil
}

func (r *bitReader) ue() (int, error) {
	zeros := 0
	for {
		b, err := r.bit()
		if err != nil {
			return 0, err
		}
		if b == 1 {
			break
		}
		zeros++
		if zeros > 31 {
			return 0, errors.New("bad exp-Golomb code")
		}
	}
	rest, err := r.bits(zeros)
	if err != nil {
		return 0, err
	}
	return (1 << zeros) - 1 + rest, nil
}

func (r *bitReader) se() (int, error) {
	v, err := r.ue()
	if err != nil {
		return 0, err
	}
	if v%2 == 1 {
		return (v + 1) / 2, nil
	}
	return -v / 2, nil
}

func skipScalingList(r *bitReader, size int) error {
	last, next := 8, 8
	for j := 0; j < size; j++ {
		if next != 0 {
			d, err := r.se()
			if err != nil {
				return err
			}
			next = (last + d + 256) % 256
		}
		if next != 0 {
			last = next
		}
	}
	return nil
}

// ParseSPS reads profile, level and picture size from an SPS NAL unit (with its header byte).
func ParseSPS(nal []byte) (SPSInfo, error) {
	if NALType(nal) != NALSPS || len(nal) < 4 {
		return SPSInfo{}, errors.New("not an SPS")
	}
	info := SPSInfo{Profile: int(nal[1]), Constraints: int(nal[2]), Level: int(nal[3])}
	r := &bitReader{b: unescape(nal[4:])}
	if _, err := r.ue(); err != nil { // seq_parameter_set_id
		return info, err
	}
	chroma := 1
	switch info.Profile {
	case 100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135:
		var err error
		if chroma, err = r.ue(); err != nil {
			return info, err
		}
		if chroma == 3 {
			if _, err := r.bit(); err != nil {
				return info, err
			}
		}
		if _, err := r.ue(); err != nil { // bit_depth_luma
			return info, err
		}
		if _, err := r.ue(); err != nil { // bit_depth_chroma
			return info, err
		}
		if _, err := r.bit(); err != nil { // qpprime_y_zero_transform_bypass
			return info, err
		}
		present, err := r.bit()
		if err != nil {
			return info, err
		}
		if present == 1 {
			lists := 8
			if chroma == 3 {
				lists = 12
			}
			for i := 0; i < lists; i++ {
				f, err := r.bit()
				if err != nil {
					return info, err
				}
				if f == 1 {
					size := 16
					if i >= 6 {
						size = 64
					}
					if err := skipScalingList(r, size); err != nil {
						return info, err
					}
				}
			}
		}
	}
	if _, err := r.ue(); err != nil { // log2_max_frame_num_minus4
		return info, err
	}
	pocType, err := r.ue()
	if err != nil {
		return info, err
	}
	switch pocType {
	case 0:
		if _, err := r.ue(); err != nil {
			return info, err
		}
	case 1:
		if _, err := r.bit(); err != nil {
			return info, err
		}
		if _, err := r.se(); err != nil {
			return info, err
		}
		if _, err := r.se(); err != nil {
			return info, err
		}
		n, err := r.ue()
		if err != nil {
			return info, err
		}
		for i := 0; i < n; i++ {
			if _, err := r.se(); err != nil {
				return info, err
			}
		}
	}
	if _, err := r.ue(); err != nil { // max_num_ref_frames
		return info, err
	}
	if _, err := r.bit(); err != nil { // gaps_in_frame_num_value_allowed_flag
		return info, err
	}
	wMbs, err := r.ue()
	if err != nil {
		return info, err
	}
	hMapUnits, err := r.ue()
	if err != nil {
		return info, err
	}
	frameMbsOnly, err := r.bit()
	if err != nil {
		return info, err
	}
	if frameMbsOnly == 0 {
		if _, err := r.bit(); err != nil {
			return info, err
		}
	}
	if _, err := r.bit(); err != nil { // direct_8x8_inference_flag
		return info, err
	}
	width := (wMbs + 1) * 16
	height := (2 - frameMbsOnly) * (hMapUnits + 1) * 16
	crop, err := r.bit()
	if err != nil {
		return info, err
	}
	if crop == 1 {
		var c [4]int
		for i := range c {
			if c[i], err = r.ue(); err != nil {
				return info, err
			}
		}
		cropX, cropY := 1, 2-frameMbsOnly
		if chroma == 1 {
			cropX, cropY = 2, 2*(2-frameMbsOnly)
		} else if chroma == 2 {
			cropX, cropY = 2, 2-frameMbsOnly
		}
		width -= (c[0] + c[1]) * cropX
		height -= (c[2] + c[3]) * cropY
	}
	info.Width, info.Height = width, height
	return info, nil
}

// AVCDecoderConfig builds the avcC record (ISO/IEC 14496-15 §5.3.3.1) for one SPS and PPS with
// four-byte NAL lengths.
func AVCDecoderConfig(sps, pps []byte) ([]byte, error) {
	if NALType(sps) != NALSPS || len(sps) < 4 || NALType(pps) != NALPPS {
		return nil, errors.New("need an SPS and a PPS")
	}
	if len(sps) > 0xffff || len(pps) > 0xffff {
		return nil, errors.New("parameter set too long")
	}
	out := []byte{1, sps[1], sps[2], sps[3], 0xff, 0xe1, byte(len(sps) >> 8), byte(len(sps))}
	out = append(out, sps...)
	out = append(out, 1, byte(len(pps)>>8), byte(len(pps)))
	out = append(out, pps...)
	switch sps[1] {
	case 100, 110, 122, 144:
		// High profiles add chroma format and bit depths; 4:2:0 8-bit, no SPS extensions.
		out = append(out, 0xfc|1, 0xf8, 0xf8, 0)
	}
	return out, nil
}

// KeyframeConfig is the decoder configuration a keyframe header carries.
type KeyframeConfig struct {
	CodecString string
	AvcC        string // base64
	Width       int
	Height      int
}

// ConfigFor reads the decoder configuration from the parameter sets of a keyframe.
func ConfigFor(sps, pps []byte) (KeyframeConfig, error) {
	info, err := ParseSPS(sps)
	if err != nil {
		return KeyframeConfig{}, err
	}
	avcc, err := AVCDecoderConfig(sps, pps)
	if err != nil {
		return KeyframeConfig{}, err
	}
	return KeyframeConfig{CodecString: info.CodecString(), AvcC: base64.StdEncoding.EncodeToString(avcc), Width: info.Width, Height: info.Height}, nil
}
