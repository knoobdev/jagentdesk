package dev.jagentdesk.deviceagent

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.view.Surface
import dev.jagentdesk.deviceagent.core.video.EncodedChunk
import dev.jagentdesk.deviceagent.core.video.VideoEncoderSession
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/**
 * H.264 for the live view (ADR-0076) with the platform's MediaCodec: a Surface-input encoder that
 * the MediaProjection VirtualDisplay draws into ([Projection.attachEncoder]), so frames never go
 * through app memory. Low-latency settings: no B-frames, baseline (or main) profile, CBR when the
 * codec has it, realtime priority, `latency 1` on Android 11+, a repeated frame after 1 s of a
 * still screen so the viewer keeps refining and sees the stream alive.
 */
object MediaCodecVideo {
    private const val MIME = MediaFormat.MIMETYPE_VIDEO_AVC

    internal class Candidate(val info: MediaCodecInfo, val hardware: Boolean, val caps: MediaCodecInfo.CodecCapabilities)

    private val candidates: List<Candidate> by lazy {
        val list = try {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.toList()
        } catch (e: Exception) {
            emptyList()
        }
        list.filter { it.isEncoder && it.supportedTypes.any { t -> t.equals(MIME, ignoreCase = true) } }
            .mapNotNull { info ->
                val caps = try {
                    info.getCapabilitiesForType(MIME)
                } catch (e: Exception) {
                    return@mapNotNull null
                }
                if (MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface !in caps.colorFormats) return@mapNotNull null
                Candidate(info, isHardware(info), caps)
            }
            .sortedByDescending { it.hardware }
    }

    private fun isHardware(info: MediaCodecInfo): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return info.isHardwareAccelerated
        val n = info.name.lowercase()
        return !(n.startsWith("omx.google.") || n.startsWith("c2.android.") || n.contains(".sw."))
    }

    private fun profiles(caps: MediaCodecInfo.CodecCapabilities): List<String> = caps.profileLevels.mapNotNull {
        when (it.profile) {
            MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline -> "baseline"
            MediaCodecInfo.CodecProfileLevel.AVCProfileConstrainedBaseline -> "constrained_baseline"
            MediaCodecInfo.CodecProfileLevel.AVCProfileMain -> "main"
            MediaCodecInfo.CodecProfileLevel.AVCProfileHigh -> "high"
            else -> null
        }
    }.distinct()

    /** features.videoEncoders, best first (hardware first). */
    fun probe(): List<JsonObject> = candidates.map { c ->
        val v = c.caps.videoCapabilities
        jsonOf(
            "codec" to "h264", "api" to "mediacodec", "hardware" to c.hardware, "profiles" to profiles(c.caps),
            "maxWidth" to v.supportedWidths.upper, "maxHeight" to v.supportedHeights.upper,
            "maxFps" to v.supportedFrameRates.upper.coerceAtMost(240),
        )
    }

    /** The largest even size ≤ [maxEdge] on the long side, same aspect as the screen, that the codec takes. */
    private fun fit(v: MediaCodecInfo.VideoCapabilities, srcW: Int, srcH: Int, maxEdge: Int): Pair<Int, Int>? {
        var edge = minOf(maxEdge, maxOf(srcW, srcH))
        while (edge >= 160) {
            val scale = edge.toDouble() / maxOf(srcW, srcH)
            val align = maxOf(v.widthAlignment, v.heightAlignment, 2)
            val w = (Math.round(srcW * scale).toInt() / align) * align
            val h = (Math.round(srcH * scale).toInt() / align) * align
            if (w > 0 && h > 0 && v.isSizeSupported(w, h)) return w to h
            edge = edge * 7 / 8
        }
        return null
    }

    /**
     * Opens the best encoder that accepts the size; the caller attaches [Session.surface] to the
     * projection. Throws when none works.
     */
    fun open(srcW: Int, srcH: Int, maxEdge: Int, fps: Double, kbps: Int, onClose: (Session) -> Unit): Session {
        var last: Exception? = null
        for (c in candidates) {
            val size = fit(c.caps.videoCapabilities, srcW, srcH, maxEdge) ?: continue
            try {
                return Session(c, size.first, size.second, srcW, srcH, fps, kbps, onClose)
            } catch (e: Exception) {
                last = e
            }
        }
        throw last ?: IllegalStateException("no H.264 encoder takes ${srcW}x$srcH")
    }

    class Session internal constructor(
        candidate: Candidate,
        override val width: Int,
        override val height: Int,
        override val sourceWidth: Int,
        override val sourceHeight: Int,
        fps: Double,
        kbps: Int,
        private val onClose: (Session) -> Unit,
    ) : VideoEncoderSession {
        override val api = "mediacodec"
        override val hardware = candidate.hardware
        private val codec: MediaCodec = MediaCodec.createByCodecName(candidate.info.name)
        val surface: Surface
        private val lock = Any()
        private val info = MediaCodec.BufferInfo()

        @Volatile
        private var closed = false
        private var suspended = false
        private var lastKeyRequest = 0L

        init {
            val caps = candidate.caps
            fun format(lowLatencyKeys: Boolean) = MediaFormat.createVideoFormat(MIME, width, height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, kbps * 1000)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps.toInt().coerceAtLeast(1))
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 4)
                val enc = caps.encoderCapabilities
                setInteger(
                    MediaFormat.KEY_BITRATE_MODE,
                    if (enc.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)) MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
                    else MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR,
                )
                val profs = caps.profileLevels.map { it.profile }
                when {
                    MediaCodecInfo.CodecProfileLevel.AVCProfileConstrainedBaseline in profs ->
                        setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileConstrainedBaseline)
                    MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline in profs ->
                        setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline)
                    MediaCodecInfo.CodecProfileLevel.AVCProfileMain in profs ->
                        setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileMain)
                }
                // A still screen produces no new Surface frames; repeat the last one after 1 s.
                setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 1_000_000L)
                if (!lowLatencyKeys) return@apply
                setInteger(MediaFormat.KEY_PRIORITY, 0) // realtime
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
                    setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, fps.toFloat())
                    setInteger(MediaFormat.KEY_PREPEND_HEADER_TO_SYNC_FRAMES, 1)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setInteger(MediaFormat.KEY_LATENCY, 1)
            }
            try {
                try {
                    codec.configure(format(lowLatencyKeys = true), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                } catch (e: Exception) {
                    // Some vendor encoders refuse the optional low-latency keys; they are hints.
                    codec.reset()
                    codec.configure(format(lowLatencyKeys = false), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                }
                surface = codec.createInputSurface()
                codec.start()
            } catch (e: Exception) {
                codec.release()
                throw e
            }
        }

        override suspend fun next(): EncodedChunk = withContext(Dispatchers.IO) {
            while (true) {
                coroutineContext.ensureActive()
                synchronized(lock) {
                    if (closed) throw IllegalStateException("encoder closed")
                    when (val idx = codec.dequeueOutputBuffer(info, 50_000)) {
                        MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            // Some codecs report SPS/PPS only here (csd-0 / csd-1), not as a buffer.
                            val f = codec.outputFormat
                            val sps = f.getByteBuffer("csd-0")
                            val pps = f.getByteBuffer("csd-1")
                            if (sps != null && pps != null) {
                                // csd buffers of video/avc are Annex-B (start codes included).
                                val a = ByteArray(sps.remaining()).also { sps.get(it) }
                                val b = ByteArray(pps.remaining()).also { pps.get(it) }
                                return@withContext EncodedChunk(a + b, 0, keyframe = false, config = true)
                            }
                        }
                        else -> if (idx >= 0) {
                            val buf = codec.getOutputBuffer(idx)
                            val data = if (buf != null && info.size > 0) {
                                buf.position(info.offset)
                                buf.limit(info.offset + info.size)
                                ByteArray(info.size).also { buf.get(it) }
                            } else {
                                null
                            }
                            val flags = info.flags
                            val pts = info.presentationTimeUs
                            codec.releaseOutputBuffer(idx, false)
                            if (flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) throw IllegalStateException("encoder ended")
                            if (data != null) {
                                return@withContext EncodedChunk(
                                    data, pts,
                                    keyframe = flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0,
                                    config = flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0,
                                )
                            }
                        }
                    }
                }
            }
            @Suppress("UNREACHABLE_CODE")
            throw IllegalStateException()
        }

        private fun params(b: Bundle) {
            synchronized(lock) {
                if (closed) return
                try {
                    codec.setParameters(b)
                } catch (_: IllegalStateException) {
                }
            }
        }

        override fun setBitrate(kbps: Int) = params(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, kbps * 1000) })

        override fun requestKeyframe() {
            val now = System.currentTimeMillis()
            // Requests within one frame interval are one request.
            if (now - lastKeyRequest < 30) return
            lastKeyRequest = now
            params(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) })
        }

        override fun setSuspended(suspended: Boolean) {
            if (this.suspended == suspended) return
            this.suspended = suspended
            // Frames drawn while suspended are dropped before encoding, so no reference breaks.
            params(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_SUSPEND, if (suspended) 1 else 0) })
        }

        override fun close() {
            synchronized(lock) {
                if (closed) return
                closed = true
            }
            onClose(this)
            try {
                codec.stop()
            } catch (_: Exception) {
            }
            codec.release()
            surface.release()
        }
    }
}
