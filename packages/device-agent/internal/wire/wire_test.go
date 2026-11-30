package wire

import (
	"bytes"
	"testing"
)

// Vector produced by derivePairingSas in packages/relay (both sides agree).
func TestPairingSASMatchesTypeScript(t *testing.T) {
	sc := bytes.Repeat([]byte{7}, 32)
	sh := bytes.Repeat([]byte{9}, 32)
	pkC := "E75P6uryBMf9M1j8nAByGIHRdCeBKCJ-xnTzf3_pe20"
	pkH := "V9tLNZ8jrl4Ubk4lEgVnBHIlBjSMFQwUdT0Mkz0E1CE"
	nC := "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"
	nH := "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI"
	got, err := DerivePairingSAS(sc, pkH, nC, nH, pkC, pkH)
	if err != nil || got != "092289" {
		t.Fatalf("client sas %q %v", got, err)
	}
	got, err = DerivePairingSAS(sh, pkC, nC, nH, pkC, pkH)
	if err != nil || got != "092289" {
		t.Fatalf("host sas %q %v", got, err)
	}
}

func TestBinaryEnvelope(t *testing.T) {
	b, err := EncodeBinary(map[string]any{"type": "device.file.chunk", "transferId": "t1", "offset": 5}, []byte("abc"))
	if err != nil {
		t.Fatal(err)
	}
	h, p, ok := DecodeBinary(b)
	if !ok || string(p) != "abc" || string(h) != `{"offset":5,"transferId":"t1","type":"device.file.chunk"}` {
		t.Fatalf("%s %q %v", h, p, ok)
	}
	if _, _, ok := DecodeBinary([]byte("JDB1\x00\x00\x00\x09{}")); ok {
		t.Fatal("short header accepted")
	}
}

func TestPairingLinkAndSetupCode(t *testing.T) {
	o := &PairingOffer{V: 1, ServerID: "srv", DaemonPublicKeyB64: "k", PK: "pk", ExpiresAt: 1}
	o.Relay.Endpoint = "relay.example:443"
	back, err := ParsePairingLink(EncodePairingLink(o))
	if err != nil || back.ServerID != "srv" || back.Relay.Endpoint != "relay.example:443" {
		t.Fatalf("%+v %v", back, err)
	}
	if c, err := NormalizeSetupCode("abcd-efgh"); err != nil || c != "ABCDEFGH" {
		t.Fatalf("%s %v", c, err)
	}
	if _, err := NormalizeSetupCode("ABCD-EFGI"); err == nil {
		t.Fatal("I accepted")
	}
}
