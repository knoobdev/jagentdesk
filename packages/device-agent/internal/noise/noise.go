// Package noise is a byte-exact Go port of packages/relay/src/noise:
// Noise_NK_25519_ChaChaPoly_SHA256 (Noise rev 34) plus the protected record
// framing of packages/relay/src/protected-records.ts. The device agent is the
// initiator; the responder exists for the in-process test daemon.
package noise

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math"

	"golang.org/x/crypto/chacha20poly1305"
	"golang.org/x/crypto/curve25519"
)

const (
	ProtocolName    = "Noise_NK_25519_ChaChaPoly_SHA256"
	DHBytes         = 32
	TagBytes        = 16
	MaxMessageBytes = 65535
	hashLen         = 32
)

// ProtocolError mirrors NoiseProtocolError: any of these closes the channel.
type ProtocolError struct{ msg string }

func (e *ProtocolError) Error() string { return "noise: " + e.msg }

func perr(msg string) error { return &ProtocolError{msg} }

// KeyPair is an X25519 key pair.
type KeyPair struct {
	Public [32]byte
	Secret [32]byte
}

func GenerateKeyPair() (KeyPair, error) {
	var kp KeyPair
	if _, err := rand.Read(kp.Secret[:]); err != nil {
		return kp, err
	}
	return KeyPairFromSecret(kp.Secret[:])
}

func KeyPairFromSecret(secret []byte) (KeyPair, error) {
	var kp KeyPair
	if len(secret) != 32 {
		return kp, perr("secret key must be 32 bytes")
	}
	copy(kp.Secret[:], secret)
	pub, err := curve25519.X25519(kp.Secret[:], curve25519.Basepoint)
	if err != nil {
		return kp, err
	}
	copy(kp.Public[:], pub)
	return kp, nil
}

// CipherState is Noise §5.1 for ChaChaPoly; nonce = 4 zero bytes || u64 LE n.
type CipherState struct {
	k     []byte
	n     uint64
	clear bool
}

func (c *CipherState) initializeKey(k []byte) {
	if k == nil {
		c.k = nil
	} else {
		c.k = append([]byte(nil), k...)
	}
	c.n = 0
}

func (c *CipherState) HasKey() bool { return c.k != nil }

func nonceBytes(n uint64) []byte {
	nonce := make([]byte, 12)
	binary.LittleEndian.PutUint64(nonce[4:], n)
	return nonce
}

func (c *CipherState) EncryptWithAD(ad, plaintext []byte) ([]byte, error) {
	if c.clear {
		return nil, perr("nonce exhausted")
	}
	if c.k == nil {
		return append([]byte(nil), plaintext...), nil
	}
	if c.n == math.MaxUint64 {
		return nil, perr("nonce exhausted")
	}
	aead, err := chacha20poly1305.New(c.k)
	if err != nil {
		return nil, err
	}
	out := aead.Seal(nil, nonceBytes(c.n), plaintext, ad)
	c.n++
	return out, nil
}

func (c *CipherState) DecryptWithAD(ad, ciphertext []byte) ([]byte, error) {
	if c.clear {
		return nil, perr("nonce exhausted")
	}
	if c.k == nil {
		return append([]byte(nil), ciphertext...), nil
	}
	if c.n == math.MaxUint64 {
		return nil, perr("nonce exhausted")
	}
	aead, err := chacha20poly1305.New(c.k)
	if err != nil {
		return nil, err
	}
	out, err := aead.Open(nil, nonceBytes(c.n), ciphertext, ad)
	if err != nil {
		return nil, perr("authentication failed")
	}
	// Only a successful authentication advances the receive counter.
	c.n++
	return out, nil
}

// Clear zeroes the key; the state is unusable afterwards.
func (c *CipherState) Clear() {
	for i := range c.k {
		c.k[i] = 0
	}
	c.k = nil
	c.n = math.MaxUint64
	c.clear = true
}

type symmetricState struct {
	cipher CipherState
	ck     []byte
	h      []byte
}

func newSymmetricState(protocolName string) *symmetricState {
	name := []byte(protocolName)
	var h []byte
	if len(name) <= hashLen {
		h = make([]byte, hashLen)
		copy(h, name)
	} else {
		sum := sha256.Sum256(name)
		h = sum[:]
	}
	return &symmetricState{h: h, ck: append([]byte(nil), h...)}
}

func hmacSHA256(key, data []byte) []byte {
	m := hmac.New(sha256.New, key)
	m.Write(data)
	return m.Sum(nil)
}

func hkdf2(ck, ikm []byte) ([]byte, []byte) {
	temp := hmacSHA256(ck, ikm)
	o1 := hmacSHA256(temp, []byte{0x01})
	o2 := hmacSHA256(temp, append(append([]byte(nil), o1...), 0x02))
	return o1, o2
}

func (s *symmetricState) mixKey(ikm []byte) {
	ck, k := hkdf2(s.ck, ikm)
	s.ck = ck
	s.cipher.initializeKey(k)
}

func (s *symmetricState) mixHash(data []byte) {
	h := sha256.New()
	h.Write(s.h)
	h.Write(data)
	s.h = h.Sum(nil)
}

func (s *symmetricState) encryptAndHash(p []byte) ([]byte, error) {
	c, err := s.cipher.EncryptWithAD(s.h, p)
	if err != nil {
		return nil, err
	}
	s.mixHash(c)
	return c, nil
}

func (s *symmetricState) decryptAndHash(c []byte) ([]byte, error) {
	p, err := s.cipher.DecryptWithAD(s.h, c)
	if err != nil {
		return nil, err
	}
	s.mixHash(c)
	return p, nil
}

func (s *symmetricState) split() (*CipherState, *CipherState) {
	k1, k2 := hkdf2(s.ck, nil)
	c1, c2 := &CipherState{}, &CipherState{}
	c1.initializeKey(k1)
	c2.initializeKey(k2)
	for i := range s.ck {
		s.ck[i] = 0
	}
	s.cipher.Clear()
	return c1, c2
}

type token int

const (
	tokE token = iota
	tokES
	tokEE
)

var nkMessages = [][]token{{tokE, tokES}, {tokE, tokEE}}

// Handshake is one side of an NK handshake.
type Handshake struct {
	sym       *symmetricState
	initiator bool
	s         *KeyPair
	e         *KeyPair
	rs        []byte
	re        []byte
	index     int
	finished  bool
}

// NewInitiator starts the client side. ephemeral is for test vectors only.
func NewInitiator(remoteStatic, prologue []byte, ephemeral *KeyPair) (*Handshake, error) {
	if len(remoteStatic) != DHBytes {
		return nil, perr("remote static key must be 32 bytes")
	}
	hs := &Handshake{sym: newSymmetricState(ProtocolName), initiator: true, rs: append([]byte(nil), remoteStatic...), e: ephemeral}
	hs.sym.mixHash(prologue)
	hs.sym.mixHash(hs.rs)
	return hs, nil
}

// NewResponder starts the daemon side (used by tests).
func NewResponder(localStatic KeyPair, prologue []byte, ephemeral *KeyPair) *Handshake {
	s := localStatic
	hs := &Handshake{sym: newSymmetricState(ProtocolName), s: &s, e: ephemeral}
	hs.sym.mixHash(prologue)
	hs.sym.mixHash(s.Public[:])
	return hs
}

func (h *Handshake) nextTokens(writerIsInitiator bool) ([]token, error) {
	if h.IsComplete() || h.finished {
		return nil, perr("handshake complete")
	}
	if (h.index%2 == 0) != writerIsInitiator {
		return nil, perr("handshake message out of turn")
	}
	return nkMessages[h.index], nil
}

func (h *Handshake) mixDH(local *KeyPair, remote []byte) error {
	if local == nil || remote == nil {
		return perr("missing DH key")
	}
	shared, err := curve25519.X25519(local.Secret[:], remote)
	if err != nil {
		// x/crypto rejects the all-zero output, like isAllZero in the TS port.
		return perr("invalid DH public key")
	}
	h.sym.mixKey(shared)
	for i := range shared {
		shared[i] = 0
	}
	return nil
}

func (h *Handshake) dhPair() (*KeyPair, []byte) {
	if h.initiator {
		return h.e, h.rs
	}
	return h.s, h.re
}

func (h *Handshake) WriteMessage(payload []byte) ([]byte, error) {
	tokens, err := h.nextTokens(h.initiator)
	if err != nil {
		return nil, err
	}
	var out []byte
	for _, t := range tokens {
		switch t {
		case tokE:
			if h.e == nil {
				kp, err := GenerateKeyPair()
				if err != nil {
					return nil, err
				}
				h.e = &kp
			}
			out = append(out, h.e.Public[:]...)
			h.sym.mixHash(h.e.Public[:])
		case tokES:
			l, r := h.dhPair()
			if err := h.mixDH(l, r); err != nil {
				return nil, err
			}
		case tokEE:
			if err := h.mixDH(h.e, h.re); err != nil {
				return nil, err
			}
		}
	}
	c, err := h.sym.encryptAndHash(payload)
	if err != nil {
		return nil, err
	}
	out = append(out, c...)
	if len(out) > MaxMessageBytes {
		return nil, perr("handshake message too large")
	}
	h.index++
	return out, nil
}

func (h *Handshake) ReadMessage(message []byte) ([]byte, error) {
	if len(message) > MaxMessageBytes {
		return nil, perr("handshake message too large")
	}
	tokens, err := h.nextTokens(!h.initiator)
	if err != nil {
		return nil, err
	}
	off := 0
	for _, t := range tokens {
		switch t {
		case tokE:
			if len(message) < off+DHBytes {
				return nil, perr("handshake message truncated")
			}
			h.re = append([]byte(nil), message[off:off+DHBytes]...)
			off += DHBytes
			h.sym.mixHash(h.re)
		case tokES:
			l, r := h.dhPair()
			if err := h.mixDH(l, r); err != nil {
				return nil, err
			}
		case tokEE:
			if err := h.mixDH(h.e, h.re); err != nil {
				return nil, err
			}
		}
	}
	p, err := h.sym.decryptAndHash(message[off:])
	if err != nil {
		return nil, err
	}
	h.index++
	return p, nil
}

func (h *Handshake) IsComplete() bool { return h.index >= len(nkMessages) }

func (h *Handshake) HandshakeHash() []byte { return append([]byte(nil), h.sym.h...) }

// Split returns (send, receive) oriented for this side.
func (h *Handshake) Split() (send, receive *CipherState, err error) {
	if !h.IsComplete() {
		return nil, nil, perr("handshake incomplete")
	}
	if h.finished {
		return nil, nil, perr("handshake already split")
	}
	h.finished = true
	c1, c2 := h.sym.split()
	if h.e != nil {
		for i := range h.e.Secret {
			h.e.Secret[i] = 0
		}
		h.e = nil
	}
	if h.initiator {
		return c1, c2, nil
	}
	return c2, c1, nil
}

// ---------------------------------------------------------------------------
// Protected records (protected-records.ts)
//
//	chunk plaintext = kind(1) || flags(1) || totalLength(u32 BE) || data
//	wire record     = for each chunk: ciphertextLength(u16 BE) || ciphertext
// ---------------------------------------------------------------------------

type FrameKind byte

const (
	KindText   FrameKind = 0x00
	KindBinary FrameKind = 0x01

	flagFirst          = 0x01
	flagFinal          = 0x02
	headerBytes        = 6
	lengthPrefixBytes  = 2
	MaxChunkDataBytes  = MaxMessageBytes - TagBytes - headerBytes
	chunkOverheadBytes = lengthPrefixBytes + headerBytes + TagBytes
)

func ChunkCount(frameBytes int) int {
	if frameBytes <= 0 {
		return 1
	}
	return (frameBytes + MaxChunkDataBytes - 1) / MaxChunkDataBytes
}

func RecordByteLength(frameBytes int) int {
	return frameBytes + ChunkCount(frameBytes)*chunkOverheadBytes
}

func EncodeRecord(kind FrameKind, frame []byte, sender *CipherState) ([]byte, error) {
	if uint64(len(frame)) > math.MaxUint32 {
		return nil, perr("frame too large")
	}
	chunks := ChunkCount(len(frame))
	out := make([]byte, 0, RecordByteLength(len(frame)))
	for i := 0; i < chunks; i++ {
		start := i * MaxChunkDataBytes
		end := min(len(frame), start+MaxChunkDataBytes)
		pt := make([]byte, headerBytes+end-start)
		pt[0] = byte(kind)
		var flags byte
		if i == 0 {
			flags |= flagFirst
		}
		if i == chunks-1 {
			flags |= flagFinal
		}
		pt[1] = flags
		binary.BigEndian.PutUint32(pt[2:6], uint32(len(frame)))
		copy(pt[headerBytes:], frame[start:end])
		ct, err := sender.EncryptWithAD(nil, pt)
		if err != nil {
			return nil, err
		}
		out = binary.BigEndian.AppendUint16(out, uint16(len(ct)))
		out = append(out, ct...)
	}
	return out, nil
}

// DecodeRecord authenticates and reassembles one wire record; any violation is fatal.
func DecodeRecord(record []byte, receiver *CipherState) (FrameKind, []byte, error) {
	off := 0
	var (
		started  bool
		kind     FrameKind
		total    int
		expected int
		frame    []byte
		index    int
	)
	for off < len(record) {
		if started && index >= expected {
			return 0, nil, perr("unexpected chunk after final")
		}
		if len(record)-off < lengthPrefixBytes {
			return 0, nil, perr("record truncated")
		}
		ctLen := int(binary.BigEndian.Uint16(record[off:]))
		start := off + lengthPrefixBytes
		if ctLen < TagBytes+headerBytes || ctLen > MaxMessageBytes {
			return 0, nil, perr("invalid chunk length")
		}
		if len(record)-start < ctLen {
			return 0, nil, perr("record truncated")
		}
		pt, err := receiver.DecryptWithAD(nil, record[start:start+ctLen])
		if err != nil {
			return 0, nil, err
		}
		off = start + ctLen
		flags := pt[1]
		if flags&^(flagFirst|flagFinal) != 0 {
			return 0, nil, perr("reserved flag set")
		}
		ck := FrameKind(pt[0])
		if ck != KindText && ck != KindBinary {
			return 0, nil, perr("invalid frame kind")
		}
		ctotal := int(binary.BigEndian.Uint32(pt[2:6]))
		data := pt[headerBytes:]
		isFirst := flags&flagFirst != 0
		isFinal := flags&flagFinal != 0
		if !started {
			if !isFirst {
				return 0, nil, perr("record does not start with FIRST")
			}
			if RecordByteLength(ctotal) != len(record) {
				return 0, nil, perr("record length mismatch")
			}
			started, kind, total, expected = true, ck, ctotal, ChunkCount(ctotal)
			frame = make([]byte, 0, total)
		} else {
			if isFirst {
				return 0, nil, perr("FIRST repeated inside record")
			}
			if ck != kind {
				return 0, nil, perr("frame kind changed inside record")
			}
			if ctotal != total {
				return 0, nil, perr("frame length changed inside record")
			}
		}
		last := index == expected-1
		if isFinal != last {
			return 0, nil, perr("FINAL flag mismatch")
		}
		want := MaxChunkDataBytes
		if last {
			want = total - index*MaxChunkDataBytes
		}
		if len(data) != want {
			return 0, nil, perr("chunk size mismatch")
		}
		frame = append(frame, data...)
		index++
	}
	if !started {
		return 0, nil, perr("empty record")
	}
	if index != expected || len(frame) != total {
		return 0, nil, perr("record incomplete")
	}
	return kind, frame, nil
}

// Params is the 2-byte negotiated parameter payload carried in msg1/msg2.
type Params struct{ BinaryCiphertext bool }

func EncodeParams(p Params) []byte {
	var f byte
	if p.BinaryCiphertext {
		f = 0x01
	}
	return []byte{0x01, f}
}

func DecodeParams(b []byte) (Params, error) {
	if len(b) != 2 {
		return Params{}, perr("invalid parameter payload")
	}
	if b[0] != 0x01 {
		return Params{}, perr("unsupported parameter version")
	}
	if b[1]&^0x01 != 0 {
		return Params{}, perr("reserved parameter flag set")
	}
	return Params{BinaryCiphertext: b[1]&0x01 != 0}, nil
}

var ErrClosed = errors.New("noise: channel closed")

func init() {
	if MaxChunkDataBytes <= 0 {
		panic(fmt.Sprint("bad chunk size", MaxChunkDataBytes))
	}
}
