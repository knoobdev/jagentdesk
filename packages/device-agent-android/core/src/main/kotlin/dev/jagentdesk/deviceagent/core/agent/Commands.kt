// Executes session commands on this device (port of the Go agent's internal/agent/local.go).
// Wire coordinates are device screen pixels; the backend never scales input.
package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.video.Feedback
import dev.jagentdesk.deviceagent.core.video.VideoEncoderSession
import dev.jagentdesk.deviceagent.core.video.VideoPacketizer
import dev.jagentdesk.deviceagent.core.video.VideoRate
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.bool
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.num
import dev.jagentdesk.deviceagent.core.wire.obj
import dev.jagentdesk.deviceagent.core.wire.response
import dev.jagentdesk.deviceagent.core.wire.str
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.coroutineContext

class Commands(
    val backend: DeviceBackend,
    val files: FileManager?,
    val shells: ShellManager?,
    private val scope: CoroutineScope,
) {
    private class Live(val sessionId: String, val job: Job, val rate: LiveRate) {
        val sendLock = Mutex()

        /** Sent and not yet acked: seq → (sent at ms, bytes). Guarded by itself. */
        val flights = LinkedHashMap<Long, LongArray>()

        /** Wakes the loop when an ack frees the window. */
        val acks = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)

        @Volatile
        var acked = -1L
    }

    private val live = ConcurrentHashMap<String, Live>()

    /** An H.264 stream (ADR-0076): the encoder pushes access units; none is ever dropped here. */
    private class Video(val sessionId: String, val job: Job, val rate: VideoRate, val enc: VideoEncoderSession) {
        val sendLock = Mutex()
        val flights = LinkedHashMap<Long, LongArray>() // guarded by itself
        val acks = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)

        @Volatile
        var acked = -1L
    }

    private val videos = ConcurrentHashMap<String, Video>()

    /** Set by [Agent]: the owner's "Share clipboard with the host". */
    @Volatile
    var clipboardAllowed: () -> Boolean = { false }

    private val clipboardWatches = ConcurrentHashMap<String, AutoCloseable>()

    /** The last text the host put on the clipboard; its change notification is not echoed back. */
    @Volatile
    private var lastSetClipboard: String? = null

    /** device.hello `features` (ADR-0076); null when this device has none. */
    fun features(): JsonObject? {
        val encoders = backend.videoEncoders()
        val clip = backend.clipboardText()
        if (encoders.isEmpty() && !clip) return null
        return JsonObject(
            jsonOf("videoEncoders" to encoders.takeIf { it.isNotEmpty() }, "clipboardText" to clip.takeIf { it })
                .filterValues { it !is kotlinx.serialization.json.JsonNull },
        )
    }

    /** Capabilities advertised in device.hello. */
    fun capabilities(): List<String> {
        val caps = backend.capabilities().toMutableList()
        if (shells != null && "shell" !in caps) caps.add("shell")
        if (files != null && "files" !in caps) caps.add("files")
        return caps
    }

    private fun bad(message: String): Nothing = wireError(ErrorCode.BAD_REQUEST, message)

    /** Returns a JSON result, [AlreadyAnswered], or null (empty result). */
    suspend fun handle(type: String, msg: JsonObject, sink: Sink, sessionJob: Job, sessionId: String): Any? {
        val requestId = msg.str("requestId") ?: ""
        when (type) {
            "device.screenshot.request" -> {
                val maxEdge = (msg.long("maxEdge") ?: Wire.SCREENSHOT_MAX_EDGE.toLong()).toInt().coerceIn(64, Wire.SCREENSHOT_MAX_EDGE)
                val quality = (msg.long("quality") ?: 70).toInt().coerceIn(10, 95)
                val region = msg.obj("region")?.let {
                    Rect(it.num("x")?.toInt() ?: 0, it.num("y")?.toInt() ?: 0, it.num("width")?.toInt() ?: 0, it.num("height")?.toInt() ?: 0)
                }
                val shot = backend.screenshot(maxEdge, region, quality)
                coroutineContext.ensureActive()
                val header = jsonOf(
                    "type" to "device.screenshot.response",
                    "payload" to jsonOf(
                        "requestId" to requestId, "error" to null, "mime" to "image/jpeg", "width" to shot.width, "height" to shot.height,
                        "sourceWidth" to shot.sourceWidth, "sourceHeight" to shot.sourceHeight, "sourceX" to shot.sourceX, "sourceY" to shot.sourceY,
                    ),
                )
                sink.sendBinary(header, shot.jpeg)
                return AlreadyAnswered
            }
            "device.input.request" -> {
                val action = msg.obj("action") ?: bad("action is required")
                validateAction(action)
                backend.input(action)
                return null
            }
            "device.ui_tree.request" -> {
                val maxNodes = (msg.long("maxNodes") ?: 1500).toInt().coerceIn(1, 5000)
                val (nodes, truncated) = backend.uiTree(msg.str("filter")?.takeIf { it.isNotEmpty() }, maxNodes)
                return jsonOf("nodes" to nodes, "truncated" to truncated, "screen" to backend.screen()?.toJson())
            }
            "device.wait_for.request" -> {
                val text = msg.str("text")?.takeIf { it.isNotEmpty() } ?: bad("text is required")
                val timeoutMs = (msg.long("timeoutMs") ?: 10_000).coerceIn(0, 120_000)
                val deadline = System.currentTimeMillis() + timeoutMs
                while (true) {
                    val (nodes, _) = backend.uiTree(text, 500)
                    val hit = nodes.firstOrNull { n -> listOf("text", "label", "value").any { k -> n.str(k)?.contains(text, ignoreCase = true) == true } }
                    if (hit != null) return jsonOf("found" to true, "node" to hit)
                    if (System.currentTimeMillis() >= deadline) return jsonOf("found" to false)
                    delay(400)
                }
            }
            "device.open.request" -> {
                val app = msg.str("app")?.takeIf { it.isNotBlank() }
                val url = msg.str("url")?.takeIf { it.isNotBlank() }
                if (app == null && url == null) bad("app or url is required")
                backend.open(app, url)
                return null
            }
            "device.button.request" -> {
                backend.button(msg.str("button") ?: bad("button is required"))
                return null
            }
            "device.live.start.request" -> {
                val streamId = msg.str("streamId") ?: bad("streamId is required")
                val codec = msg.str("codec")
                val clipboard = msg.bool("clipboard") == true
                if (codec == "h264") {
                    val vfps = (msg.num("maxFps") ?: Wire.VIDEO_TARGET_FPS).coerceIn(1.0, Wire.VIDEO_MAX_FPS)
                    val edge = (msg.long("videoMaxEdge") ?: Wire.VIDEO_DEFAULT_MAX_EDGE.toLong()).toInt().coerceIn(64, Wire.VIDEO_MAX_EDGE)
                    val minK = (msg.long("minKbps") ?: 0).toInt().coerceIn(0, Wire.VIDEO_KBPS_LIMIT)
                    val maxK = (msg.long("maxKbps") ?: 0).toInt().coerceIn(0, Wire.VIDEO_KBPS_LIMIT)
                    val started = startVideo(sessionJob, sessionId, streamId, vfps, edge, minK, maxK, msg, sink)
                    if (started != null) {
                        if (clipboard) watchClipboard(streamId, started.second, sink)
                        return started.first
                    }
                }
                val fps = (msg.num("maxFps") ?: Wire.LIVE_MAX_FPS).coerceIn(0.1, Wire.LIVE_MAX_FPS)
                val maxEdge = (msg.long("maxEdge") ?: 1280).toInt().coerceIn(64, Wire.SCREENSHOT_MAX_EDGE)
                val quality = (msg.long("quality") ?: 60).toInt().coerceIn(10, 95)
                val job = startLive(sessionJob, sessionId, streamId, fps, maxEdge, quality, sink)
                if (clipboard) watchClipboard(streamId, job, sink)
                // Only a daemon that asked for a codec gets one back (older daemons expect {}).
                return if (codec != null) jsonOf("codec" to "jpeg") else null
            }
            "device.clipboard.set.request" -> {
                val text = msg.str("text") ?: wireError(ErrorCode.NOT_SUPPORTED, "only text goes to this device's clipboard")
                if (text.length > Wire.CLIPBOARD_MAX_TEXT) bad("clipboard text is too long")
                lastSetClipboard = text
                backend.writeClipboard(text)
                return null
            }
            "device.clipboard.get.request" -> {
                val text = backend.readClipboard()
                return if (text == null) jsonOf() else jsonOf("text" to text.take(Wire.CLIPBOARD_MAX_TEXT))
            }
            "device.live.stop.request" -> {
                stopLive(msg.str("streamId") ?: "")
                return null
            }
        }
        if (type.startsWith("device.shell.")) return handleShell(type, msg, sink, requestId)
        if (type.startsWith("device.file.")) return handleFile(type, msg, sink, sessionJob, requestId)
        wireError(ErrorCode.NOT_SUPPORTED, "$type is not supported")
    }

    private fun validateAction(a: JsonObject) {
        fun point(o: JsonObject?, what: String) {
            if (o?.num("x") == null || o.num("y") == null) bad("$what needs x and y")
        }
        when (a.str("kind")) {
            "click", "move", "scroll", "tap", "long_press", "button_down", "button_up" -> point(a, a.str("kind")!!)
            "drag", "swipe" -> {
                point(a.obj("from"), "from")
                point(a.obj("to"), "to")
            }
            "type" -> if (a.str("text") == null) bad("type needs text")
            "key" -> if ((a["keys"] as? kotlinx.serialization.json.JsonArray).isNullOrEmpty()) bad("key needs keys")
            else -> bad("unknown input kind \"${a.str("kind")}\"")
        }
    }

    // ── live view ─────────────────────────────────────────────────────────

    /**
     * Live view (ADR-0074 §2): aims at the requested rate (15 on the device page, 20 at most) and
     * adapts to the acks: quality and size go down first, the frame rate after that. A new frame
     * is captured only when the window has room and the previous one left; an unchanged screen is
     * sent once every 2 s.
     */
    private fun startLive(sessionJob: Job, sessionId: String, streamId: String, fps: Double, maxEdge: Int, quality: Int, sink: Sink): Job {
        live.remove(streamId)?.job?.cancel()
        videos.remove(streamId)?.job?.cancel()
        val job = Job(sessionJob)
        val l = Live(sessionId, job, LiveRate(fps, maxEdge, quality, System.currentTimeMillis()))
        live[streamId] = l
        scope.launch(job) {
            try {
                backend.liveStarted(streamId)
                var lastSum: ByteArray? = null
                var lastSent = 0L
                var seq = 0L
                var next = System.currentTimeMillis()
                val recent = ArrayDeque<LongArray>() // (sent at, bytes) of the last second
                while (true) {
                    val (window, inFlight) = synchronized(l.flights) {
                        val now = System.currentTimeMillis()
                        l.flights.entries.removeIf { now - it.value[0] > 5_000 } // a lost ack must not stall
                        l.rate.window() to l.flights.size
                    }
                    if (inFlight >= window) {
                        synchronized(l.flights) { l.rate.blocked(System.currentTimeMillis()) }
                        kotlinx.coroutines.withTimeoutOrNull(1_000) { l.acks.receive() }
                        continue
                    }
                    val wait = next - System.currentTimeMillis()
                    if (wait > 0) delay(wait)
                    val (level, interval) = synchronized(l.flights) { l.rate.current() to l.rate.intervalMs() }
                    next = System.currentTimeMillis() + interval.toLong()
                    val started = System.currentTimeMillis()
                    val shot = try {
                        backend.liveFrame(streamId, level.edge, level.quality)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        continue
                    }
                    val capturedAt = System.currentTimeMillis()
                    // The backend grabs and encodes in one call; both scale with the frame size.
                    synchronized(l.flights) { l.rate.produced(0.0, (capturedAt - started).toDouble(), capturedAt) }
                    val sum = MessageDigest.getInstance("SHA-256").digest(shot.jpeg)
                    if (lastSum != null && sum.contentEquals(lastSum) && capturedAt - lastSent < LiveRate.KEYFRAME_EVERY_MS) continue
                    while (recent.isNotEmpty() && capturedAt - recent.first()[0] > 1_000) recent.removeFirst()
                    val stats = synchronized(l.flights) { l.rate.stats(recent.size, recent.sumOf { it[1] } * 8 / 1000) }
                    val header = jsonOf(
                        "type" to "device.live.frame", "streamId" to streamId, "seq" to seq, "mime" to "image/jpeg",
                        "width" to shot.width, "height" to shot.height, "sourceWidth" to shot.sourceWidth, "sourceHeight" to shot.sourceHeight,
                        "sourceX" to shot.sourceX, "sourceY" to shot.sourceY, "capturedAtMs" to capturedAt, "stats" to stats,
                    )
                    l.sendLock.withLock {
                        coroutineContext.ensureActive()
                        sink.sendLiveFrame(header, shot.jpeg)
                    }
                    val sentAt = System.currentTimeMillis()
                    synchronized(l.flights) {
                        l.rate.sent(shot.jpeg.size)
                        if (seq > l.acked) l.flights[seq] = longArrayOf(sentAt, shot.jpeg.size.toLong())
                    }
                    recent.addLast(longArrayOf(sentAt, shot.jpeg.size.toLong()))
                    lastSum = sum
                    lastSent = capturedAt
                    seq++
                }
            } finally {
                live.remove(streamId, l)
                backend.liveStopped(streamId)
            }
        }
        return job
    }

    // ── H.264 video (ADR-0076) ─────────────────────────────────────────────

    /**
     * Opens the backend's encoder and runs the stream; null when this device cannot encode (the
     * caller streams JPEG and answers codec "jpeg"). The response does not carry the codec string:
     * the first keyframe's header does.
     */
    private suspend fun startVideo(
        sessionJob: Job, sessionId: String, streamId: String, fps: Double, maxEdge: Int, minKbps: Int, maxKbps: Int,
        msg: JsonObject, sink: Sink,
    ): Pair<JsonObject, Job>? {
        if (backend.videoEncoders().isEmpty()) return null
        live.remove(streamId)?.job?.cancel()
        videos.remove(streamId)?.job?.cancel()
        val rate = VideoRate(minKbps, maxKbps, fps, System.currentTimeMillis())
        val enc = try {
            backend.openVideo(streamId, maxEdge, rate.maxFps, rate.kbps.toInt())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        } ?: return null
        val job = Job(sessionJob)
        val v = Video(sessionId, job, rate, enc)
        videos[streamId] = v
        scope.launch(job) {
            var failed = false
            try {
                backend.liveStarted(streamId)
                runVideo(streamId, v, sink)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The encoder died (codec reclaimed, surface lost): keep the person watching in JPEG.
                failed = true
            } finally {
                videos.remove(streamId, v)
                try {
                    enc.close()
                } catch (_: Exception) {
                }
                if (!failed) backend.liveStopped(streamId)
            }
            if (failed && job.isActive) {
                val fallback = startLive(
                    sessionJob, sessionId, streamId, Wire.LIVE_MAX_FPS,
                    (msg.long("maxEdge") ?: 1280).toInt().coerceIn(64, Wire.SCREENSHOT_MAX_EDGE),
                    (msg.long("quality") ?: 60).toInt().coerceIn(10, 95), sink,
                )
                if (msg.bool("clipboard") == true) watchClipboard(streamId, fallback, sink)
                job.cancel() // the JPEG stream owns the viewer now; this job ends with this coroutine
            }
        }
        return jsonOf("codec" to "h264", "encoder" to enc.api, "hardware" to enc.hardware, "width" to enc.width, "height" to enc.height) to job
    }

    private suspend fun runVideo(streamId: String, v: Video, sink: Sink) {
        val enc = v.enc
        val pack = VideoPacketizer({ enc.requestKeyframe() })
        var appliedKbps = v.rate.kbps.toInt()
        val recent = ArrayDeque<LongArray>() // (sent at, bytes) of the last second
        var latency = 0.0
        while (true) {
            val chunk = enc.next()
            val now = System.currentTimeMillis()
            pack.tick(now)
            val pkt = pack.accept(chunk, now) ?: continue
            // MediaCodec timestamps Surface frames on the monotonic clock: how old the frame is.
            val ageMs = (System.nanoTime() / 1000 - chunk.ptsUs) / 1000
            val capturedAt = if (ageMs in 0..5_000) now - ageMs else now
            latency = if (latency == 0.0) (now - capturedAt).toDouble() else latency + ((now - capturedAt) - latency) / 8
            // The packet exists: it waits for room instead of being dropped, and the encoder
            // stops taking frames meanwhile (a dropped P-frame would break every frame after it).
            while (true) {
                val (window, inFlight) = synchronized(v.flights) {
                    val t = System.currentTimeMillis()
                    v.flights.entries.removeIf { t - it.value[0] > 5_000 } // a lost ack must not stall
                    v.rate.window() to v.flights.size
                }
                if (inFlight < window) break
                synchronized(v.flights) { v.rate.blocked(System.currentTimeMillis()) }
                enc.setSuspended(true)
                withTimeoutOrNull(1_000) { v.acks.receive() }
            }
            enc.setSuspended(false)
            while (recent.isNotEmpty() && now - recent.first()[0] > 1_000) recent.removeFirst()
            val stats = synchronized(v.flights) { v.rate.stats(recent.size, recent.sumOf { it[1] } * 8 / 1000, enc.api, enc.hardware) }
                .let { JsonObject(it + ("encodeMs" to kotlinx.serialization.json.JsonPrimitive(Math.round(latency)))) }
            val header = JsonObject(
                jsonOf(
                    "type" to "device.live.video", "streamId" to streamId, "seq" to pkt.seq, "codec" to "h264", "keyframe" to pkt.keyframe,
                    "tsUs" to pkt.tsUs, "width" to enc.width, "height" to enc.height, "sourceWidth" to enc.sourceWidth,
                    "sourceHeight" to enc.sourceHeight, "sourceX" to 0, "sourceY" to 0, "codecString" to pkt.codecString,
                    "avcC" to pkt.avcC, "capturedAtMs" to capturedAt, "stats" to stats,
                ).filterValues { it !is kotlinx.serialization.json.JsonNull },
            )
            v.sendLock.withLock {
                coroutineContext.ensureActive()
                sink.sendLiveFrame(header, pkt.data)
            }
            val sentAt = System.currentTimeMillis()
            synchronized(v.flights) {
                if (pkt.seq > v.acked) v.flights[pkt.seq] = longArrayOf(sentAt, pkt.data.size.toLong())
                if (pkt.keyframe) v.rate.keyframeSent(pkt.data.size.toLong(), sentAt)
            }
            recent.addLast(longArrayOf(sentAt, pkt.data.size.toLong()))
            val (kbps, fps) = synchronized(v.flights) { v.rate.kbps.toInt() to v.rate.fps }
            if (kbps != appliedKbps) {
                enc.setBitrate(kbps)
                appliedKbps = kbps
            }
            // MediaCodec's frame rate is fixed when it starts; a lower target is paced by pausing
            // the input between frames.
            if (fps < v.rate.maxFps * 0.95) {
                val wait = (1000.0 / fps).toLong() - (System.currentTimeMillis() - now)
                if (wait > 5) {
                    enc.setSuspended(true)
                    delay(wait)
                    enc.setSuspended(false)
                }
            }
        }
    }

    /** device.live.keyframe. */
    fun liveKeyframe(streamId: String) {
        videos[streamId]?.enc?.requestKeyframe()
    }

    /** device.live.feedback. */
    fun liveFeedback(streamId: String, msg: JsonObject) {
        val v = videos[streamId] ?: return
        synchronized(v.flights) { v.rate.feedback(Feedback.fromJson(msg), System.currentTimeMillis()) }
    }

    // ── clipboard (ADR-0076 §2) ───────────────────────────────────────────

    private fun watchClipboard(streamId: String, job: Job, sink: Sink) {
        if (!clipboardAllowed() || !backend.clipboardText()) return
        clipboardWatches.remove(streamId)?.close()
        val w = backend.watchClipboard { text ->
            if (!clipboardAllowed() || text.isEmpty()) return@watchClipboard
            if (text == lastSetClipboard) {
                lastSetClipboard = null
                return@watchClipboard
            }
            scope.launch(job) {
                try {
                    sink.sendJson(jsonOf("type" to "device.clipboard.changed", "streamId" to streamId, "text" to text.take(Wire.CLIPBOARD_MAX_TEXT)))
                } catch (_: Exception) {
                }
            }
        } ?: return
        clipboardWatches[streamId] = w
        job.invokeOnCompletion {
            if (clipboardWatches.remove(streamId, w)) w.close()
        }
    }

    /** The owner turned clipboard sharing off. */
    fun stopClipboardWatches() {
        for (id in clipboardWatches.keys.toList()) clipboardWatches.remove(id)?.close()
    }

    fun liveAck(streamId: String, seq: Long) {
        videos[streamId]?.let { v ->
            val now = System.currentTimeMillis()
            synchronized(v.flights) {
                if (seq > v.acked) v.acked = seq
                v.flights[seq]?.let { v.rate.ack((now - it[0]).toDouble(), it[1], now) }
                v.flights.keys.removeIf { it <= seq }
            }
            v.acks.trySend(Unit)
            return
        }
        val l = live[streamId] ?: return
        val now = System.currentTimeMillis()
        synchronized(l.flights) {
            if (seq > l.acked) l.acked = seq
            l.flights[seq]?.let { l.rate.ack((now - it[0]).toDouble(), it[1], now) }
            l.flights.keys.removeIf { it <= seq }
        }
        l.acks.trySend(Unit)
    }

    private fun stopLive(streamId: String) {
        live.remove(streamId)?.job?.cancel()
        videos.remove(streamId)?.job?.cancel()
    }

    fun stopLiveForSession(sessionId: String) {
        for ((id, l) in live) if (l.sessionId == sessionId) stopLive(id)
        for ((id, v) in videos) if (v.sessionId == sessionId) stopLive(id)
    }

    fun stopAllLive() {
        for (id in live.keys.toList() + videos.keys.toList()) stopLive(id)
    }

    fun liveCount(): Int = live.size + videos.size

    // ── shell / files ─────────────────────────────────────────────────────

    private suspend fun handleShell(type: String, msg: JsonObject, sink: Sink, requestId: String): Any? {
        val sh = shells ?: wireError(ErrorCode.NOT_SUPPORTED, "shell is not available")
        val shellId = msg.str("shellId")
        when (type) {
            "device.shell.start.request" -> {
                val id = shellId ?: bad("shellId is required")
                val command = msg.str("command") ?: bad("command is required")
                val cwd = msg.str("cwd") ?: files?.roots()?.firstOrNull()?.path
                val env = msg.obj("env")?.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }?.toMap()
                return jsonOf("pid" to sh.start(id, command, cwd, env))
            }
            "device.shell.input.request" -> sh.input(shellId ?: bad("shellId is required"), msg.str("data") ?: "")
            "device.shell.resize.request" -> sh.resize(shellId ?: bad("shellId is required"))
            "device.shell.kill.request" -> sh.kill(shellId ?: bad("shellId is required"), msg.str("signal") ?: "SIGTERM")
            "device.shell.list.request" -> return jsonOf("shells" to sh.list())
            "device.shell.read.request" -> {
                val limit = (msg.long("limit") ?: Wire.FILE_CHUNK_BYTES.toLong()).toInt().coerceIn(1, Wire.FILE_CHUNK_BYTES)
                val r = sh.read(shellId ?: bad("shellId is required"), msg.long("offset") ?: 0, limit)
                val header = jsonOf(
                    "type" to "device.shell.read.response",
                    "payload" to jsonOf(
                        "requestId" to requestId, "error" to null, "shellId" to shellId, "offset" to r.offset, "totalBytes" to r.totalBytes,
                        "firstRetainedOffset" to r.firstRetained, "running" to r.running, "exitCode" to r.exitCode,
                    ),
                )
                sink.sendBinary(header, r.data)
                return AlreadyAnswered
            }
            else -> wireError(ErrorCode.NOT_SUPPORTED, "$type is not supported")
        }
        return null
    }

    private suspend fun handleFile(type: String, msg: JsonObject, sink: Sink, sessionJob: Job, requestId: String): Any? {
        val fm = files ?: wireError(ErrorCode.NOT_SUPPORTED, "file transfer is not available")
        val path = msg.str("path")
        when (type) {
            "device.file.list.request" -> {
                val (entries, truncated) = fm.list(path ?: bad("path is required"))
                return jsonOf("entries" to entries.map { it.toJson() }, "truncated" to truncated)
            }
            "device.file.stat.request" -> {
                val e = fm.stat(path ?: bad("path is required"))
                return if (e == null) jsonOf("exists" to false) else jsonOf("exists" to true, "entry" to e.toJson())
            }
            "device.file.mkdir.request" -> fm.mkdir(path ?: bad("path is required"))
            "device.file.push.begin.request" -> {
                val off = fm.pushBegin(
                    msg.str("transferId") ?: bad("transferId is required"), path ?: bad("path is required"),
                    msg.long("size") ?: bad("size is required"), msg.str("sha256") ?: bad("sha256 is required"), msg.bool("overwrite") ?: false,
                )
                return jsonOf("offset" to off)
            }
            "device.file.push.commit.request" -> {
                val (n, sum) = fm.pushCommit(msg.str("transferId") ?: bad("transferId is required"))
                return jsonOf("size" to n, "sha256" to sum)
            }
            "device.file.pull.begin.request" -> {
                val transferId = msg.str("transferId") ?: bad("transferId is required")
                val info = fm.pullBegin(path ?: bad("path is required"))
                val offset = (msg.long("offset") ?: 0).coerceIn(0, info.size)
                // The begin response must precede the first chunk.
                sink.sendJson(response(type, requestId, jsonOf("size" to info.size, "sha256" to info.sha256, "mtimeMs" to info.mtimeMs), null))
                fm.startPull(sessionJob, transferId, info, offset, sink)
                return AlreadyAnswered
            }
            "device.file.cancel.request" -> fm.cancel(msg.str("transferId") ?: bad("transferId is required"))
            else -> wireError(ErrorCode.NOT_SUPPORTED, "$type is not supported")
        }
        return null
    }

    /** A daemon → device chunk; acked unless the transfer is unknown. */
    suspend fun handleFileChunk(transferId: String, offset: Long, data: ByteArray, dataOffset: Int, length: Int, sink: Sink) {
        val fm = files ?: return
        val ack = try {
            fm.pushChunk(transferId, offset, data, dataOffset, length)
        } catch (e: WireException) {
            if (e.code == ErrorCode.NOT_FOUND) return
            return
        }
        sink.sendJson(jsonOf("type" to "device.file.push.ack", "transferId" to transferId, "offset" to ack))
    }
}
