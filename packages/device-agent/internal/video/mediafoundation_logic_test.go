package video

import (
	"bytes"
	"testing"
)

func TestPrependParamSetsOnlyForAnIDRWithoutSPS(t *testing.T) {
	sps := testSPS(77, 40, 1920, 1080)
	header := JoinAnnexB(sps, testPPS)
	idr := JoinAnnexB([]byte{0x65, 0x88, 1})
	got := PrependParamSets(idr, header)
	nals := SplitAnnexB(got)
	if len(nals) != 3 || NALType(nals[0]) != NALSPS || NALType(nals[1]) != NALPPS || NALType(nals[2]) != NALIDR {
		t.Fatalf("IDR without SPS: %x", nals)
	}
	withSPS := JoinAnnexB(sps, testPPS, []byte{0x65, 0x88, 2})
	if !bytes.Equal(PrependParamSets(withSPS, header), withSPS) {
		t.Fatal("SPS added twice")
	}
	p := JoinAnnexB([]byte{0x41, 0x9a})
	if !bytes.Equal(PrependParamSets(p, header), p) {
		t.Fatal("P-frame changed")
	}
	if !bytes.Equal(PrependParamSets(idr, nil), idr) {
		t.Fatal("nil header changed the IDR")
	}
}
