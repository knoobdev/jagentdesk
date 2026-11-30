// Turns encoder output into device.live.video packets (port of the Go agent's
// internal/video/packetizer.go, adapted to a push encoder: MediaCodec encodes whatever its input
// Surface receives and hands buffers back, so the stream cannot ask for "one frame now").
package dev.jagentdesk.deviceagent.core.video

/** One output buffer of the encoder: Annex-B bytes, presentation time in µs. */
class EncodedChunk(val data: ByteArray, val ptsUs: Long, val keyframe: Boolean, val config: Boolean)

/**
 * A running H.264 encoder fed by the screen (the Android backend: MediaCodec with an input
 * Surface behind a MediaProjection VirtualDisplay). All methods except [next] may be called from
 * any thread.
 */
interface VideoEncoderSession : AutoCloseable {
    /** Coded size (even). */
    val width: Int
    val height: Int

    /** Device pixels the picture covers. */
    val sourceWidth: Int
    val sourceHeight: Int
    val api: String
    val hardware: Boolean

    /** The next output buffer; suspends until one is ready. Throws when the encoder failed. */
    suspend fun next(): EncodedChunk

    fun setBitrate(kbps: Int)

    /** Ask for an IDR as soon as possible. */
    fun requestKeyframe()

    /** Stop feeding new frames to the encoder (the window is full) or resume. */
    fun setSuspended(suspended: Boolean)
}

/** A device.live.video packet before it gets its header. */
class VideoPacket(
    val seq: Long,
    val keyframe: Boolean,
    val tsUs: Long,
    val data: ByteArray,
    val codecString: String?,
    val avcC: String?,
)

/**
 * Wire rules: SPS+PPS before every IDR (MediaCodec emits them once as codec config), no AUD/SEI,
 * never a P-frame before the first IDR, an IDR at least every [KEYFRAME_INTERVAL_MS] (asked from the
 * encoder; MediaCodec's own KEY_I_FRAME_INTERVAL is only a hint on some devices).
 */
class VideoPacketizer(private val requestKeyframe: () -> Unit, firstSeq: Long = 0) {
    companion object {
        const val KEYFRAME_INTERVAL_MS = 4000L
    }

    private val params = ParamSets()
    private var seq = firstSeq
    private var lastKeyAt = 0L
    private var hadKey = false
    private var startPts = -1L
    var codecString: String? = null
        private set

    /** Asks for an IDR when the last one is [KEYFRAME_INTERVAL_MS] old. Call once per frame interval. */
    fun tick(nowMs: Long) {
        if (hadKey && nowMs - lastKeyAt >= KEYFRAME_INTERVAL_MS) {
            requestKeyframe()
            lastKeyAt = nowMs // ask once per interval, not per tick
        }
    }

    /** null: nothing to send for this chunk (codec config, or a P-frame before the first IDR). */
    fun accept(chunk: EncodedChunk, nowMs: Long): VideoPacket? {
        val au = try {
            params.normalize(chunk.data)
        } catch (e: IllegalStateException) {
            requestKeyframe()
            return null
        } ?: return null
        if (!au.keyframe && !hadKey) {
            requestKeyframe()
            return null
        }
        if (startPts < 0) startPts = chunk.ptsUs
        var codec: String? = null
        var avcc: String? = null
        if (au.keyframe) {
            hadKey = true
            lastKeyAt = nowMs
            val cfg = try {
                Avc.configFor(params.sps!!, params.pps!!)
            } catch (e: IllegalArgumentException) {
                requestKeyframe()
                return null
            }
            codec = cfg.codecString
            avcc = cfg.avcC
            codecString = codec
        }
        return VideoPacket(seq++, au.keyframe, maxOf(0L, chunk.ptsUs - startPts), au.data, codec, avcc)
    }
}
