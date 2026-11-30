package video

// PrependParamSets returns au with the parameter sets in front when au holds an IDR but no SPS.
// Some Media Foundation encoders announce SPS/PPS only on their output type
// (MF_MT_MPEG_SEQUENCE_HEADER, Annex-B) and not in the stream; the protocol needs them in front
// of every keyframe. paramSets may be nil.
func PrependParamSets(au, paramSets []byte) []byte {
	if len(paramSets) == 0 {
		return au
	}
	idr, sps := false, false
	for _, nal := range SplitAnnexB(au) {
		switch NALType(nal) {
		case NALIDR:
			idr = true
		case NALSPS:
			sps = true
		}
	}
	if !idr || sps {
		return au
	}
	sets := SplitAnnexB(paramSets)
	if len(sets) == 0 {
		return au
	}
	out := JoinAnnexB(sets...)
	return append(out, au...)
}
