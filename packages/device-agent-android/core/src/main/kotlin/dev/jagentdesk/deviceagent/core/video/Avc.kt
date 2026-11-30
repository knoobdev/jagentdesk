// H.264 bitstream helpers for the live view's video (ADR-0076, docs/remote-devices-protocol.md
// § H.264 video). Port of the Go agent's internal/video/annexb.go: the wire carries Annex-B access
// units, every IDR preceded by SPS and PPS; keyframe headers carry the RFC 6381 codec string and
// the avcC record. MediaCodec emits Annex-B, with SPS/PPS once as BUFFER_FLAG_CODEC_CONFIG.
package dev.jagentdesk.deviceagent.core.video

import java.io.ByteArrayOutputStream
import java.util.Base64

object Avc {
    const val NAL_SLICE = 1
    const val NAL_IDR = 5
    const val NAL_SEI = 6
    const val NAL_SPS = 7
    const val NAL_PPS = 8
    const val NAL_AUD = 9

    private val START = byteArrayOf(0, 0, 0, 1)

    /** NAL units of an Annex-B buffer without start codes (3- and 4-byte start codes). */
    fun splitAnnexB(b: ByteArray): List<ByteArray> {
        val out = ArrayList<ByteArray>()
        var start = -1
        var i = 0
        while (i + 2 < b.size) {
            if (b[i].toInt() == 0 && b[i + 1].toInt() == 0 && b[i + 2].toInt() == 1) {
                if (start >= 0) {
                    var end = i
                    while (end > start && b[end - 1].toInt() == 0) end--
                    if (end > start) out.add(b.copyOfRange(start, end))
                }
                i += 3
                start = i
                continue
            }
            i++
        }
        if (start >= 0 && start < b.size) out.add(b.copyOfRange(start, b.size))
        return out
    }

    fun nalType(nal: ByteArray): Int = if (nal.isEmpty()) -1 else nal[0].toInt() and 0x1f

    fun joinAnnexB(nals: List<ByteArray>): ByteArray {
        val out = ByteArrayOutputStream(nals.sumOf { it.size + 4 })
        for (n in nals) {
            out.write(START)
            out.write(n)
        }
        return out.toByteArray()
    }

    data class SpsInfo(val profile: Int, val constraints: Int, val level: Int, val width: Int, val height: Int) {
        fun codecString(): String = "avc1.%02X%02X%02X".format(profile, constraints, level)
    }

    private fun unescape(nal: ByteArray, from: Int): ByteArray {
        val out = ByteArrayOutputStream(nal.size)
        var zeros = 0
        for (i in from until nal.size) {
            val b = nal[i].toInt() and 0xff
            if (zeros >= 2 && b == 3) {
                zeros = 0
                continue
            }
            out.write(b)
            zeros = if (b == 0) zeros + 1 else 0
        }
        return out.toByteArray()
    }

    private class Bits(val b: ByteArray) {
        var pos = 0
        fun bit(): Int {
            if (pos >= b.size * 8) throw IllegalArgumentException("SPS truncated")
            val v = (b[pos / 8].toInt() shr (7 - pos % 8)) and 1
            pos++
            return v
        }

        fun bits(n: Int): Int {
            var v = 0
            repeat(n) { v = (v shl 1) or bit() }
            return v
        }

        fun ue(): Int {
            var zeros = 0
            while (bit() == 0) {
                zeros++
                if (zeros > 31) throw IllegalArgumentException("bad exp-Golomb code")
            }
            return (1 shl zeros) - 1 + bits(zeros)
        }

        fun se(): Int {
            val v = ue()
            return if (v % 2 == 1) (v + 1) / 2 else -v / 2
        }
    }

    /** Profile, level and picture size from an SPS NAL unit (with its header byte). */
    fun parseSps(nal: ByteArray): SpsInfo {
        require(nalType(nal) == NAL_SPS && nal.size >= 4) { "not an SPS" }
        val profile = nal[1].toInt() and 0xff
        val r = Bits(unescape(nal, 4))
        r.ue() // seq_parameter_set_id
        var chroma = 1
        if (profile in setOf(100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135)) {
            chroma = r.ue()
            if (chroma == 3) r.bit()
            r.ue()
            r.ue()
            r.bit()
            if (r.bit() == 1) {
                val lists = if (chroma == 3) 12 else 8
                for (i in 0 until lists) {
                    if (r.bit() == 1) {
                        val size = if (i < 6) 16 else 64
                        var last = 8
                        var next = 8
                        repeat(size) {
                            if (next != 0) next = (last + r.se() + 256) % 256
                            if (next != 0) last = next
                        }
                    }
                }
            }
        }
        r.ue() // log2_max_frame_num_minus4
        when (r.ue()) {
            0 -> r.ue()
            1 -> {
                r.bit()
                r.se()
                r.se()
                repeat(r.ue()) { r.se() }
            }
        }
        r.ue() // max_num_ref_frames
        r.bit()
        val wMbs = r.ue()
        val hMapUnits = r.ue()
        val frameMbsOnly = r.bit()
        if (frameMbsOnly == 0) r.bit()
        r.bit() // direct_8x8_inference
        var width = (wMbs + 1) * 16
        var height = (2 - frameMbsOnly) * (hMapUnits + 1) * 16
        if (r.bit() == 1) {
            val c = IntArray(4) { r.ue() }
            var cropX = 1
            var cropY = 2 - frameMbsOnly
            if (chroma == 1) {
                cropX = 2; cropY = 2 * (2 - frameMbsOnly)
            } else if (chroma == 2) {
                cropX = 2; cropY = 2 - frameMbsOnly
            }
            width -= (c[0] + c[1]) * cropX
            height -= (c[2] + c[3]) * cropY
        }
        return SpsInfo(profile, nal[2].toInt() and 0xff, nal[3].toInt() and 0xff, width, height)
    }

    /** AVCDecoderConfigurationRecord (ISO/IEC 14496-15 §5.3.3.1), four-byte NAL lengths. */
    fun decoderConfig(sps: ByteArray, pps: ByteArray): ByteArray {
        require(nalType(sps) == NAL_SPS && sps.size >= 4 && nalType(pps) == NAL_PPS) { "need an SPS and a PPS" }
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(1, sps[1], sps[2], sps[3], 0xff.toByte(), 0xe1.toByte(), (sps.size shr 8).toByte(), sps.size.toByte()))
        out.write(sps)
        out.write(byteArrayOf(1, (pps.size shr 8).toByte(), pps.size.toByte()))
        out.write(pps)
        when (sps[1].toInt() and 0xff) {
            100, 110, 122, 144 -> out.write(byteArrayOf(0xfd.toByte(), 0xf8.toByte(), 0xf8.toByte(), 0))
        }
        return out.toByteArray()
    }

    class KeyframeConfig(val codecString: String, val avcC: String, val width: Int, val height: Int)

    fun configFor(sps: ByteArray, pps: ByteArray): KeyframeConfig {
        val info = parseSps(sps)
        return KeyframeConfig(info.codecString(), Base64.getEncoder().encodeToString(decoderConfig(sps, pps)), info.width, info.height)
    }
}

/** One access unit as it goes on the wire. */
class AccessUnit(val data: ByteArray, val keyframe: Boolean)

/**
 * Remembers the last SPS/PPS so every IDR can carry them. [normalize] drops AUD/SEI, records
 * parameter sets, marks IDRs and puts SPS+PPS in front of them. A buffer with only parameter sets
 * (MediaCodec's codec-config output) returns null.
 */
class ParamSets {
    var sps: ByteArray? = null
        private set
    var pps: ByteArray? = null
        private set

    fun normalize(annexB: ByteArray): AccessUnit? {
        val body = ArrayList<ByteArray>()
        var key = false
        for (nal in Avc.splitAnnexB(annexB)) {
            when (Avc.nalType(nal)) {
                Avc.NAL_SPS -> sps = nal
                Avc.NAL_PPS -> pps = nal
                Avc.NAL_AUD, Avc.NAL_SEI -> {}
                Avc.NAL_IDR -> {
                    key = true
                    body.add(nal)
                }
                else -> body.add(nal)
            }
        }
        if (body.isEmpty()) return null
        if (key) {
            val s = sps ?: throw IllegalStateException("IDR without SPS/PPS")
            val p = pps ?: throw IllegalStateException("IDR without SPS/PPS")
            body.add(0, p)
            body.add(0, s)
        }
        return AccessUnit(Avc.joinAnnexB(body), key)
    }
}
