// Live view rate control (ADR-0074 §2), a port of the Go agent's internal/agent/live.go liveRate:
// ack round trips and frame production times choose a quality level, a frame rate and a window.
// Quality and size go down first, the frame rate after that. Times are milliseconds. Not thread
// safe; the stream's loop owns it.
package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.Wire
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** One rung of the quality ladder: the frame's longest edge and the JPEG quality. */
data class LiveLevel(val edge: Int, val quality: Int)

class LiveRate(private val maxFps: Double, maxEdge: Int, quality: Int, now: Long) {
    companion object {
        val LADDER = listOf(
            LiveLevel(1280, 70), LiveLevel(1280, 60), LiveLevel(1120, 55), LiveLevel(960, 50), LiveLevel(832, 45),
            LiveLevel(720, 40), LiveLevel(640, 36), LiveLevel(560, 32), LiveLevel(480, 30),
        )
        const val MIN_FPS = 2.0
        const val KEYFRAME_EVERY_MS = 2_000L
        private const val QUEUE_HIGH_MS = 150.0
        private const val QUEUE_LOW_MS = 50.0
        private const val PROBE_IDLE_MS = 2_000L
        private const val MIN_RTT_WINDOW_MS = 10_000L
        private const val MAX_RTT_MS = 1_000.0
        private const val RATE_SPAN_MS = 2_000L
    }

    private val top: Int = LADDER.indexOfFirst { it.edge <= maxEdge && it.quality <= quality }.let { if (it < 0) LADDER.lastIndex else it }
    var level: Int = top
        private set
    var fps: Double = maxFps
        private set
    var srttMs: Double = 0.0
        private set
    private var minRttMs = 0.0
    private var minRttAt = 0L
    private var lastChange = now
    private var samples = 0
    private val acks = ArrayDeque<LongArray>() // (at, bytes)
    private val size = DoubleArray(LADDER.size)
    private var blockedAt = Long.MIN_VALUE / 2
    var captureMs = 0.0
        private set
    var encodeMs = 0.0
        private set

    fun current(): LiveLevel = LADDER[level]

    fun intervalMs(): Double = 1000.0 / fps

    /** Frames that may be in flight: one round trip at the target rate, at least protocol v1's two. */
    fun window(): Int {
        if (samples == 0) return Wire.LIVE_MAX_UNACKED_FRAMES
        // The quietest round trip, not the smoothed one: queueing must not grow the window.
        val n = ceil(minRttMs / 1000.0 * fps).toInt() + 1
        return n.coerceIn(Wire.LIVE_MAX_UNACKED_FRAMES, Wire.LIVE_MAX_IN_FLIGHT_FRAMES)
    }

    private fun queueDelayMs(): Double = if (samples == 0) 0.0 else max(srttMs - minRttMs, 0.0)

    /** The stream had a frame to send but its window was full. */
    fun blocked(now: Long) {
        blockedAt = now
    }

    private fun starved(now: Long, share: Double): Boolean {
        if (now - blockedAt > RATE_SPAN_MS / 2 || now - lastChange < RATE_SPAN_MS) return false
        return acks.size < fps * share * RATE_SPAN_MS / 1000.0
    }

    /** Records the size of a frame encoded at the current rung. */
    fun sent(bytes: Int) {
        size[level] = if (size[level] == 0.0) bytes.toDouble() else size[level] + (bytes - size[level]) / 4
    }

    /** Expected frame size at [l]: measured, or scaled by area and quality from the rung in use. */
    fun estimate(l: Int): Double {
        if (size[l] > 0) return size[l]
        val cur = size[level]
        if (cur == 0.0) return 0.0
        val a = LADDER[l]
        val b = LADDER[level]
        val e = a.edge.toDouble() / b.edge
        return cur * e * e * (0.4 + a.quality / 100.0) / (0.4 + b.quality / 100.0)
    }

    private fun deliveryRate(): Double {
        if (acks.size < 4) return 0.0
        val span = (acks.last()[0] - acks.first()[0]) / 1000.0
        if (span < 0.5) return 0.0
        return acks.sumOf { it[1] } / span
    }

    /** Lowers quality to the rung whose frames fit the delivery rate (at least one), or the rate at the bottom. */
    private fun stepDown(): Boolean {
        val rate = deliveryRate()
        if (level < LADDER.lastIndex) {
            var next = level + 1
            if (rate > 0) {
                val budget = rate * 0.7 / fps
                while (next < LADDER.lastIndex && estimate(next) > budget) next++
            }
            level = next
            return true
        }
        if (fps <= MIN_FPS) return false
        var f = fps * 0.75
        val est = estimate(level)
        if (rate > 0 && est > 0) f = min(f, rate * 0.7 / est)
        fps = max(MIN_FPS, f)
        return true
    }

    /** One ack round trip of a frame of [bytes]. Returns whether level or rate changed. */
    fun ack(rttMs: Double, bytes: Long, now: Long): Boolean {
        if (rttMs < 0) return false
        srttMs = if (samples == 0) rttMs else srttMs + (rttMs - srttMs) / 8
        samples++
        acks.addLast(longArrayOf(now, bytes))
        while (acks.isNotEmpty() && now - acks.first()[0] > RATE_SPAN_MS) acks.removeFirst()
        if (minRttMs == 0.0 || rttMs <= minRttMs || now - minRttAt > MIN_RTT_WINDOW_MS) {
            minRttMs = rttMs
            minRttAt = now
        }
        return adapt(now)
    }

    // Slow on purpose: one frame that waited for a busy CPU must not halve the rate.
    private fun ewma(cur: Double, sample: Double) = if (cur == 0.0) sample else cur + (sample - cur) / 8

    /**
     * How long one frame took to grab and to encode. Encoding too slowly lowers size and quality; a
     * grab slower than the interval (not cheaper for a smaller frame) caps the frame rate.
     */
    fun produced(captureMs: Double, encodeMs: Double, now: Long): Boolean {
        this.captureMs = ewma(this.captureMs, captureMs)
        this.encodeMs = ewma(this.encodeMs, encodeMs)
        if (this.captureMs > intervalMs() * 0.85 && fps > MIN_FPS && now - lastChange >= 300) {
            fps = max(MIN_FPS, min(fps, 900.0 / this.captureMs))
            lastChange = now
            return true
        }
        return adapt(now)
    }

    private fun adapt(now: Long): Boolean {
        val since = now - lastChange
        val q = queueDelayMs()
        val high = max(QUEUE_HIGH_MS, minRttMs / 2)
        val congested = q > high || srttMs > MAX_RTT_MS || starved(now, 0.75) || encodeMs > intervalMs() * 0.85
        if (congested && since >= max(min(srttMs, MAX_RTT_MS), 300.0)) {
            if (!stepDown()) return false
            lastChange = now
            return true
        }
        val room = encodeMs < intervalMs() * 0.45 && captureMs < intervalMs() * 0.6
        if (!congested && room && q < max(QUEUE_LOW_MS, minRttMs / 4) && srttMs < MAX_RTT_MS / 2 && !starved(now, 0.9) && since >= PROBE_IDLE_MS) {
            when {
                fps < maxFps -> fps = min(maxFps, fps + 2)
                level > top -> level--
                else -> return false
            }
            lastChange = now
            return true
        }
        return false
    }

    /** Stats for the frame header (fps sent in the last second is counted by the stream). */
    fun stats(sentLastSecond: Int, kbps: Long): Map<String, Any> = mapOf(
        "fps" to sentLastSecond, "targetFps" to Math.round(fps * 10) / 10.0, "quality" to current().quality,
        "maxEdge" to current().edge, "rttMs" to srttMs.toLong(), "captureMs" to max(captureMs, encodeMs).toLong(), "kbps" to kbps,
    )
}
