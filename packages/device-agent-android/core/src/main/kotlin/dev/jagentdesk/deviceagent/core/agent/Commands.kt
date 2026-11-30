// Executes session commands on this device (port of the Go agent's internal/agent/local.go).
// Wire coordinates are device screen pixels; the backend never scales input.
package dev.jagentdesk.deviceagent.core.agent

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
                val fps = (msg.num("maxFps") ?: Wire.LIVE_MAX_FPS).coerceIn(0.1, Wire.LIVE_MAX_FPS)
                val maxEdge = (msg.long("maxEdge") ?: 1280).toInt().coerceIn(64, Wire.SCREENSHOT_MAX_EDGE)
                val quality = (msg.long("quality") ?: 60).toInt().coerceIn(10, 95)
                startLive(sessionJob, sessionId, streamId, fps, maxEdge, quality, sink)
                return null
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
            "click", "move", "scroll", "tap", "long_press" -> point(a, a.str("kind")!!)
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
    private fun startLive(sessionJob: Job, sessionId: String, streamId: String, fps: Double, maxEdge: Int, quality: Int, sink: Sink) {
        live.remove(streamId)?.job?.cancel()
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
    }

    fun liveAck(streamId: String, seq: Long) {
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
    }

    fun stopLiveForSession(sessionId: String) {
        for ((id, l) in live) if (l.sessionId == sessionId) stopLive(id)
    }

    fun stopAllLive() {
        for (id in live.keys.toList()) stopLive(id)
    }

    fun liveCount(): Int = live.size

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
