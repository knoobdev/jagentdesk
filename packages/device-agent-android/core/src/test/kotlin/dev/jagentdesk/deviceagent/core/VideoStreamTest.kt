package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.agent.Commands
import dev.jagentdesk.deviceagent.core.agent.DeviceBackend
import dev.jagentdesk.deviceagent.core.agent.DeviceInfo
import dev.jagentdesk.deviceagent.core.agent.Rect
import dev.jagentdesk.deviceagent.core.agent.Screen
import dev.jagentdesk.deviceagent.core.agent.Shot
import dev.jagentdesk.deviceagent.core.agent.Sink
import dev.jagentdesk.deviceagent.core.video.Avc
import dev.jagentdesk.deviceagent.core.video.EncodedChunk
import dev.jagentdesk.deviceagent.core.video.VideoEncoderSession
import dev.jagentdesk.deviceagent.core.wire.bool
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/** Emits what MediaCodec emits: codec config once, an IDR when asked (and first), P-frames otherwise. */
class FakeEncoder : VideoEncoderSession {
    override val width = 1280
    override val height = 720
    override val sourceWidth = 2560
    override val sourceHeight = 1440
    override val api = "mediacodec"
    override val hardware = true
    val keyframeRequests = AtomicInteger()

    @Volatile
    var paused = false

    @Volatile
    var kbps = 0

    @Volatile
    var closed = false
    private var frame = 0
    private var sentConfig = false

    @Volatile
    private var wantKey = true

    @Volatile
    var fail = false

    override suspend fun next(): EncodedChunk {
        if (fail) throw IllegalStateException("codec reclaimed")
        if (!sentConfig) {
            sentConfig = true
            return EncodedChunk(Avc.joinAnnexB(listOf(TestSps.sps(66, 31, 1280, 720), TestSps.pps)), 0, false, true)
        }
        while (paused) delay(2)
        delay(5)
        frame++
        val pts = System.nanoTime() / 1000
        if (wantKey) {
            wantKey = false
            return EncodedChunk(Avc.joinAnnexB(listOf(TestSps.idr)), pts, true, false)
        }
        return EncodedChunk(Avc.joinAnnexB(listOf(byteArrayOf(0x41, 0x9a.toByte(), frame.toByte()))), pts, false, false)
    }

    override fun setBitrate(kbps: Int) {
        this.kbps = kbps
    }

    override fun requestKeyframe() {
        keyframeRequests.incrementAndGet()
        wantKey = true
    }

    override fun setSuspended(suspended: Boolean) {
        paused = suspended
    }

    override fun close() {
        closed = true
    }
}

class FakeVideoBackend(val encoder: FakeEncoder?) : DeviceBackend {
    val clipboardListeners = mutableListOf<(String) -> Unit>()
    var clipboard = ""
    override fun info() = DeviceInfo("Phone", "android", "phone", "15", null, null, "0.12.7")
    override fun screen() = Screen(2560, 1440)
    override fun capabilities() = listOf("screen", "live", "touch")
    override fun status(): JsonObject? = null
    override suspend fun screenshot(maxEdge: Int, region: Rect?, quality: Int) = Shot(byteArrayOf(1, 2, 3), 640, 360, 0, 0, 2560, 1440)
    override suspend fun input(action: JsonObject) {}
    override suspend fun uiTree(filter: String?, maxNodes: Int) = emptyList<JsonObject>() to false
    override suspend fun open(app: String?, url: String?) {}
    override suspend fun button(name: String) {}
    override fun videoEncoders() = if (encoder == null) emptyList() else listOf(jsonOf("codec" to "h264", "api" to "mediacodec", "hardware" to true))
    override suspend fun openVideo(streamId: String, maxEdge: Int, fps: Double, kbps: Int) = encoder
    override fun clipboardText() = true
    override suspend fun readClipboard() = clipboard
    override suspend fun writeClipboard(text: String) {
        clipboard = text
        clipboardListeners.toList().forEach { it(text) }
    }

    override fun watchClipboard(onChange: (String) -> Unit): AutoCloseable {
        clipboardListeners.add(onChange)
        return AutoCloseable { clipboardListeners.remove(onChange) }
    }
}

class RecordingSink : Sink {
    val json = Channel<JsonObject>(Channel.UNLIMITED)
    val live = Channel<Pair<JsonObject, ByteArray>>(Channel.UNLIMITED)
    override suspend fun sendJson(o: JsonObject) {
        json.send(o)
    }

    override suspend fun sendBinary(header: JsonObject, payload: ByteArray, offset: Int, length: Int) {
        live.send(header to payload.copyOfRange(offset, offset + length))
    }

    override suspend fun sendLiveFrame(header: JsonObject, payload: ByteArray) {
        live.send(header to payload)
    }
}

class VideoStreamTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    private fun start(extra: Map<String, Any?> = mapOf("codec" to "h264")) =
        JsonObject(jsonOf("streamId" to "live1", "maxFps" to 30, "maxEdge" to 1280, "quality" to 60) + jsonOf(*extra.toList().toTypedArray()))

    @Test
    fun h264StreamStartsWithAKeyframeAndNeverOutrunsTheWindow() = runBlocking {
        val enc = FakeEncoder()
        val commands = Commands(FakeVideoBackend(enc), null, null, scope)
        val sink = RecordingSink()
        val session = Job()
        val result = commands.handle("device.live.start.request", start(), sink, session, "s1") as JsonObject
        assertEquals("h264", result.str("codec"))
        assertEquals(true, result.bool("hardware"))
        assertEquals(1280L, result.long("width"))

        val (first, payload) = withTimeout(5_000) { sink.live.receive() }
        assertEquals("device.live.video", first.str("type"))
        assertEquals(true, first.bool("keyframe"))
        assertEquals("avc1.42C01F", first.str("codecString"))
        assertEquals(2560L, first.long("sourceWidth"))
        assertEquals(Avc.NAL_SPS, Avc.nalType(Avc.splitAnnexB(payload)[0]))
        // No acks: the window (3 before any round trip) fills, then the encoder is suspended.
        repeat(2) { withTimeout(5_000) { sink.live.receive() } }
        delay(300)
        assertNull(sink.live.tryReceive().getOrNull())
        assertTrue(enc.paused)
        // An ack frees the window and the stream goes on with consecutive numbers.
        commands.liveAck("live1", 2)
        val (next, _) = withTimeout(5_000) { sink.live.receive() }
        assertEquals(3L, next.long("seq"))
        assertEquals(false, next.bool("keyframe"))

        commands.liveKeyframe("live1")
        assertEquals(1, enc.keyframeRequests.get())
        commands.liveFeedback("live1", jsonOf("dropped" to 2))
        session.cancel()
        delay(100)
        assertTrue(enc.closed)
        assertEquals(0, commands.liveCount())
    }

    @Test
    fun withoutAnEncoderTheDeviceAnswersJpegAndOldDaemonsGetAnEmptyResult() = runBlocking {
        val commands = Commands(FakeVideoBackend(null), null, null, scope)
        assertNull(commands.features()?.get("videoEncoders"))
        val sink = RecordingSink()
        val session = Job()
        val result = commands.handle("device.live.start.request", start(), sink, session, "s1") as JsonObject
        assertEquals("jpeg", result.str("codec"))
        val (frame, _) = withTimeout(5_000) { sink.live.receive() }
        assertEquals("device.live.frame", frame.str("type"))
        session.cancel()

        val old = commands.handle("device.live.start.request", start(emptyMap()), sink, Job(), "s2")
        assertNull(old)
    }

    @Test
    fun aDeadEncoderFallsBackToJpegOnTheSameStream() = runBlocking {
        val enc = FakeEncoder().also { it.fail = true }
        val commands = Commands(FakeVideoBackend(enc), null, null, scope)
        val sink = RecordingSink()
        commands.handle("device.live.start.request", start(), sink, Job(), "s1")
        val (frame, _) = withTimeout(5_000) { sink.live.receive() }
        assertEquals("device.live.frame", frame.str("type"))
        assertEquals("live1", frame.str("streamId"))
        assertTrue(enc.closed)
    }

    @Test
    fun clipboardChangesGoToTheHostOnlyWhenTheOwnerSharesThem() = runBlocking {
        val backend = FakeVideoBackend(FakeEncoder())
        val commands = Commands(backend, null, null, scope)
        val sink = RecordingSink()
        commands.handle("device.live.start.request", start(mapOf("codec" to "h264", "clipboard" to true)), sink, Job(), "s1")
        assertTrue("not shared yet: no watcher", backend.clipboardListeners.isEmpty())

        var allowed = true
        commands.clipboardAllowed = { allowed }
        val session = Job()
        commands.handle("device.live.start.request", start(mapOf("codec" to "h264", "clipboard" to true)), sink, session, "s1")
        assertEquals(1, backend.clipboardListeners.size)
        backend.clipboardListeners.first()("copied on the phone")
        val changed = withTimeout(5_000) { sink.json.receive() }
        assertEquals("device.clipboard.changed", changed.str("type"))
        assertEquals("copied on the phone", changed.str("text"))

        // What the host sets is not echoed back.
        commands.handle("device.clipboard.set.request", jsonOf("text" to "from the host"), sink, session, "s1")
        assertEquals("from the host", backend.clipboard)
        delay(100)
        assertNull(sink.json.tryReceive().getOrNull())
        assertEquals("from the host", (commands.handle("device.clipboard.get.request", jsonOf(), sink, session, "s1") as JsonObject).str("text"))

        commands.stopClipboardWatches()
        assertTrue(backend.clipboardListeners.isEmpty())
        allowed = false
        assertFalse(commands.features() == null)
    }
}
