// The device agent's session over the JAgentDesk relay: the "protected" endpoint security of
// packages/relay/src/secure-channel.ts (Noise NK bound to the daemon's static key, e2ee_hello /
// e2ee_ready JSON envelopes, protected records). Mirrors the Go agent's internal/relay/secure.go.
// The agent never offers legacy mode and refuses a daemon that only offers it.
package dev.jagentdesk.deviceagent.core.relay

import dev.jagentdesk.deviceagent.core.noise.CipherState
import dev.jagentdesk.deviceagent.core.noise.DH_BYTES
import dev.jagentdesk.deviceagent.core.noise.FrameKind
import dev.jagentdesk.deviceagent.core.noise.Handshake
import dev.jagentdesk.deviceagent.core.noise.KeyPair
import dev.jagentdesk.deviceagent.core.noise.NoiseParams
import dev.jagentdesk.deviceagent.core.noise.ProtectedRecords
import dev.jagentdesk.deviceagent.core.wire.B64
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.obj
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

/** One physical WebSocket message. */
class Frame(val binary: Boolean, val data: ByteArray) {
    companion object {
        fun text(s: String) = Frame(false, s.toByteArray(Charsets.UTF_8))
    }

    fun text(): String = String(data, Charsets.UTF_8)
}

/** The relay closed the socket (code from the close frame, -1 for a network failure). */
class TransportClosedException(val code: Int, val reason: String) : Exception("closed ($code) $reason")

/** The physical transport (OkHttp WebSocket in production, an in-memory pipe in tests). */
interface Transport {
    /** Next frame; throws [TransportClosedException] once closed. */
    suspend fun receive(): Frame

    /** Waits while the outgoing queue is full (backpressure), then queues the frame. */
    suspend fun send(frame: Frame)

    /** Bytes queued for the network and not yet written; 0 when the transport cannot tell. */
    fun queuedBytes(): Long = 0

    fun close(code: Int, reason: String)
}

/** One decrypted application frame. */
class Message(val binary: Boolean, val data: ByteArray) {
    fun text(): String = String(data, Charsets.UTF_8)
}

object SecureChannelConstants {
    /** Binds the handshake to this protocol (secure-channel.ts NOISE_PROLOGUE). */
    val PROLOGUE = "jagentdesk-relay-e2ee/1".toByteArray(Charsets.UTF_8)
    const val PROTECTED_ENVELOPE_VERSION = 1
    const val HANDSHAKE_RETRY_MS = 1000L
    const val CLOSE_HANDSHAKE_FAILED = 4002
    const val CLOSE_RECORD_FAILED = 4003
}

class SecureChannelException(message: String) : Exception(message)

class SecureChannel private constructor(
    private val transport: Transport,
    private val params: NoiseParams,
    private val sender: CipherState,
    private val receiver: CipherState,
) {
    private val sendLock = Mutex()
    private val recvLock = Mutex()
    @Volatile
    private var closed = false

    companion object {
        /** Secures [transport] as the initiator against the daemon's X25519 static key. */
        suspend fun openClient(scope: CoroutineScope, transport: Transport, daemonPublicKey: ByteArray): SecureChannel {
            if (daemonPublicKey.size != DH_BYTES) throw SecureChannelException("daemon public key must be 32 bytes, got ${daemonPublicKey.size}")
            // The legacy "key" field is required by the hello schema; the agent never uses legacy
            // mode, so a throwaway X25519 public key fills it.
            val legacy = KeyPair.generate()
            val hs = Handshake.initiator(daemonPublicKey, SecureChannelConstants.PROLOGUE)
            val offered = NoiseParams(binaryCiphertext = true)
            val msg1 = hs.writeMessage(offered.encode())
            val hello = buildJsonObject {
                put("type", "e2ee_hello")
                put("key", B64.std(legacy.publicKey))
                put("capabilities", buildJsonObject { put("binaryCiphertext", true) })
                put("protected", buildJsonObject {
                    put("v", SecureChannelConstants.PROTECTED_ENVELOPE_VERSION)
                    put("message", B64.std(msg1))
                })
            }.toString()
            legacy.wipe()
            val retry = scope.launch {
                var first = true
                while (isActive) {
                    if (!first) delay(SecureChannelConstants.HANDSHAKE_RETRY_MS)
                    first = false
                    try {
                        transport.send(Frame.text(hello))
                    } catch (e: Exception) {
                        return@launch
                    }
                }
            }
            try {
                while (true) {
                    val f = transport.receive()
                    if (f.binary) {
                        transport.close(SecureChannelConstants.CLOSE_HANDSHAKE_FAILED, "binary frame before e2ee_ready")
                        throw SecureChannelException("received a binary frame (${f.data.size} bytes) before e2ee_ready")
                    }
                    val env = parseJsonObject(f.text())
                    if (env == null) {
                        transport.close(SecureChannelConstants.CLOSE_HANDSHAKE_FAILED, "non-JSON before e2ee_ready")
                        throw SecureChannelException("received ${f.data.size} bytes of non-JSON data before e2ee_ready")
                    }
                    if (env.str("type") != "e2ee_ready") continue // unrelated JSON; a ready can still follow
                    val prot = env.obj("protected") ?: failHandshake(transport, "daemon offered only legacy endpoint security")
                    if (prot.long("v") != SecureChannelConstants.PROTECTED_ENVELOPE_VERSION.toLong()) {
                        failHandshake(transport, "unsupported protected envelope version")
                    }
                    val msg2 = try {
                        B64.decode(prot.str("message") ?: "")
                    } catch (e: Exception) {
                        failHandshake(transport, "malformed ready envelope")
                    }
                    val selected = try {
                        NoiseParams.decode(hs.readMessage(msg2))
                    } catch (e: Exception) {
                        failHandshake(transport, e.message ?: "handshake failed")
                    }
                    if (selected.binaryCiphertext && !offered.binaryCiphertext) failHandshake(transport, "daemon selected an unoffered parameter")
                    val (send, recv) = hs.split()
                    retry.cancel() // stop hello retries before any record is written
                    retry.join()
                    return SecureChannel(transport, selected, send, recv)
                }
            } finally {
                retry.cancel()
            }
        }

        private fun failHandshake(transport: Transport, reason: String): Nothing {
            transport.close(SecureChannelConstants.CLOSE_HANDSHAKE_FAILED, reason)
            throw SecureChannelException(reason)
        }

        /** The daemon side; only tests use it (an in-process daemon). */
        suspend fun acceptDaemon(transport: Transport, static: KeyPair): SecureChannel {
            val f = transport.receive()
            val hello = parseJsonObject(f.text())
            if (f.binary || hello == null || hello.str("type") != "e2ee_hello") throw SecureChannelException("invalid hello")
            val prot = hello.obj("protected") ?: throw SecureChannelException("invalid hello")
            val hs = Handshake.responder(static, SecureChannelConstants.PROLOGUE)
            val offered = NoiseParams.decode(hs.readMessage(B64.decode(prot.str("message")!!)))
            val msg2 = hs.writeMessage(offered.encode())
            val ready = buildJsonObject {
                put("type", "e2ee_ready")
                put("capabilities", buildJsonObject { put("binaryCiphertext", offered.binaryCiphertext) })
                put("protected", buildJsonObject {
                    put("v", 1)
                    put("message", B64.std(msg2))
                })
            }.toString()
            val (send, recv) = hs.split()
            transport.send(Frame.text(ready))
            return SecureChannel(transport, offered, send, recv).also { it.daemonSide = true }
        }
    }

    private var daemonSide = false

    val isClosed: Boolean get() = closed

    /** Writes one application frame. */
    suspend fun send(binary: Boolean, data: ByteArray) {
        sendLock.withLock {
            if (closed) throw TransportClosedException(-1, "channel closed")
            val wire = try {
                ProtectedRecords.encode(if (binary) FrameKind.BINARY else FrameKind.TEXT, data, sender)
            } catch (e: Exception) {
                fail(e.message ?: "encode failed")
            }
            if (params.binaryCiphertext && binary) {
                transport.send(Frame(true, wire))
            } else {
                transport.send(Frame.text(B64.std(wire)))
            }
        }
    }

    suspend fun sendText(text: String) = send(false, text.toByteArray(Charsets.UTF_8))

    /** Bytes the transport has queued and not yet written (live view pacing). */
    fun queuedBytes(): Long = transport.queuedBytes()

    /** Next application frame. Plaintext handshake retries are absorbed; anything else that fails authentication closes the channel. */
    suspend fun receive(): Message {
        recvLock.withLock {
            while (true) {
                val f = try {
                    transport.receive()
                } catch (e: Exception) {
                    closed = true
                    throw e
                }
                if (!f.binary) {
                    val trimmed = f.text().trim()
                    if (trimmed.startsWith("{")) {
                        val env = parseJsonObject(trimmed) ?: fail("Received plaintext frame on encrypted channel")
                        when (env.str("type")) {
                            "e2ee_ready" -> continue // duplicate ready after a hello retry
                            "e2ee_hello" -> continue // daemon side (tests): a retried hello after ready
                            else -> fail("Received plaintext frame on encrypted channel")
                        }
                    }
                }
                val record = if (f.binary) {
                    f.data
                } else {
                    try {
                        B64.decode(f.text())
                    } catch (e: Exception) {
                        fail("invalid base64 record")
                    }
                }
                val (kind, data) = try {
                    ProtectedRecords.decode(record, receiver)
                } catch (e: Exception) {
                    fail(e.message ?: "record failed")
                }
                if (kind == FrameKind.TEXT && !isValidUtf8(data)) fail("invalid UTF-8 in text frame")
                return Message(kind == FrameKind.BINARY, data)
            }
        }
    }

    private fun isValidUtf8(b: ByteArray): Boolean = try {
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(java.nio.ByteBuffer.wrap(b))
        true
    } catch (e: CharacterCodingException) {
        false
    }

    private fun fail(reason: String): Nothing {
        if (!closed) {
            closed = true
            transport.close(SecureChannelConstants.CLOSE_RECORD_FAILED, reason)
        }
        throw SecureChannelException(reason)
    }

    fun close(code: Int, reason: String) {
        if (!closed) {
            closed = true
            transport.close(code, reason)
        }
    }
}
