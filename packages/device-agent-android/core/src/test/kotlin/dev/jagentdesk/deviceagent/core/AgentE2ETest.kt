package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.agent.Agent
import dev.jagentdesk.deviceagent.core.agent.AuditLog
import dev.jagentdesk.deviceagent.core.agent.Commands
import dev.jagentdesk.deviceagent.core.agent.ConnectionState
import dev.jagentdesk.deviceagent.core.agent.ConsentAnswer
import dev.jagentdesk.deviceagent.core.agent.ConsentRequest
import dev.jagentdesk.deviceagent.core.agent.DeviceBackend
import dev.jagentdesk.deviceagent.core.agent.DeviceInfo
import dev.jagentdesk.deviceagent.core.agent.FileManager
import dev.jagentdesk.deviceagent.core.agent.FileStateStore
import dev.jagentdesk.deviceagent.core.agent.LocalRoot
import dev.jagentdesk.deviceagent.core.agent.Rect
import dev.jagentdesk.deviceagent.core.agent.Screen
import dev.jagentdesk.deviceagent.core.agent.Settings
import dev.jagentdesk.deviceagent.core.agent.ShellManager
import dev.jagentdesk.deviceagent.core.agent.Shot
import dev.jagentdesk.deviceagent.core.conn.Client
import dev.jagentdesk.deviceagent.core.conn.HelloSource
import dev.jagentdesk.deviceagent.core.noise.KeyPair
import dev.jagentdesk.deviceagent.core.relay.Frame
import dev.jagentdesk.deviceagent.core.relay.SecureChannel
import dev.jagentdesk.deviceagent.core.relay.Transport
import dev.jagentdesk.deviceagent.core.relay.TransportClosedException
import dev.jagentdesk.deviceagent.core.wire.B64
import dev.jagentdesk.deviceagent.core.wire.BinaryFrame
import dev.jagentdesk.deviceagent.core.wire.PairingOffer
import dev.jagentdesk.deviceagent.core.wire.PairingSas
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.bool
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.obj
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import dev.jagentdesk.deviceagent.core.wire.strings
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.security.SecureRandom

/** An in-memory WebSocket pair. */
class Pipe {
    private val aToB = Channel<Frame>(Channel.UNLIMITED)
    private val bToA = Channel<Frame>(Channel.UNLIMITED)

    private inner class End(val inbox: Channel<Frame>, val outbox: Channel<Frame>) : Transport {
        override suspend fun receive(): Frame = inbox.receiveCatching().getOrNull() ?: throw TransportClosedException(closeCode, "closed")
        override suspend fun send(frame: Frame) {
            if (outbox.trySend(frame).isFailure) throw TransportClosedException(closeCode, "closed")
        }

        override fun close(code: Int, reason: String) {
            if (closeCode == -1) closeCode = code
            aToB.close()
            bToA.close()
        }
    }

    @Volatile
    var closeCode = -1
    val device: Transport = End(bToA, aToB)
    val daemon: Transport = End(aToB, bToA)
}

/**
 * The daemon side of docs/remote-devices-protocol.md, enough to drive the Kotlin agent: pairing with
 * SAS, signed admission, sessions and commands. The real daemon + relay run in the emulator tests.
 */
class FakeDaemon(val scope: CoroutineScope) {
    val static = KeyPair.generate()
    val serverId = "srv_test"
    val offerKey = KeyPair.generate()
    val offerPk = B64.url(offerKey.publicKey)
    var pairedKey: ByteArray? = null
    val deviceId = "dvc_test1"
    val hostCode = CompletableDeferred<String>()
    var approve = true
    val inbound = Channel<Any>(Channel.UNLIMITED) // JsonObject or BinaryFrame.Decoded
    @Volatile
    var channel: SecureChannel? = null
    val hellos = Channel<JsonObject>(Channel.UNLIMITED)

    /** Disconnect in the app (ADR-0074 §5): admission parks the socket until device.reconnect. */
    @Volatile
    var hostDisconnected = false
    val ownerReconnects = Channel<Unit>(Channel.UNLIMITED)

    fun offer() = PairingOffer(serverId, B64.std(static.publicKey), "relay.invalid:443", false, offerPk, System.currentTimeMillis() + 600_000, "Test host")

    fun accept(t: Transport) = scope.launch {
        val ch = SecureChannel.acceptDaemon(t, static)
        val first = parseJsonObject(ch.receive().text())!!
        if (first.str("type") == "device.pair.hello") {
            assertEquals(offerPk, first.str("pk"))
            val nonceHost = B64.url(ByteArray(32).also { SecureRandom().nextBytes(it) })
            ch.sendText(jsonOf("type" to "device.pair.challenge", "pk" to offerPk, "nonceHost" to nonceHost).toString())
            hostCode.complete(PairingSas.derive(offerKey.secretKey, first.str("pkClient")!!, first.str("nonceClient")!!, nonceHost, first.str("pkClient")!!, offerPk))
            val confirm = parseJsonObject(ch.receive().text())!!
            if (confirm.bool("accepted") != true || !approve) {
                ch.sendText(jsonOf("type" to "device.pair.result", "ok" to false, "reason" to if (!approve) "declined" else "cancelled").toString())
                return@launch
            }
            pairedKey = B64.decode(first.str("publicKey")!!)
            ch.sendText(jsonOf("type" to "device.pair.result", "ok" to true, "deviceId" to deviceId).toString())
            return@launch
        }
        error("expected pair.hello, got $first")
    }

    fun admit(t: Transport) = scope.launch {
        val ch = SecureChannel.acceptDaemon(t, static)
        val nonce = B64.url(ByteArray(32).also { SecureRandom().nextBytes(it) })
        ch.sendText(jsonOf("type" to "device.challenge", "protocolVersion" to 1, "serverId" to serverId, "nonce" to nonce).toString())
        val hello = parseJsonObject(ch.receive().text())!!
        assertEquals("device.hello", hello.str("type"))
        val v = Ed25519Signer()
        v.init(false, Ed25519PublicKeyParameters(pairedKey!!, 0))
        val msg = Wire.authSignedText(serverId, nonce).toByteArray()
        v.update(msg, 0, msg.size)
        assertTrue("signature", v.verifySignature(B64.decode(hello.str("signature")!!)))
        hellos.send(hello)
        if (hostDisconnected) {
            ch.sendText(jsonOf("type" to "device.rejected", "reason" to Wire.REASON_HOST_DISCONNECTED, "message" to "Disconnected by Test host").toString())
            while (true) {
                val o = parseJsonObject(ch.receive().text())!!
                if (o.str("type") == "device.reconnect") break
            }
            hostDisconnected = false
            ownerReconnects.send(Unit)
        }
        // Set before the welcome: once the agent is online the test may send at once.
        channel = ch
        ch.sendText(
            jsonOf(
                "type" to "device.welcome", "deviceId" to deviceId, "serverId" to serverId, "hostName" to "Test host", "heartbeatIntervalMs" to 15000,
                "limits" to jsonOf("maxMessageBytes" to Wire.MAX_MESSAGE_BYTES, "fileChunkBytes" to Wire.FILE_CHUNK_BYTES, "fileWindowBytes" to Wire.FILE_WINDOW_BYTES),
            ).toString(),
        )
        try {
            while (true) {
                val m = ch.receive()
                if (m.binary) {
                    inbound.send(BinaryFrame.decode(m.data)!!)
                } else {
                    val o = parseJsonObject(m.text())!!
                    if (o.str("type") == "device.ping") ch.sendText(jsonOf("type" to "device.pong", "ts" to o["ts"]).toString()) else inbound.send(o)
                }
            }
        } catch (_: Exception) {
        }
    }

    suspend fun send(o: JsonObject) = channel!!.sendText(o.toString())

    // Messages that arrived while the test waited for another type. The agent sends replies, audit
    // events and streamed frames from separate coroutines, so their order on the wire is not fixed
    // (device.audit can precede device.session.response, shell output can precede the start
    // response). Keeping them lets each wait find its message whatever the order.
    private val stash = ArrayList<Any>()

    private suspend fun <T : Any> take(what: String, timeoutMs: Long, match: (Any) -> T?): T {
        val iter = stash.iterator()
        while (iter.hasNext()) {
            val r = match(iter.next())
            if (r != null) {
                iter.remove()
                return r
            }
        }
        return withTimeoutOrNull(timeoutMs) {
            var r: T? = null
            while (r == null) {
                val m = inbound.receive()
                r = match(m)
                if (r == null) stash.add(m)
            }
            r
        } ?: throw AssertionError("no $what within ${timeoutMs}ms; unmatched: ${stash.map { if (it is JsonObject) it.str("type") else (it as BinaryFrame.Decoded).header.str("type") }}")
    }

    /** Next inbound JSON of [type], in arrival order; other messages wait for their own [next]. */
    suspend fun next(type: String, timeoutMs: Long = WAIT_MS): JsonObject =
        take(type, timeoutMs) { m -> (m as? JsonObject)?.takeIf { it.str("type") == type } }

    suspend fun nextBinary(type: String, timeoutMs: Long = WAIT_MS): BinaryFrame.Decoded =
        take("binary $type", timeoutMs) { m -> (m as? BinaryFrame.Decoded)?.takeIf { it.header.str("type") == type } }

    /** Next device.audit with [action]; earlier audit events are consumed. */
    suspend fun nextAudit(action: String): JsonObject {
        while (true) {
            val a = next("device.audit")
            if (a.str("action") == action) return a
        }
    }

    companion object {
        /** Generous: a 2-CPU CI runner under load is far slower than a laptop. */
        const val WAIT_MS = 30_000L
    }
}

class FakeBackend : DeviceBackend {
    val inputs = Channel<JsonObject>(Channel.UNLIMITED)
    override fun info() = DeviceInfo("Test phone", "android", "phone", "15", "arm64-v8a", "Emulator", "0.0.0-test")
    override fun screen() = Screen(1080, 2400, 2.625)
    override fun capabilities() = listOf("screen", "live", "input", "touch", "a11y_tree", "open", "buttons", "wait_for")
    override fun status(): JsonObject? = null
    override suspend fun screenshot(maxEdge: Int, region: Rect?, quality: Int) = Shot(byteArrayOf(-1, -40, -1, 1, 2, 3), 576, 1280, 0, 0, 1080, 2400)
    override suspend fun input(action: JsonObject) {
        inputs.send(action)
    }

    override suspend fun uiTree(filter: String?, maxNodes: Int) =
        listOf(jsonOf("id" to "n0", "parentId" to null, "depth" to 0, "role" to "android.widget.Button", "text" to "Network & internet", "bounds" to jsonOf("x" to 0, "y" to 400, "width" to 1080, "height" to 160), "clickable" to true)) to false

    override suspend fun open(app: String?, url: String?) {}
    override suspend fun button(name: String) {}
}

class AgentE2ETest {
    private lateinit var dir: File
    private lateinit var scope: CoroutineScope

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("jad-android-agent").toFile()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }

    @After
    fun tearDown() {
        scope.cancel()
        dir.deleteRecursively()
    }

    private class Harness(val agent: Agent, val client: Client, val backend: FakeBackend, val prompts: Channel<Pair<ConsentRequest, CompletableDeferred<ConsentAnswer>>>, val states: MutableList<ConnectionState>, val audit: AuditLog)

    private fun harness(daemon: FakeDaemon, mode: String, dial: suspend (String) -> Transport): Harness {
        val audit = AuditLog(File(dir, "activity.jsonl"))
        val prompts = Channel<Pair<ConsentRequest, CompletableDeferred<ConsentAnswer>>>(Channel.UNLIMITED)
        val backend = FakeBackend()
        val files = File(dir, "files").apply { mkdirs() }
        val fm = FileManager(listOf(LocalRoot("app", files, "App files")), File(dir, "spool"), scope)
        val commands = Commands(backend, fm, ShellManager(scope), scope)
        val agent = Agent(Settings("Test phone", mode = mode, allowShell = true), scope, audit, { req ->
            val d = CompletableDeferred<ConsentAnswer>()
            prompts.send(req to d)
            d.await()
        }, null, commands) {}
        val states = mutableListOf<ConnectionState>()
        val source = object : HelloSource {
            override fun info() = backend.info().toJson()
            override fun screen() = backend.screen().toJson()
            override fun capabilities() = commands.capabilities()
            override fun fileRoots() = fm.rootsJson()
            override fun status(): JsonObject? = null
        }
        val client = Client(FileStateStore(File(dir, "state")), agent, source, { synchronized(states) { states.add(it) } }, dial)
        return Harness(agent, client, backend, prompts, states, audit)
    }

    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    @Test
    fun pairAdmitConsentCommandsFilesAndStop() = runBlocking {
        val daemon = FakeDaemon(scope)
        var pairing = true
        val h = harness(daemon, "ask") { _ ->
            val p = Pipe()
            if (pairing) daemon.accept(p.daemon) else daemon.admit(p.daemon)
            p.device
        }
        // Pairing: both sides show the same 6 digits.
        var deviceCode = ""
        val p = h.client.pair(daemon.offer()) { code, host ->
            deviceCode = code
            assertEquals("Test host", host)
            true
        }
        assertEquals(daemon.hostCode.await(), deviceCode)
        assertEquals(6, deviceCode.length)
        assertEquals("dvc_test1", p.deviceId)
        pairing = false
        val runJob = scope.launch { h.client.run() }
        val hello = withTimeout(FakeDaemon.WAIT_MS) { daemon.hellos.receive() }
        assertEquals("android", hello.obj("info")!!.str("platform"))
        assertTrue(hello.strings("capabilities").containsAll(listOf("touch", "a11y_tree", "files", "shell")))
        assertEquals("ask", hello.obj("policy")!!.str("mode"))
        withTimeout(FakeDaemon.WAIT_MS) { while (h.client.state.phase != "online") kotlinx.coroutines.delay(20) }

        // A command before consent → no_session.
        daemon.send(jsonOf("type" to "device.screenshot.request", "requestId" to "r0", "sessionId" to "s1", "maxEdge" to 1280, "quality" to 70))
        assertEquals("no_session", daemon.next("device.screenshot.response").obj("payload")!!.obj("error")!!.str("code"))

        // Decline.
        daemon.send(jsonOf("type" to "device.session.request", "sessionId" to "s0", "requester" to jsonOf("host" to "Test host", "agentTitle" to "Agent A"), "scopes" to listOf("screen", "input"), "timeoutMs" to 120000))
        val (req0, answer0) = withTimeout(FakeDaemon.WAIT_MS) { h.prompts.receive() }
        assertEquals("Agent A", req0.agentTitle)
        answer0.complete(ConsentAnswer(false, emptyList()))
        val declined = daemon.next("device.session.response")
        assertFalse(declined.bool("granted")!!)
        assertEquals("declined", declined.str("reason"))
        assertEquals("consent_declined", daemon.next("device.audit").str("action"))

        // Grant screen + input + files.
        daemon.send(jsonOf("type" to "device.session.request", "sessionId" to "s1", "requester" to jsonOf("host" to "Test host", "agentTitle" to "Agent A"), "scopes" to listOf("screen", "input", "files"), "timeoutMs" to 120000))
        val (req1, answer1) = withTimeout(FakeDaemon.WAIT_MS) { h.prompts.receive() }
        answer1.complete(ConsentAnswer(true, req1.scopes))
        val granted = daemon.next("device.session.response")
        assertTrue(granted.bool("granted")!!)
        assertEquals(listOf("screen", "input", "files"), granted.strings("scopes"))

        daemon.send(jsonOf("type" to "device.screenshot.request", "requestId" to "r1", "sessionId" to "s1", "maxEdge" to 1280, "quality" to 70))
        val shot = daemon.nextBinary("device.screenshot.response")
        assertEquals("r1", shot.header.obj("payload")!!.str("requestId"))
        assertEquals(1080L, shot.header.obj("payload")!!.long("sourceWidth"))
        assertArrayEquals(byteArrayOf(-1, -40, -1, 1, 2, 3), shot.payloadBytes())

        daemon.send(jsonOf("type" to "device.input.request", "requestId" to "r2", "sessionId" to "s1", "action" to jsonOf("kind" to "type", "text" to "Xin chào")))
        assertEquals("Xin chào", withTimeout(FakeDaemon.WAIT_MS) { h.backend.inputs.receive() }.str("text"))
        assertEquals(null, daemon.next("device.input.response").obj("payload")!!["error"]?.let { if (it is kotlinx.serialization.json.JsonNull) null else it })

        daemon.send(jsonOf("type" to "device.ui_tree.request", "requestId" to "r3", "sessionId" to "s1", "filter" to "network", "maxNodes" to 100))
        val tree = daemon.next("device.ui_tree.response").obj("payload")!!
        assertEquals("Network & internet", (tree["nodes"] as kotlinx.serialization.json.JsonArray)[0].let { it as JsonObject }.str("text"))

        // Push 3 MiB + 5 bytes with an interruption after the first chunk: begin again resumes.
        val root = File(dir, "files").absolutePath
        val data = ByteArray(3 * 1024 * 1024 + 5).also { SecureRandom().nextBytes(it) }
        val sum = sha(data)
        val begin = jsonOf("type" to "device.file.push.begin.request", "requestId" to "r4", "sessionId" to "s1", "transferId" to "t1", "path" to "$root/in/big.bin", "size" to data.size, "sha256" to sum, "overwrite" to false)
        daemon.send(begin)
        assertEquals(0L, daemon.next("device.file.push.begin.response").obj("payload")!!.long("offset"))
        daemon.channel!!.send(true, BinaryFrame.encode(jsonOf("type" to "device.file.chunk", "transferId" to "t1", "offset" to 0), data, 0, Wire.FILE_CHUNK_BYTES))
        assertEquals(Wire.FILE_CHUNK_BYTES.toLong(), daemon.next("device.file.push.ack").long("offset"))
        daemon.send(JsonObject(begin + ("requestId" to kotlinx.serialization.json.JsonPrimitive("r5"))))
        val resumeAt = daemon.next("device.file.push.begin.response").obj("payload")!!.long("offset")!!
        assertEquals(Wire.FILE_CHUNK_BYTES.toLong(), resumeAt)
        var off = resumeAt.toInt()
        while (off < data.size) {
            val n = minOf(Wire.FILE_CHUNK_BYTES, data.size - off)
            daemon.channel!!.send(true, BinaryFrame.encode(jsonOf("type" to "device.file.chunk", "transferId" to "t1", "offset" to off), data, off, n))
            off += n
            assertEquals(off.toLong(), daemon.next("device.file.push.ack").long("offset"))
        }
        daemon.send(jsonOf("type" to "device.file.push.commit.request", "requestId" to "r6", "sessionId" to "s1", "transferId" to "t1"))
        assertEquals(sum, daemon.next("device.file.push.commit.response").obj("payload")!!.str("sha256"))
        assertArrayEquals(data, File(root, "in/big.bin").readBytes())

        // Outside the allowed folder → not_permitted.
        daemon.send(jsonOf("type" to "device.file.list.request", "requestId" to "r7", "sessionId" to "s1", "path" to "/etc"))
        assertEquals("not_permitted", daemon.next("device.file.list.response").obj("payload")!!.obj("error")!!.str("code"))
        daemon.send(jsonOf("type" to "device.file.list.request", "requestId" to "r7b", "sessionId" to "s1", "path" to "$root/in/../../.."))
        assertEquals("not_permitted", daemon.next("device.file.list.response").obj("payload")!!.obj("error")!!.str("code"))

        // Pull it back from an offset (resume) and check the whole-file sha256.
        daemon.send(jsonOf("type" to "device.file.pull.begin.request", "requestId" to "r8", "sessionId" to "s1", "transferId" to "t2", "path" to "$root/in/big.bin", "offset" to 100))
        val pb = daemon.next("device.file.pull.begin.response").obj("payload")!!
        assertEquals(sum, pb.str("sha256"))
        val got = java.io.ByteArrayOutputStream()
        got.write(data, 0, 100)
        while (got.size() < data.size) {
            val c = daemon.nextBinary("device.file.chunk")
            assertEquals(got.size().toLong(), c.header.long("offset"))
            got.write(c.payload, c.payloadOffset, c.payloadSize)
            daemon.send(jsonOf("type" to "device.file.pull.ack", "transferId" to "t2", "offset" to got.size()))
        }
        assertEquals(data.size.toLong(), daemon.next("device.file.pull.done").long("size"))
        assertEquals(sum, sha(got.toByteArray()))

        // Shell scope was not granted in this session.
        daemon.send(jsonOf("type" to "device.shell.start.request", "requestId" to "r9", "sessionId" to "s1", "shellId" to "sh1", "command" to "echo hi"))
        assertEquals("not_permitted", daemon.next("device.shell.start.response").obj("payload")!!.obj("error")!!.str("code"))

        // Owner Stop: announced, then the next command of the session is refused at once.
        val started = System.currentTimeMillis()
        h.agent.stop()
        val stopped = daemon.next("device.session.stopped")
        assertEquals("owner_stop", stopped.str("reason"))
        daemon.send(jsonOf("type" to "device.screenshot.request", "requestId" to "r10", "sessionId" to "s1", "maxEdge" to 1280, "quality" to 70))
        val refused = daemon.next("device.screenshot.response").obj("payload")!!.obj("error")!!
        assertEquals("no_session", refused.str("code"))
        // "At once" means without waiting for a command or consent timeout; the bound leaves room for a slow runner.
        val tookMs = System.currentTimeMillis() - started
        assertTrue("stop to refusal took ${tookMs}ms", tookMs < 5_000)

        // The device's audit has the decisions and commands, without typed text. owner_stop is written
        // by the stop coroutine after device.session.stopped goes out, and before its device.audit is sent.
        daemon.nextAudit("owner_stop")
        val log = File(dir, "activity.jsonl").readText()
        for (want in listOf("\"consent_granted\"", "\"owner_stop\"", "\"input\"", "\"chars\":8")) assertTrue("activity log lacks $want:\n$log", log.contains(want))
        assertFalse(log.contains("Xin chào"))
        runJob.cancel()
    }

    @Test
    fun unattendedGrantsAndShellRuns() = runBlocking {
        val daemon = FakeDaemon(scope)
        var pairing = true
        val h = harness(daemon, "unattended") { _ ->
            val p = Pipe()
            if (pairing) daemon.accept(p.daemon) else daemon.admit(p.daemon)
            p.device
        }
        h.client.pair(daemon.offer()) { _, _ -> true }
        pairing = false
        val runJob = scope.launch { h.client.run() }
        withTimeout(FakeDaemon.WAIT_MS) { daemon.hellos.receive() }
        withTimeout(FakeDaemon.WAIT_MS) { while (daemon.channel == null || h.client.state.phase != "online") kotlinx.coroutines.delay(20) }
        daemon.send(jsonOf("type" to "device.session.request", "sessionId" to "s2", "requester" to jsonOf("host" to "Test host"), "scopes" to listOf("screen", "shell"), "timeoutMs" to 120000))
        val granted = daemon.next("device.session.response")
        assertTrue(granted.bool("granted")!!)
        daemon.send(jsonOf("type" to "device.shell.start.request", "requestId" to "r1", "sessionId" to "s2", "shellId" to "sh1", "command" to "printf 'hello from sh'; exit 3"))
        assertNotNull(daemon.next("device.shell.start.response").obj("payload")!!.long("pid"))
        val exited = daemon.next("device.shell.exited")
        assertEquals(3L, exited.long("exitCode"))
        // Output frames go out before device.shell.exited; the reader may split them.
        val out = java.io.ByteArrayOutputStream()
        while (out.size() < exited.long("outputBytes")!!) {
            val c = daemon.nextBinary("device.shell.output")
            out.write(c.payload, c.payloadOffset, c.payloadSize)
        }
        assertEquals("hello from sh", out.toString(Charsets.UTF_8))
        runJob.cancel()
    }

    @Test
    fun pairingDeclinedInTheApp() = runBlocking {
        val daemon = FakeDaemon(scope)
        daemon.approve = false
        val h = harness(daemon, "ask") { _ ->
            val p = Pipe()
            daemon.accept(p.daemon)
            p.device
        }
        try {
            h.client.pair(daemon.offer()) { _, _ -> true }
            error("pairing should fail")
        } catch (e: Exception) {
            assertEquals("Pairing was declined in the app.", e.message)
        }
        assertEquals(null, FileStateStore(File(dir, "state")).pairing())
    }

    @Test
    fun hostDisconnectStaysOfflineUntilOwnerReconnects() = runBlocking {
        val daemon = FakeDaemon(scope)
        var pairing = true
        val dials = java.util.concurrent.atomic.AtomicInteger()
        val h = harness(daemon, "unattended") { _ ->
            val p = Pipe()
            if (pairing) daemon.accept(p.daemon) else { dials.incrementAndGet(); daemon.admit(p.daemon) }
            p.device
        }
        h.client.pair(daemon.offer()) { _, _ -> true }
        pairing = false
        val runJob = scope.launch { h.client.run() }
        withTimeout(FakeDaemon.WAIT_MS) { while (h.client.state.phase != "online") kotlinx.coroutines.delay(20) }

        // The person presses Disconnect: the live socket gets the rejection and closes.
        daemon.hostDisconnected = true
        daemon.send(jsonOf("type" to "device.rejected", "reason" to Wire.REASON_HOST_DISCONNECTED, "message" to "Disconnected by Test host"))
        withTimeout(FakeDaemon.WAIT_MS) { while (h.client.state.phase != "host_disconnected") kotlinx.coroutines.delay(20) }
        assertEquals("Disconnected by Test host", h.client.state.detail)
        // One redial lands on the parked socket; after that nothing redials.
        kotlinx.coroutines.delay(3_000)
        val parkedDials = dials.get()
        kotlinx.coroutines.delay(5_000)
        assertEquals(parkedDials, dials.get())
        assertEquals("host_disconnected", h.client.state.phase)

        // The owner presses Reconnect on the phone.
        val started = System.currentTimeMillis()
        h.client.reconnectNow()
        withTimeout(5_000) { daemon.ownerReconnects.receive() }
        withTimeout(5_000) { while (h.client.state.phase != "online") kotlinx.coroutines.delay(20) }
        assertTrue("reconnect within 5 s", System.currentTimeMillis() - started <= 5_000)
        assertNotNull(FileStateStore(File(dir, "state")).pairing())
        runJob.cancel()
    }
}
