package noise

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"testing"
)

type vectorFile struct {
	Vectors []struct {
		Name          string `json:"name"`
		InitPrologue  string `json:"init_prologue"`
		InitEphemeral string `json:"init_ephemeral"`
		InitRemote    string `json:"init_remote_static"`
		RespPrologue  string `json:"resp_prologue"`
		RespStatic    string `json:"resp_static"`
		RespEphemeral string `json:"resp_ephemeral"`
		HandshakeHash string `json:"handshake_hash"`
		Messages      []struct {
			Payload    string `json:"payload"`
			Ciphertext string `json:"ciphertext"`
		} `json:"messages"`
	} `json:"vectors"`
}

func mustHex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The same vectors packages/relay/src/noise/noise.test.ts checks, so the Go and
// TS handshakes are byte-identical.
func TestVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/nk-25519-chachapoly-sha256.json")
	if err != nil {
		t.Fatal(err)
	}
	var vf vectorFile
	if err := json.Unmarshal(raw, &vf); err != nil {
		t.Fatal(err)
	}
	if len(vf.Vectors) == 0 {
		t.Fatal("no vectors")
	}
	for _, v := range vf.Vectors {
		respStatic, _ := KeyPairFromSecret(mustHex(t, v.RespStatic))
		if hex.EncodeToString(respStatic.Public[:]) != v.InitRemote {
			t.Fatal("responder static mismatch")
		}
		ie, _ := KeyPairFromSecret(mustHex(t, v.InitEphemeral))
		re, _ := KeyPairFromSecret(mustHex(t, v.RespEphemeral))
		ini, err := NewInitiator(mustHex(t, v.InitRemote), mustHex(t, v.InitPrologue), &ie)
		if err != nil {
			t.Fatal(err)
		}
		resp := NewResponder(respStatic, mustHex(t, v.RespPrologue), &re)
		m1, m2 := v.Messages[0], v.Messages[1]
		msg1, err := ini.WriteMessage(mustHex(t, m1.Payload))
		if err != nil || hex.EncodeToString(msg1) != m1.Ciphertext {
			t.Fatalf("msg1 mismatch: %v", err)
		}
		p1, err := resp.ReadMessage(msg1)
		if err != nil || hex.EncodeToString(p1) != m1.Payload {
			t.Fatalf("msg1 payload: %v", err)
		}
		msg2, err := resp.WriteMessage(mustHex(t, m2.Payload))
		if err != nil || hex.EncodeToString(msg2) != m2.Ciphertext {
			t.Fatalf("msg2 mismatch: %v", err)
		}
		p2, err := ini.ReadMessage(msg2)
		if err != nil || hex.EncodeToString(p2) != m2.Payload {
			t.Fatalf("msg2 payload: %v", err)
		}
		if v.HandshakeHash != "" && hex.EncodeToString(ini.HandshakeHash()) != v.HandshakeHash {
			t.Fatal("handshake hash mismatch")
		}
		is, ir, _ := ini.Split()
		rs, rr, _ := resp.Split()
		for i, m := range v.Messages[2:] {
			sender, receiver := is, rr
			if i%2 == 1 {
				sender, receiver = rs, ir
			}
			ct, err := sender.EncryptWithAD(nil, mustHex(t, m.Payload))
			if err != nil || hex.EncodeToString(ct) != m.Ciphertext {
				t.Fatalf("transport %d mismatch", i)
			}
			pt, err := receiver.DecryptWithAD(nil, ct)
			if err != nil || hex.EncodeToString(pt) != m.Payload {
				t.Fatalf("transport %d decrypt", i)
			}
		}
	}
}

func pair(t *testing.T) (*CipherState, *CipherState) {
	kp, _ := GenerateKeyPair()
	ini, _ := NewInitiator(kp.Public[:], []byte("p"), nil)
	resp := NewResponder(kp, []byte("p"), nil)
	m1, _ := ini.WriteMessage(nil)
	if _, err := resp.ReadMessage(m1); err != nil {
		t.Fatal(err)
	}
	m2, _ := resp.WriteMessage(nil)
	if _, err := ini.ReadMessage(m2); err != nil {
		t.Fatal(err)
	}
	s, _, _ := ini.Split()
	_, r, _ := resp.Split()
	return s, r
}

func TestRecordsRoundTripMultiChunk(t *testing.T) {
	s, r := pair(t)
	for _, size := range []int{0, 1, MaxChunkDataBytes, MaxChunkDataBytes + 1, 3*MaxChunkDataBytes + 17} {
		frame := bytes.Repeat([]byte{0xab}, size)
		wire, err := EncodeRecord(KindBinary, frame, s)
		if err != nil {
			t.Fatal(err)
		}
		if len(wire) != RecordByteLength(size) {
			t.Fatalf("size %d: wire %d want %d", size, len(wire), RecordByteLength(size))
		}
		kind, got, err := DecodeRecord(wire, r)
		if err != nil || kind != KindBinary || !bytes.Equal(got, frame) {
			t.Fatalf("size %d: %v", size, err)
		}
	}
}

func TestRecordTamperFails(t *testing.T) {
	s, r := pair(t)
	wire, _ := EncodeRecord(KindText, []byte("hello"), s)
	wire[len(wire)-1] ^= 1
	if _, _, err := DecodeRecord(wire, r); err == nil {
		t.Fatal("tampered record accepted")
	}
}

func TestRecordTruncatedMultiChunkFails(t *testing.T) {
	s, r := pair(t)
	wire, _ := EncodeRecord(KindBinary, make([]byte, MaxChunkDataBytes+5), s)
	if _, _, err := DecodeRecord(wire[:len(wire)-30], r); err == nil {
		t.Fatal("truncated record accepted")
	}
}

func TestParams(t *testing.T) {
	p, err := DecodeParams(EncodeParams(Params{BinaryCiphertext: true}))
	if err != nil || !p.BinaryCiphertext {
		t.Fatal(err)
	}
	if _, err := DecodeParams([]byte{1, 2}); err == nil {
		t.Fatal("reserved flag accepted")
	}
}
