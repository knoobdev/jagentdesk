// Keeps the device connected to its host through the relay: pairing, signed admission, the message
// loop, heartbeats and reconnects (docs/remote-devices-protocol.md § Transport, § Pairing,
// § Admission). Port of the Go agent's internal/conn/conn.go.
package dev.jagentdesk.deviceagent.core.conn

import dev.jagentdesk.deviceagent.core.agent.Agent
import dev.jagentdesk.deviceagent.core.agent.ConnectionState
import dev.jagentdesk.deviceagent.core.agent.Identity
import dev.jagentdesk.deviceagent.core.agent.Pairing
import dev.jagentdesk.deviceagent.core.agent.Sink
import dev.jagentdesk.deviceagent.core.agent.StateStore
import dev.jagentdesk.deviceagent.core.noise.KeyPair
import dev.jagentdesk.deviceagent.core.relay.OkHttpTransport
import dev.jagentdesk.deviceagent.core.relay.SecureChannel
import dev.jagentdesk.deviceagent.core.relay.SecureChannelConstants
import dev.jagentdesk.deviceagent.core.relay.Transport
import dev.jagentdesk.deviceagent.core.relay.TransportClosedException
import dev.jagentdesk.deviceagent.core.wire.B64
import dev.jagentdesk.deviceagent.core.wire.BinaryFrame
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.PairingOffer
import dev.jagentdesk.deviceagent.core.wire.PairingSas
import dev.jagentdesk.deviceagent.core.wire.RelayEndpoint
import dev.jagentdesk.deviceagent.core.wire.SetupCode
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.bool
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.response
import dev.jagentdesk.deviceagent.core.wire.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.selects.select
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import java.security.SecureRandom
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/** Fills the device.hello fields that describe this device now. */
interface HelloSource {
    fun info(): JsonObject
    fun screen(): JsonObject?
    fun capabilities(): List<String>
    fun fileRoots(): List<JsonObject>
    fun status(): JsonObject?

    /** device.hello `features` (ADR-0076): video encoders, clipboard. null = none. */
    fun features(): JsonObject? = null
}

/** Shows the 6-digit code; the owner confirms it matches the app. */
fun interface PairUi {
    suspend fun compare(code: String, hostName: String?): Boolean
}

class RejectedException(val reason: String, val detail: String) : Exception("rejected: $reason: $detail")

class PairingException(message: String) : Exception(message)

/** This device was removed in the app; the pairing was deleted. */
class RemovedException : Exception("This device was removed in the app. Pair it again.")

class Client(
    private val store: StateStore,
    private val agent: Agent,
    private val source: HelloSource,
    private val onState: (ConnectionState) -> Unit,
    /** Opens the physical socket; tests swap it. */
    private val dial: suspend (String) -> Transport = { url -> OkHttpTransport.connect(url) },
    private val log: (String) -> Unit = {},
) {
    @Volatile
    var state: ConnectionState = ConnectionState("unpaired")
        private set

    private val wake = Channel<Unit>(Channel.CONFLATED)

    @Volatile
    private var current: ChannelSink? = null

    private fun setState(phase: String, host: String?, detail: String? = null) {
        state = ConnectionState(phase, host, detail)
        onState(state)
    }

    /**
     * Wakes a sleeping [run] loop (owner pressed "Reconnect", network came back). While the host
     * disconnected this device it asks the host to let it back in (`device.reconnect`).
     */
    fun reconnectNow() {
        wake.trySend(Unit)
    }

    /** Connects with the stored pairing and stays connected until cancelled or the device is removed. */
    suspend fun run() {
        var backoff = 1500L
        while (true) {
            val p = store.pairing()
            if (p == null) {
                setState("unpaired", null)
                return
            }
            setState("connecting", p.hostName)
            var welcomed = false
            var err: Throwable? = null
            try {
                val ch = open(p.relayEndpoint, p.relayUseTls, p.serverId, p.daemonPublicKeyB64)
                welcomed = admitAndServe(ch, p)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                err = e
            }
            val closeCode = (err as? TransportClosedException)?.code ?: -1
            val rej = err as? RejectedException
            when {
                closeCode == Wire.CLOSE_REMOVED || rej?.reason == "removed" || rej?.reason == "not_paired" -> {
                    store.savePairing(null)
                    setState("removed", p.hostName, "Removed in the app. Pair this device again.")
                    throw RemovedException()
                }
                rej?.reason == Wire.REASON_HOST_DISCONNECTED -> {
                    // The host closed a live session; the redial is parked until Reconnect.
                    setState("host_disconnected", p.hostName, rej.detail)
                    backoff = 1500L
                }
                closeCode == Wire.CLOSE_DISABLED || rej?.reason == "disabled" -> {
                    setState("disabled", p.hostName, "Remote devices is turned off on the host")
                    backoff = 5 * 60_000L
                }
                rej?.reason == "protocol_version" -> {
                    setState("rejected", p.hostName, "Update the device agent: ${rej.message}")
                    backoff = 30 * 60_000L
                }
                rej != null -> {
                    setState("rejected", p.hostName, rej.message)
                    backoff = maxOf(backoff, 30_000L)
                }
                else -> {
                    setState("offline", p.hostName, err?.message)
                    if (welcomed) backoff = 1500L
                }
            }
            log("relay connection ended: ${err?.message}; retry in ${backoff}ms")
            withTimeoutOrNull(jitter(backoff)) { wake.receive() }
            if (backoff < 30_000L) backoff = minOf(30_000L, backoff * 2)
        }
    }

    private fun jitter(ms: Long): Long = ms * (800 + Random.nextInt(400)) / 1000

    private suspend fun open(endpoint: String, useTls: Boolean, serverId: String, daemonKeyB64: String): SecureChannel {
        val key = try {
            java.util.Base64.getDecoder().decode(daemonKeyB64)
        } catch (e: Exception) {
            null
        }
        if (key == null || key.size != 32) throw PairingException("The stored host key is invalid")
        val url = RelayEndpoint(endpoint, useTls).webSocketUrl(serverId, Wire.RELAY_ROLE, newConnectionId())
        val transport = dial(url)
        return try {
            withTimeout(30_000) { coroutineScope { SecureChannel.openClient(this, transport, key) } }
        } catch (e: Exception) {
            transport.close(SecureChannelConstants.CLOSE_HANDSHAKE_FAILED, "handshake failed")
            throw e
        }
    }

    /** Waits for the next text message of one of [types]; answers pings, surfaces rejections. */
    private suspend fun readJson(ch: SecureChannel, vararg types: String): JsonObject {
        while (true) {
            val m = ch.receive()
            if (m.binary) continue
            val o = parseJsonObject(m.text()) ?: throw WireException(ErrorCode.BAD_REQUEST, "invalid JSON from the host")
            when (val t = o.str("type")) {
                "device.rejected" -> throw RejectedException(o.str("reason") ?: "", o.str("message") ?: "")
                "device.ping" -> ch.sendText(jsonOf("type" to "device.pong", "ts" to o["ts"]).toString())
                else -> if (t in types) return o
            }
        }
    }

    private fun hello(p: Pairing, nonce: String): JsonObject {
        val id = Identity(store.identitySeed())
        val sig = id.sign(Wire.authSignedText(p.serverId, nonce).toByteArray(Charsets.UTF_8))
        return jsonOf(
            "type" to "device.hello", "protocolVersion" to Wire.PROTOCOL_VERSION, "deviceId" to p.deviceId,
            "publicKey" to id.publicKeyB64Url(), "signature" to B64.url(sig), "info" to source.info(),
            "screen" to source.screen(), "capabilities" to source.capabilities(), "policy" to agent.policy(),
            "fileRoots" to source.fileRoots(), "status" to source.status(), "features" to source.features(),
        ).let { o -> JsonObject(o.filterValues { it !is kotlinx.serialization.json.JsonNull }) }
    }

    /** Answers the challenge and serves until the socket ends. Returns whether the host welcomed us. */
    private suspend fun admitAndServe(ch: SecureChannel, p: Pairing): Boolean {
        try {
            val chal = withTimeout(30_000) { readJson(ch, "device.challenge") }
            val nonce = chal.str("nonce") ?: throw WireException(ErrorCode.BAD_REQUEST, "invalid device.challenge")
            val sid = chal.str("serverId")
            if (!sid.isNullOrEmpty() && sid != p.serverId) throw WireException(ErrorCode.BAD_REQUEST, "challenge for server $sid, paired with ${p.serverId}")
            ch.sendText(hello(p, nonce).toString())
            val welcome = try {
                withTimeout(30_000) { readJson(ch, "device.welcome") }
            } catch (e: RejectedException) {
                if (e.reason != Wire.REASON_HOST_DISCONNECTED) throw e
                waitParked(ch, p, e.detail)
            }
            var pairing = p
            val host = welcome.str("hostName")
            if (!host.isNullOrEmpty() && host != p.hostName) {
                pairing = p.copy(hostName = host)
                store.savePairing(pairing)
            }
            setState("online", pairing.hostName)
            serve(ch, welcome)
            return true
        } finally {
            ch.close(1000, "bye")
        }
    }

    /**
     * Disconnect in the app (ADR-0074 §5): the host keeps this socket without serving it. Nothing
     * redials; the owner sees "Disconnected by {{host}}" and Reconnect sends `device.reconnect`.
     * Returns the welcome once the host lets the device back in; a dead socket throws the
     * host_disconnected rejection so [run] keeps the state and redials into the same wait.
     */
    private suspend fun waitParked(ch: SecureChannel, p: Pairing, message: String): JsonObject = coroutineScope {
        setState("host_disconnected", p.hostName, message)
        log("the host disconnected this device; waiting for Reconnect")
        val asker = launch {
            for (unit in wake) {
                log("owner pressed Reconnect; asking the host")
                ch.sendText(jsonOf("type" to "device.reconnect").toString())
            }
        }
        try {
            while (true) {
                // The host pings every 15 s; 45 s without a frame means the socket is gone.
                val m = try {
                    withTimeoutOrNull(Wire.HEARTBEAT_TIMEOUT_MS) { ch.receive() }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    null
                } ?: throw RejectedException(Wire.REASON_HOST_DISCONNECTED, message)
                if (m.binary) continue
                val o = parseJsonObject(m.text()) ?: continue
                when (o.str("type")) {
                    "device.welcome" -> return@coroutineScope o
                    "device.ping" -> ch.sendText(jsonOf("type" to "device.pong", "ts" to o["ts"]).toString())
                    "device.rejected" -> {
                        val reason = o.str("reason") ?: ""
                        if (reason != Wire.REASON_HOST_DISCONNECTED) throw RejectedException(reason, o.str("message") ?: "")
                    }
                }
            }
            @Suppress("UNREACHABLE_CODE")
            throw IllegalStateException()
        } finally {
            asker.cancel()
        }
    }

    /**
     * The connection's only writer (ADR-0074 §2/§4). Messages leave in the order they were sent;
     * live frames wait until nothing else is queued and the socket holds less than
     * [LIVE_SOCKET_QUEUE_BYTES], so a busy live view never delays a response, an ack or a ping by
     * more than one frame. OkHttp reports a frame as sent once it is in its own queue (up to 4 MiB
     * here), which is why the socket queue is checked and not only this one.
     */
    private inner class ChannelSink(val ch: SecureChannel, scope: CoroutineScope) : Sink {
        @Volatile
        var lastSentMs = System.currentTimeMillis()

        private inner class Out(val binary: Boolean, val data: ByteArray, val live: Boolean, val done: CompletableDeferred<Unit>)

        private val ordered = Channel<Out>(Channel.UNLIMITED)
        private val live = Channel<Out>(Channel.UNLIMITED)

        val writer = scope.launch {
            try {
                while (true) {
                    // select is biased to its first clause: ordered messages win over live frames.
                    val next = ordered.tryReceive().getOrNull() ?: select {
                        ordered.onReceive { it }
                        live.onReceive { it }
                    }
                    write(next)
                }
            } catch (e: Throwable) {
                val failure = e as? Exception ?: TransportClosedException(-1, "writer stopped")
                for (q in listOf(ordered, live)) {
                    q.close(failure)
                    while (true) q.tryReceive().getOrNull()?.done?.completeExceptionally(failure) ?: break
                }
                // A failed write ends only the writer: the read loop sees the close and its code
                // (4003 removed, 4006 disabled…), which a rethrow here would hide.
                if (e is CancellationException) throw e
            }
        }

        private suspend fun write(m: Out) {
            if (m.live) {
                // A live frame waits for a short socket queue; ordered messages go in front of it.
                while (ch.queuedBytes() > LIVE_SOCKET_QUEUE_BYTES) {
                    val first = ordered.tryReceive().getOrNull()
                    if (first != null) write(first) else delay(5)
                }
            }
            lastSentMs = System.currentTimeMillis()
            try {
                ch.send(m.binary, m.data)
                m.done.complete(Unit)
            } catch (e: Exception) {
                m.done.completeExceptionally(e)
                throw e
            }
        }

        private suspend fun enqueue(q: Channel<Out>, binary: Boolean, data: ByteArray, isLive: Boolean = false) {
            val out = Out(binary, data, isLive, CompletableDeferred())
            q.send(out)
            out.done.await()
        }

        override suspend fun sendJson(o: JsonObject) = enqueue(ordered, false, o.toString().toByteArray(Charsets.UTF_8))

        override suspend fun sendBinary(header: JsonObject, payload: ByteArray, offset: Int, length: Int) =
            enqueue(ordered, true, BinaryFrame.encode(header, payload, offset, length))

        override suspend fun sendLiveFrame(header: JsonObject, payload: ByteArray) =
            enqueue(live, true, BinaryFrame.encode(header, payload, 0, payload.size), isLive = true)
    }

    /** device.update with the current policy and hello fields (owner changed a setting). */
    fun sendUpdate(scope: CoroutineScope) {
        val s = current ?: return
        val update = jsonOf(
            "type" to "device.update", "info" to source.info(), "policy" to agent.policy(), "screen" to source.screen(),
            "capabilities" to source.capabilities(), "fileRoots" to source.fileRoots(), "status" to source.status(),
            "features" to source.features(),
        ).let { o -> JsonObject(o.filterValues { it !is kotlinx.serialization.json.JsonNull }) }
        scope.launch {
            try {
                s.sendJson(update)
            } catch (_: Exception) {
            }
        }
    }

    private suspend fun serve(ch: SecureChannel, welcome: JsonObject) = coroutineScope {
        val sink = ChannelSink(ch, this)
        current = sink
        agent.attach(sink)
        val lastRecv = java.util.concurrent.atomic.AtomicLong(System.currentTimeMillis())
        val interval = (welcome.long("heartbeatIntervalMs") ?: Wire.HEARTBEAT_INTERVAL_MS).coerceIn(1000, Wire.HEARTBEAT_INTERVAL_MS)
        val heart = launch {
            var lastScreen = source.screen()
            var screenCheck = System.currentTimeMillis()
            while (isActive) {
                delay(1000)
                val now = System.currentTimeMillis()
                if (now - lastRecv.get() >= Wire.HEARTBEAT_TIMEOUT_MS) {
                    ch.close(Wire.CLOSE_HEARTBEAT_TIMEOUT, "heartbeat timeout")
                    return@launch
                }
                if (now - sink.lastSentMs >= interval) {
                    try {
                        sink.sendJson(jsonOf("type" to "device.ping", "ts" to now))
                    } catch (_: Exception) {
                    }
                }
                if (now - screenCheck > 10_000) {
                    screenCheck = now
                    val scr = source.screen()
                    if (scr != null && lastScreen != null && scr != lastScreen) {
                        try {
                            sink.sendJson(jsonOf("type" to "device.update", "screen" to scr))
                        } catch (_: Exception) {
                        }
                    }
                    lastScreen = scr
                }
            }
        }
        try {
            while (true) {
                val m = ch.receive()
                lastRecv.set(System.currentTimeMillis())
                if (m.binary) {
                    handleBinary(m.data, sink)
                } else {
                    handleText(m.text(), sink)
                }
            }
        } finally {
            heart.cancel()
            sink.writer.cancel()
            current = null
            agent.attach(null)
        }
    }

    private suspend fun handleBinary(b: ByteArray, sink: Sink) {
        val f = BinaryFrame.decode(b) ?: return
        if (f.header.str("type") == "device.file.chunk") {
            val transferId = f.header.str("transferId") ?: return
            val offset = f.header.long("offset") ?: return
            withContext(Dispatchers.IO) {
                agent.commands.handleFileChunk(transferId, offset, f.payload, f.payloadOffset, f.payloadSize, sink)
            }
        }
    }

    private suspend fun handleText(text: String, sink: Sink) {
        val o = parseJsonObject(text) ?: return
        val type = o.str("type") ?: return
        when (type) {
            "device.ping" -> sink.sendJson(jsonOf("type" to "device.pong", "ts" to o["ts"]))
            "device.pong" -> Unit
            "device.rejected" -> throw RejectedException(o.str("reason") ?: "", o.str("message") ?: "")
            "device.session.request" -> agent.handleSessionRequest(o)
            "device.session.end" -> agent.handleSessionEnd(o)
            "device.file.pull.ack" -> {
                val id = o.str("transferId") ?: return
                agent.commands.files?.pullAck(id, o.long("offset") ?: return)
            }
            "device.live.ack" -> agent.commands.liveAck(o.str("streamId") ?: return, o.long("seq") ?: return)
            "device.live.keyframe" -> agent.commands.liveKeyframe(o.str("streamId") ?: return)
            "device.live.feedback" -> agent.commands.liveFeedback(o.str("streamId") ?: return, o)
            else -> {
                if (Agent.isRequest(type)) {
                    agent.handleRequest(type, o)
                } else if (type.endsWith(".request") && o.str("requestId") != null) {
                    // A newer host's request this agent version does not know.
                    sink.sendJson(response(type, o.str("requestId")!!, null, WireException(ErrorCode.NOT_SUPPORTED, "$type is not supported by this agent version")))
                }
            }
        }
    }

    // ── pairing ───────────────────────────────────────────────────────────

    /** Runs the pairing exchange on a fresh socket and saves the pairing. Call [run] afterwards. */
    suspend fun pair(offer: PairingOffer, ui: PairUi): Pairing {
        if (offer.expiresAt > 0 && System.currentTimeMillis() > offer.expiresAt) throw PairingException("This pairing link has expired. Make a new one in the app.")
        val key = try {
            java.util.Base64.getDecoder().decode(offer.daemonPublicKeyB64)
        } catch (e: Exception) {
            null
        }
        if (key == null || key.size != 32) throw PairingException("The pairing link has an invalid host key")
        val useTls = offer.relayUseTls ?: true
        setState("connecting", offer.hostName, "pairing")
        val ch = open(offer.relayEndpoint, useTls, offer.serverId, offer.daemonPublicKeyB64)
        try {
            val id = Identity(store.identitySeed())
            val eph = KeyPair.generate()
            val nonce = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val pkClient = B64.url(eph.publicKey)
            val nonceClient = B64.url(nonce)
            ch.sendText(
                jsonOf(
                    "type" to "device.pair.hello", "protocolVersion" to Wire.PROTOCOL_VERSION, "pk" to offer.pk, "pkClient" to pkClient,
                    "nonceClient" to nonceClient, "publicKey" to id.publicKeyB64Url(), "info" to source.info(), "policy" to agent.policy(),
                ).toString(),
            )
            val first = withTimeout(60_000) { readJson(ch, "device.pair.challenge", "device.pair.result") }
            if (first.str("type") == "device.pair.result") throw PairingException(pairFailure(first.str("reason")))
            if (first.str("pk") != offer.pk) throw PairingException("The host answered for a different pairing offer")
            val code = PairingSas.derive(eph.secretKey, offer.pk, nonceClient, first.str("nonceHost") ?: "", pkClient, offer.pk)
            eph.wipe()
            // The daemon may give up (expired / declined) while the owner compares; watch for that.
            val accepted = ui.compare(code, offer.hostName)
            ch.sendText(jsonOf("type" to "device.pair.confirm", "pk" to offer.pk, "accepted" to accepted).toString())
            if (!accepted) throw PairingException("Pairing cancelled on this device")
            // The app's Approve can take a while; the offer TTL bounds it.
            val result = withTimeout(Wire.PAIRING_OFFER_TTL_MS) { readJson(ch, "device.pair.result") }
            val deviceId = result.str("deviceId")
            if (result.bool("ok") != true || deviceId.isNullOrEmpty()) throw PairingException(pairFailure(result.str("reason")))
            val p = Pairing(offer.serverId, offer.daemonPublicKeyB64, offer.relayEndpoint, useTls, offer.hostName, deviceId, System.currentTimeMillis())
            store.savePairing(p)
            // The daemon continues this socket with device.challenge; the agent closes it and lets
            // run() admit on a fresh socket so one code path owns admission and sessions.
            return p
        } finally {
            ch.close(1000, "pairing ended")
        }
    }

    private fun pairFailure(reason: String?): String = when (reason) {
        "expired" -> "The pairing offer expired. Make a new one in the app."
        "declined" -> "Pairing was declined in the app."
        "in_use" -> "Another device is pairing with this offer. Make a new one in the app."
        "unknown_offer" -> "The host does not know this pairing offer. Make a new one in the app."
        "bad_key" -> "The host rejected this device's key."
        null, "" -> "Pairing failed."
        else -> "Pairing failed: $reason"
    }

    companion object {
        private val random = SecureRandom()

        /** A live frame is handed to the socket only while it holds less than this (≈ 2 frames). */
        const val LIVE_SOCKET_QUEUE_BYTES = 256L * 1024

        /** "dev_" + 22 base64url chars (16 random bytes). */
        fun newConnectionId(): String = Wire.CONNECTION_ID_PREFIX + B64.url(ByteArray(16).also { random.nextBytes(it) })

        /** Resolves an 8-character setup code into a pairing link through the relay. */
        suspend fun resolveSetupCode(relay: RelayEndpoint, code: String, client: OkHttpClient = OkHttpTransport.sharedClient): String =
            withContext(Dispatchers.IO) {
                val norm = SetupCode.normalize(code)
                val c = client.newBuilder().callTimeout(20, TimeUnit.SECONDS).build()
                val resp = try {
                    c.newCall(Request.Builder().url(relay.httpBase() + "/device-pair/" + norm).build()).execute()
                } catch (e: Exception) {
                    throw PairingException("Could not reach the relay: ${e.message}")
                }
                resp.use {
                    if (it.code == 404) throw PairingException("That setup code is unknown or expired. Make a new one in the app.")
                    if (it.code != 200) throw PairingException("The relay answered HTTP ${it.code}")
                    val body = it.body?.string()?.take(64 * 1024) ?: ""
                    parseJsonObject(body)?.str("link")?.takeIf { l -> l.isNotEmpty() }
                        ?: throw PairingException("The relay answered without a pairing link")
                }
            }
    }
}
