package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.video.Avc
import dev.jagentdesk.deviceagent.core.video.EncodedChunk
import dev.jagentdesk.deviceagent.core.video.Feedback
import dev.jagentdesk.deviceagent.core.video.ParamSets
import dev.jagentdesk.deviceagent.core.video.VideoPacketizer
import dev.jagentdesk.deviceagent.core.video.VideoRate
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.Base64

/** Builds test SPS NAL units (same generator as the Go agent's video_test.go). */
object TestSps {
    private class Writer {
        val out = ArrayList<Int>()
        var nbit = 0
        fun bit(v: Int) {
            if (nbit % 8 == 0) out.add(0)
            if (v != 0) out[out.size - 1] = out.last() or (1 shl (7 - nbit % 8))
            nbit++
        }

        fun bits(v: Int, n: Int) {
            for (i in n - 1 downTo 0) bit((v shr i) and 1)
        }

        fun ue(value: Int) {
            val v = value + 1
            var n = 0
            var t = v
            while (t > 1) {
                t = t shr 1; n++
            }
            bits(0, n)
            bits(v, n + 1)
        }
    }

    private fun escape(b: List<Int>): ByteArray {
        val out = ByteArrayOutputStream()
        var zeros = 0
        for (c in b) {
            if (zeros >= 2 && c <= 3) {
                out.write(3); zeros = 0
            }
            out.write(c)
            zeros = if (c == 0) zeros + 1 else 0
        }
        return out.toByteArray()
    }

    fun sps(profile: Int, level: Int, w: Int, h: Int): ByteArray {
        val bw = Writer()
        bw.ue(0)
        if (profile == 100) {
            bw.ue(1); bw.ue(0); bw.ue(0); bw.bit(0); bw.bit(0)
        }
        bw.ue(0)
        bw.ue(2)
        bw.ue(1)
        bw.bit(0)
        val mbW = (w + 15) / 16
        val mbH = (h + 15) / 16
        bw.ue(mbW - 1)
        bw.ue(mbH - 1)
        bw.bit(1)
        bw.bit(1)
        val cropR = (mbW * 16 - w) / 2
        val cropB = (mbH * 16 - h) / 2
        if (cropR != 0 || cropB != 0) {
            bw.bit(1); bw.ue(0); bw.ue(cropR); bw.ue(0); bw.ue(cropB)
        } else {
            bw.bit(0)
        }
        bw.bit(0)
        bw.bit(1)
        val constraints = if (profile == 100) 0 else 0xC0
        return byteArrayOf(0x67, profile.toByte(), constraints.toByte(), level.toByte()) + escape(bw.out)
    }

    val pps = byteArrayOf(0x68, 0xce.toByte(), 0x3c, 0x80.toByte())
    val idr = byteArrayOf(0x65, 0x88.toByte(), 0x84.toByte())
    val p = byteArrayOf(0x41, 0x9a.toByte(), 1)
}

class AvcTest {
    @Test
    fun parsesProfileLevelAndCroppedSize() {
        for ((profile, level, w, h) in listOf(listOf(66, 31, 1280, 720), listOf(66, 40, 1920, 1080), listOf(100, 42, 1918, 1078), listOf(100, 51, 3840, 2160))) {
            val info = Avc.parseSps(TestSps.sps(profile, level, w, h))
            assertEquals(listOf(profile, level, w, h), listOf(info.profile, info.level, info.width, info.height))
        }
        assertEquals("avc1.42C01F", Avc.parseSps(TestSps.sps(66, 31, 1280, 720)).codecString())
    }

    @Test
    fun splitsMixedStartCodesAndJoins() {
        val sps = TestSps.sps(66, 31, 1280, 720)
        val b = byteArrayOf(0, 0, 1) + sps + byteArrayOf(0, 0, 0, 0, 1) + TestSps.pps + byteArrayOf(0, 0, 1) + TestSps.idr
        val nals = Avc.splitAnnexB(b)
        assertEquals(3, nals.size)
        assertArrayEquals(sps, nals[0])
        assertArrayEquals(TestSps.pps, nals[1])
        assertArrayEquals(TestSps.idr, Avc.splitAnnexB(Avc.joinAnnexB(nals))[2])
    }

    @Test
    fun buildsTheAvcCRecord() {
        val sps = TestSps.sps(66, 31, 1280, 720)
        val rec = Avc.decoderConfig(sps, TestSps.pps)
        assertEquals(listOf(1, 66, 31, 0xff, 0xe1), listOf(rec[0].toInt(), rec[1].toInt(), rec[3].toInt(), rec[4].toInt() and 0xff, rec[5].toInt() and 0xff))
        val n = ((rec[6].toInt() and 0xff) shl 8) or (rec[7].toInt() and 0xff)
        assertArrayEquals(sps, rec.copyOfRange(8, 8 + n))
        assertArrayEquals(TestSps.pps, rec.copyOfRange(11 + n, rec.size))
        val cfg = Avc.configFor(sps, TestSps.pps)
        assertArrayEquals(rec, Base64.getDecoder().decode(cfg.avcC))
        assertEquals(1280, cfg.width)
    }

    @Test
    fun paramSetsGoInFrontOfEveryIdrAndConfigAloneIsNothing() {
        val ps = ParamSets()
        val sps = TestSps.sps(66, 31, 640, 360)
        assertNull(ps.normalize(Avc.joinAnnexB(listOf(sps, TestSps.pps))))
        val aud = byteArrayOf(0x09, 0xf0.toByte())
        val key = ps.normalize(Avc.joinAnnexB(listOf(aud, TestSps.idr)))!!
        assertTrue(key.keyframe)
        assertEquals(listOf(Avc.NAL_SPS, Avc.NAL_PPS, Avc.NAL_IDR), Avc.splitAnnexB(key.data).map { Avc.nalType(it) })
        val p = ps.normalize(Avc.joinAnnexB(listOf(aud, TestSps.p)))!!
        assertFalse(p.keyframe)
        assertEquals(listOf(Avc.NAL_SLICE), Avc.splitAnnexB(p.data).map { Avc.nalType(it) })
    }
}

class VideoPacketizerTest {
    private val sps = TestSps.sps(66, 31, 1280, 720)

    @Test
    fun codecConfigOnceThenEveryIdrCarriesItAndNoPFrameBeforeTheFirstIdr() {
        var requests = 0
        val p = VideoPacketizer({ requests++ }, firstSeq = 5)
        assertNull(p.accept(EncodedChunk(Avc.joinAnnexB(listOf(sps, TestSps.pps)), 0, false, true), 1000))
        assertNull(p.accept(EncodedChunk(Avc.joinAnnexB(listOf(TestSps.p)), 1000, false, false), 1000))
        assertEquals(1, requests)
        val key = p.accept(EncodedChunk(Avc.joinAnnexB(listOf(TestSps.idr)), 40_000, true, false), 1040)!!
        assertTrue(key.keyframe)
        assertEquals(5L, key.seq)
        assertEquals(0L, key.tsUs)
        assertEquals("avc1.42C01F", key.codecString)
        assertNotNull(key.avcC)
        assertEquals(Avc.NAL_SPS, Avc.nalType(Avc.splitAnnexB(key.data)[0]))
        val next = p.accept(EncodedChunk(Avc.joinAnnexB(listOf(TestSps.p)), 73_000, false, false), 1073)!!
        assertEquals(6L, next.seq)
        assertEquals(33_000L, next.tsUs)
        assertNull(next.codecString)
        // A later IDR gets the remembered SPS/PPS although the encoder sent them only once.
        val again = p.accept(EncodedChunk(Avc.joinAnnexB(listOf(TestSps.idr)), 100_000, true, false), 1100)!!
        assertEquals(listOf(Avc.NAL_SPS, Avc.NAL_PPS, Avc.NAL_IDR), Avc.splitAnnexB(again.data).map { Avc.nalType(it) })
    }

    @Test
    fun asksForAnIdrEveryFourSeconds() {
        var requests = 0
        val p = VideoPacketizer({ requests++ })
        p.accept(EncodedChunk(Avc.joinAnnexB(listOf(sps, TestSps.pps, TestSps.idr)), 0, true, false), 0)
        p.tick(3_999)
        assertEquals(0, requests)
        p.tick(4_000)
        p.tick(4_100)
        assertEquals(1, requests)
    }
}

/** Mirrors the Go agent's rate_test.go. */
class VideoRateTest {
    private fun feed(r: VideoRate, start: Long, n: Int, fps: Double, rtt: Double, bytes: Long): Long {
        var now = start
        val step = (1000.0 / fps).toLong()
        repeat(n) {
            now += step
            r.ack(rtt, bytes, now)
        }
        return now
    }

    @Test
    fun startsInTheMiddleAndClamps() {
        val r = VideoRate(0, 0, 0.0, 0)
        assertEquals(VideoRate.DEFAULT_START_KBPS, r.kbps.toInt())
        assertEquals(30.0, r.fps, 0.0)
        val c = VideoRate(500, 1500, 90.0, 0)
        assertEquals(1500, c.kbps.toInt())
        assertEquals(60.0, c.fps, 0.0)
    }

    @Test
    fun bitrateGoesDownBeforeTheFrameRate() {
        val r = VideoRate(500, 8000, 30.0, 0)
        var now = feed(r, 0, 30, 30.0, 20.0, 8000)
        val start = r.kbps.toInt()
        now = feed(r, now, 60, 30.0, 400.0, 8000)
        assertTrue("bitrate ${r.kbps} from $start", r.kbps < start && r.kbps <= 2000)
        assertEquals(30.0, r.fps, 0.0)
        var i = 0
        while (i++ < 20 && r.kbps > r.minKbps) now = feed(r, now, 15, 30.0, 600.0, 2000)
        assertEquals(r.minKbps, r.kbps.toInt())
        feed(r, now, 30, 30.0, 600.0, 2000)
        assertTrue("fps ${r.fps}", r.fps < 30 && r.fps >= VideoRate.MIN_FPS)
    }

    @Test
    fun probesFrameRateFirstThenBitrate() {
        // Start low, as after a congested minute.
        val low = VideoRate(500, 8000, 30.0, 0)
        low.kbps = 1000.0
        low.fps = 15.0
        var now = 0L
        repeat(600) {
            now += 50
            low.ack(20.0, 4000, now)
            assertTrue("bitrate ${low.kbps} rose at fps ${low.fps}", low.kbps <= 1000 || low.fps >= 30)
        }
        assertEquals(30.0, low.fps, 0.0)
        assertTrue(low.kbps > 1000 && low.kbps <= 8000)
    }

    @Test
    fun cutsOnceToTheDeliveredRate() {
        val r = VideoRate(500, 8000, 30.0, 0)
        var now = feed(r, 0, 60, 30.0, 30.0, 10_000)
        now = feed(r, now, 30, 30.0, 600.0, 8000)
        assertTrue("cut to ${r.kbps} on a 1.9 Mbit/s link", r.kbps >= 1400)
    }

    @Test
    fun keyframeQueueIsNotCongestion() {
        val r = VideoRate(500, 8000, 30.0, 0)
        var now = feed(r, 0, 60, 30.0, 30.0, 8000)
        val before = r.kbps
        r.keyframeSent(150_000, now)
        now = feed(r, now, 10, 30.0, 400.0, 8000)
        assertTrue("keyframe queue cut ${r.kbps}", r.kbps >= before)
        feed(r, now, 60, 30.0, 600.0, 8000)
        assertTrue("persistent queue ignored ${r.kbps}", r.kbps < before)
    }

    @Test
    fun followsViewerFeedback() {
        val r = VideoRate(500, 8000, 30.0, 0)
        var now = feed(r, 0, 30, 30.0, 20.0, 8000)
        val before = r.kbps
        now += 300
        assertTrue(r.feedback(Feedback(dropped = 3), now))
        assertTrue(r.kbps < before)
        now += 1000
        r.feedback(Feedback(queuedBytes = 1L shl 20), now)
        assertTrue("${r.kbps}", r.kbps < before * 0.7)
        r.feedback(Feedback(maxKbps = 800), now)
        repeat(20) { now = feed(r, now, 60, 30.0, 20.0, 2000) }
        assertTrue("${r.kbps}", r.kbps <= 800)
        val k = r.kbps
        now += 1000
        r.feedback(Feedback(decodeMs = 40.0), now)
        assertTrue(r.fps < 30)
        assertEquals(k, r.kbps, 0.0)
    }

    @Test
    fun windowFollowsTheQuietestRoundTrip() {
        val r = VideoRate(500, 8000, 30.0, 0)
        assertEquals(3, r.window())
        val now = feed(r, 0, 10, 30.0, 100.0, 1000)
        assertEquals(4, r.window())
        feed(r, now, 10, 30.0, 900.0, 1000)
        assertTrue(r.window() <= 4)
    }
}
