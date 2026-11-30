package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.agent.LiveLevel
import dev.jagentdesk.deviceagent.core.agent.LiveRate
import dev.jagentdesk.deviceagent.core.wire.Wire
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// Same simulated bottleneck as the Go agent's live_test.go: frames queue at `capacity` bytes/s
// and come back as acks after `baseMs`; a 1280 px q60 frame is 96 KB.
class LiveRateTest {
    private fun frameBytes(l: LiveLevel): Double {
        val e = l.edge / 1280.0
        return 96_000 * e * e * (0.4 + l.quality / 100.0)
    }

    /** Runs [r] for [ms] and returns the frames per second delivered over the last 10 s. */
    private fun run(r: LiveRate, capacity: Double, baseMs: Long, ms: Long): Double {
        var busyUntil = 0.0
        val inflight = ArrayDeque<LongArray>() // sent, ack at, bytes
        var next = 0L
        var delivered = 0
        var now = 0L
        while (now < ms) {
            while (inflight.isNotEmpty() && inflight.first()[1] <= now) {
                val (sent, ackAt, bytes) = inflight.removeFirst()
                r.ack((ackAt - sent).toDouble(), bytes, now)
                if (ms - now <= 10_000) delivered++
            }
            if (now >= next) {
                if (inflight.size >= r.window()) {
                    r.blocked(now)
                } else {
                    next = now + r.intervalMs().toLong()
                    val start = maxOf(now.toDouble(), busyUntil)
                    val bytes = frameBytes(r.current())
                    r.sent(bytes.toInt())
                    busyUntil = start + bytes / capacity * 1000
                    inflight.addLast(longArrayOf(now, (busyUntil + baseMs).toLong(), bytes.toLong()))
                }
            }
            now += 5
        }
        return delivered / 10.0
    }

    @Test
    fun twoMegabitsKeepsTheRateAndLowersQuality() {
        val r = LiveRate(15.0, 1280, 60, 0)
        val fps = run(r, 250_000.0, 80, 60_000)
        assertTrue("2 Mbit/s delivered $fps fps", fps >= 8)
        assertTrue("quality was not lowered", r.level > 1)
    }

    @Test
    fun fastLinkKeepsFullQuality() {
        val r = LiveRate(15.0, 1280, 60, 0)
        val fps = run(r, 12_500_000.0, 20, 30_000)
        assertTrue("fast link delivered $fps fps", fps >= 14)
        assertEquals(LiveLevel(1280, 60), r.current())
    }

    @Test
    fun frameRateDropsOnlyAtTheBottomOfTheLadder() {
        val r = LiveRate(15.0, 1280, 60, 0)
        run(r, 40_000.0, 80, 90_000)
        assertEquals(LiveRate.LADDER.lastIndex, r.level)
        assertTrue("fps ${r.fps}", r.fps < 15)
    }

    @Test
    fun windowFollowsTheQuietestRoundTrip() {
        val r = LiveRate(15.0, 1280, 60, 0)
        assertEquals(Wire.LIVE_MAX_UNACKED_FRAMES, r.window())
        r.ack(300.0, 10_000, 0)
        assertEquals(6, r.window())
        // Queueing raises the smoothed round trip, not the window.
        for (i in 1..20) r.ack(3_000.0, 10_000, i * 10L)
        assertEquals(6, r.window())
    }
}
