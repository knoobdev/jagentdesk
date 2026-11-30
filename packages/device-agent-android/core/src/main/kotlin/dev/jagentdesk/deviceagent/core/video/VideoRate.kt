// Bitrate / frame-rate control for the H.264 live view (ADR-0076 §1). Port of the Go agent's
// internal/video/rate.go — keep the two in step. Bitrate goes down first (multiplicatively, to what
// the link delivered), the frame rate only at the bitrate floor or when the CPU or the viewer's
// decoder cannot keep up; a quiet link probes back up, frame rate first. Times are milliseconds.
// Not thread-safe: the stream holds a lock.
package dev.jagentdesk.deviceagent.core.video

import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.num
import kotlinx.serialization.json.JsonObject
import kotlin.math.ceil

/** device.live.feedback, every field optional. */
class Feedback(
    val latencyMs: Double? = null,
    val rttMs: Double? = null,
    val decodeMs: Double? = null,
    val fps: Double? = null,
    val kbps: Double? = null,
    val dropped: Long? = null,
    val queuedBytes: Long? = null,
    val maxKbps: Long? = null,
) {
    companion object {
        fun fromJson(o: JsonObject) = Feedback(
            o.num("latencyMs"), o.num("rttMs"), o.num("decodeMs"), o.num("fps"), o.num("kbps"),
            o.long("dropped"), o.long("queuedBytes"), o.long("maxKbps"),
        )
    }
}

class VideoRate(minKbps: Int, maxKbps: Int, maxFps: Double, now: Long) {
    companion object {
        const val DEFAULT_MIN_KBPS = 500
        const val DEFAULT_MAX_KBPS = 8000
        const val DEFAULT_START_KBPS = 2500
        const val DEFAULT_FPS = 30.0
        const val MAX_FPS = 60.0
        const val MIN_FPS = 5.0

        private const val RATE_SPAN = 2000L
        private const val QUEUE_HIGH = 120.0
        private const val QUEUE_LOW = 40.0
        private const val MAX_RTT = 1000.0
        private const val PROBE_IDLE = 2000L
        private const val MIN_RTT_WINDOW = 10_000L
        private const val VIEWER_QUEUE_HIGH = 256 * 1024L
        private const val MIN_WINDOW = 2
        private const val MAX_WINDOW = 16
    }

    val minKbps: Int = if (minKbps > 0) minKbps else DEFAULT_MIN_KBPS
    val maxKbps: Int = maxOf(if (maxKbps > 0) maxKbps else DEFAULT_MAX_KBPS, this.minKbps)
    val maxFps: Double = minOf(if (maxFps > 0) maxFps else DEFAULT_FPS, MAX_FPS)

    var kbps: Double = DEFAULT_START_KBPS.coerceIn(this.minKbps, this.maxKbps).toDouble()
        internal set
    var fps: Double = this.maxFps
        internal set
    var srtt = 0.0
        private set
    private var minRtt = 0.0
    private var minRttAt = 0L
    private var samples = 0
    private val acks = ArrayDeque<LongArray>() // at, bytes
    private var blockedAt = Long.MIN_VALUE / 2
    internal var lastChange = now
    private var lastDown = Long.MIN_VALUE / 2
    private var viewerCap = 0
    private var trouble = false
    /** A keyframe is still draining through the bottleneck; its queue is not congestion. */
    private var graceUntil = Long.MIN_VALUE / 2
    var captureMs = 0.0
        private set
    var encodeMs = 0.0
        private set

    fun intervalMs(): Double = 1000.0 / fps

    private fun ceiling(): Double {
        var c = maxKbps.toDouble()
        if (viewerCap > 0) c = minOf(c, maxOf(viewerCap, minKbps).toDouble())
        return c
    }

    fun window(): Int {
        if (samples == 0) return MIN_WINDOW + 1
        val n = ceil(minRtt / 1000.0 * fps).toInt() + 1
        return n.coerceIn(MIN_WINDOW, MAX_WINDOW)
    }

    private fun queueDelay(): Double = if (samples == 0) 0.0 else maxOf(srtt - minRtt, 0.0)

    fun blocked(now: Long) {
        blockedAt = now
    }

    fun ack(rttMs: Double, bytes: Long, now: Long): Boolean {
        if (rttMs < 0) return false
        srtt = if (samples == 0) rttMs else srtt + (rttMs - srtt) / 8
        samples++
        acks.addLast(longArrayOf(now, bytes))
        while (acks.isNotEmpty() && now - acks.first()[0] > RATE_SPAN) acks.removeFirst()
        if (minRtt == 0.0 || rttMs <= minRtt || now - minRttAt > MIN_RTT_WINDOW) {
            minRtt = rttMs
            minRttAt = now
        }
        return adapt(now)
    }

    fun feedback(f: Feedback, now: Long): Boolean {
        f.maxKbps?.let {
            viewerCap = it.toInt()
            if (kbps > ceiling()) {
                kbps = ceiling()
                lastChange = now
                return true
            }
        }
        if ((f.dropped ?: 0) > 0 || (f.queuedBytes ?: 0) > VIEWER_QUEUE_HIGH) trouble = true
        val d = f.decodeMs
        if (d != null && d > intervalMs() * 0.9 && fps > MIN_FPS && now - lastChange >= 500) {
            fps = maxOf(MIN_FPS, fps * 0.8)
            lastChange = now
            return true
        }
        return adapt(now)
    }

    fun produced(captureMs: Double, encodeMs: Double, now: Long): Boolean {
        this.captureMs = if (this.captureMs == 0.0) captureMs else this.captureMs + (captureMs - this.captureMs) / 8
        this.encodeMs = if (this.encodeMs == 0.0) encodeMs else this.encodeMs + (encodeMs - this.encodeMs) / 8
        return adapt(now)
    }

    /** Acked kbit/s over the last span; 0 with too few samples. */
    /** Gives a keyframe of [bytes] time to drain before the queue it builds counts as congestion. */
    fun keyframeSent(bytes: Long, now: Long) {
        val rate = maxOf(delivered(), kbps, minKbps.toDouble()) * 1000 / 8
        graceUntil = now + (bytes / rate * 1000).toLong() + minRtt.toLong()
    }

    fun delivered(): Double {
        if (acks.size < 4) return 0.0
        val span = (acks.last()[0] - acks.first()[0]) / 1000.0
        if (span < 0.5) return 0.0
        var total = 0L
        for ((i, a) in acks.withIndex()) if (i > 0) total += a[1]
        return total * 8 / 1000.0 / span
    }

    private fun starved(now: Long): Boolean {
        if (now - blockedAt > RATE_SPAN / 2 || now - lastChange < RATE_SPAN) return false
        val d = delivered()
        return d > 0 && d < kbps * 0.7
    }

    fun adapt(now: Long): Boolean {
        val since = now - lastChange
        val interval = intervalMs()
        val stage = maxOf(captureMs, encodeMs)
        if (stage > interval * 0.9 && fps > MIN_FPS && since >= 500) {
            fps = maxOf(MIN_FPS, minOf(fps * 0.85, 900.0 / stage))
            lastChange = now
            return true
        }
        val grace = now < graceUntil
        val q = if (grace) 0.0 else queueDelay()
        val congested = trouble || q > maxOf(QUEUE_HIGH, minRtt / 2) || (srtt > MAX_RTT && !grace) || starved(now)
        // After a cut the smoothed round trip still shows the draining queue; cutting on it again
        // takes the bitrate far below the link. Viewer drop reports act at once.
        val hold = if (trouble) 250.0 else maxOf(2 * minOf(srtt, MAX_RTT), 1000.0)
        if (congested && now - lastDown >= hold) {
            trouble = false
            lastDown = now
            lastChange = now
            if (kbps > minKbps) {
                // To what the link delivered, a little under it, never below half in one step.
                var next = kbps * 0.85
                val d = delivered()
                if (d > 0) next = minOf(next, maxOf(d * 0.9, kbps * 0.5))
                kbps = maxOf(minKbps.toDouble(), next)
                return true
            }
            if (fps > MIN_FPS) {
                fps = maxOf(MIN_FPS, fps * 0.75)
                return true
            }
            return false
        }
        val cpuRoom = stage < interval * 0.6
        // Ramp every second once the link has been calm for 5 s; right after a cut, wait longer.
        val probe = if (now - lastDown > 5_000) 1_000L else PROBE_IDLE
        if (!congested && q < maxOf(QUEUE_LOW, minRtt / 4) && srtt < MAX_RTT / 2 && since >= probe) {
            when {
                fps < maxFps && cpuRoom -> fps = minOf(maxFps, fps + 5)
                kbps < ceiling() -> kbps = minOf(ceiling(), kbps * 1.15 + 100)
                else -> return false
            }
            lastChange = now
            return true
        }
        return false
    }

    fun stats(sentLastSecond: Int, kbpsLastSecond: Long, encoder: String, hardware: Boolean): JsonObject = jsonOf(
        "fps" to sentLastSecond, "targetFps" to Math.round(fps * 10) / 10.0, "rttMs" to Math.round(srtt), "captureMs" to Math.round(captureMs),
        "kbps" to kbpsLastSecond, "codec" to "h264", "targetKbps" to kbps.toInt(), "encodeMs" to Math.round(encodeMs),
        "encoder" to encoder, "hardware" to hardware,
    )
}
