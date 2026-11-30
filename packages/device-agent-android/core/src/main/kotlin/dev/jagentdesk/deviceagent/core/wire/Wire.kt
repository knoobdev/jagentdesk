// Wire helpers for the device agent ↔ daemon protocol (docs/remote-devices-protocol.md,
// packages/protocol/src/remote-devices/wire.ts). JSON messages are kotlinx JsonObjects so unknown
// fields pass through untouched, like the TS schemas' readers.
package dev.jagentdesk.deviceagent.core.wire

import dev.jagentdesk.deviceagent.core.noise.hmacSha256
import dev.jagentdesk.deviceagent.core.noise.x25519
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64

object Wire {
    const val PROTOCOL_VERSION = 1
    const val CONNECTION_ID_PREFIX = "dev_"
    const val RELAY_ROLE = "device"
    const val MAX_MESSAGE_BYTES = 8 * 1024 * 1024
    const val FILE_CHUNK_BYTES = 1024 * 1024
    const val FILE_WINDOW_BYTES = 8L * 1024 * 1024
    const val HEARTBEAT_INTERVAL_MS = 15_000L
    const val HEARTBEAT_TIMEOUT_MS = 45_000L
    const val SCREENSHOT_MAX_EDGE = 1280
    /** Highest live.start maxFps (ADR-0074 §2); daemons up to v0.12.6 ask for ≤ 4. */
    const val LIVE_MAX_FPS = 20.0
    /** Protocol v1 window; the adaptive window grows with the round trip up to [LIVE_MAX_IN_FLIGHT_FRAMES]. */
    const val LIVE_MAX_UNACKED_FRAMES = 2
    const val LIVE_MAX_IN_FLIGHT_FRAMES = 8
    /** H.264 live view (ADR-0076): maxFps up to 60, coded edge default 1920 (≤ 3840), 0.5–8 Mbit/s. */
    const val VIDEO_MAX_FPS = 60.0
    const val VIDEO_TARGET_FPS = 30.0
    const val VIDEO_MAX_EDGE = 3840
    const val VIDEO_DEFAULT_MAX_EDGE = 1920
    const val VIDEO_KBPS_LIMIT = 50_000
    /** Largest clipboard text sent either way (UTF-16 units). */
    const val CLIPBOARD_MAX_TEXT = 1_000_000
    const val CONSENT_TIMEOUT_MS = 120_000L
    const val PAIRING_OFFER_TTL_MS = 10 * 60_000L
    const val SHELL_OUTPUT_RETAINED_BYTES = 4 * 1024 * 1024
    const val AUTH_SIGNATURE_CONTEXT = "jagentdesk-device-auth-v1"
    const val PAIRING_LINK_PREFIX = "jagentdesk://device-pair#"

    const val CLOSE_REJECTED = 4001
    const val CLOSE_REPLACED = 4002
    const val CLOSE_REMOVED = 4003
    const val CLOSE_HEARTBEAT_TIMEOUT = 4004
    const val CLOSE_PROTOCOL_ERROR = 4005
    const val CLOSE_DISABLED = 4006

    /** device.rejected reason after Disconnect in the app (ADR-0074 §5): the socket stays parked. */
    const val REASON_HOST_DISCONNECTED = "host_disconnected"

    val json = Json { ignoreUnknownKeys = true; explicitNulls = true; encodeDefaults = true }

    fun authSignedText(serverId: String, nonce: String) = "$AUTH_SIGNATURE_CONTEXT:$serverId:$nonce"
}

// ── Errors ──────────────────────────────────────────────────────────────

object ErrorCode {
    const val BAD_REQUEST = "bad_request"
    const val NOT_SUPPORTED = "not_supported"
    const val NOT_PERMITTED = "not_permitted"
    const val NO_SESSION = "no_session"
    const val NOT_FOUND = "not_found"
    const val EXISTS = "exists"
    const val IO_ERROR = "io_error"
    const val NO_SPACE = "no_space"
    const val CHECKSUM_MISMATCH = "checksum_mismatch"
    const val BUSY = "busy"
    const val SCREEN_UNAVAILABLE = "screen_unavailable"
    const val TIMEOUT = "timeout"
    const val CANCELLED = "cancelled"
    const val INTERNAL = "internal"
}

/** A protocol error answered as `{ code, message }`. */
class WireException(val code: String, message: String) : Exception(message) {
    fun toJson(): JsonObject = buildJsonObject {
        put("code", code)
        put("message", message ?: code)
    }
}

fun wireError(code: String, message: String): Nothing = throw WireException(code, message)

/** `{ type: "<op>.response", payload: { requestId, error, ...result } }`. */
fun response(requestType: String, requestId: String, result: JsonObject?, error: WireException?): JsonObject {
    val type = requestType.removeSuffix(".request") + ".response"
    return buildJsonObject {
        put("type", type)
        put("payload", buildJsonObject {
            result?.forEach { (k, v) -> put(k, v) }
            put("requestId", requestId)
            put("error", error?.toJson() ?: JsonNull)
        })
    }
}

// ── JSON access helpers ─────────────────────────────────────────────────

fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
fun JsonObject.num(key: String): Double? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.let { it.longOrNull ?: it.doubleOrNull?.toLong() }
fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject
fun JsonObject.arr(key: String): JsonArray? = this[key] as? JsonArray
fun JsonObject.strings(key: String): List<String> =
    arr(key)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()

fun parseJsonObject(text: String): JsonObject? =
    try {
        Wire.json.parseToJsonElement(text) as? JsonObject
    } catch (e: Exception) {
        null
    }

fun jsonOf(vararg pairs: Pair<String, Any?>): JsonObject = buildJsonObject {
    for ((k, v) in pairs) put(k, toJsonElement(v))
}

fun toJsonElement(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> buildJsonObject { v.forEach { (k, x) -> put(k.toString(), toJsonElement(x)) } }
    is Iterable<*> -> JsonArray(v.map { toJsonElement(it) })
    is Array<*> -> JsonArray(v.map { toJsonElement(it) })
    else -> JsonPrimitive(v.toString())
}

// ── Base64 ──────────────────────────────────────────────────────────────

object B64 {
    fun url(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    fun std(b: ByteArray): String = Base64.getEncoder().encodeToString(b)

    /** Accepts base64url or standard alphabet, padded or not. */
    fun decode(s: String): ByteArray {
        val t = s.trim().trimEnd('=').replace('+', '-').replace('/', '_')
        return Base64.getUrlDecoder().decode(t)
    }
}

// ── Binary envelope: "JDB1" · u32 BE header length · UTF-8 JSON header · payload ──

object BinaryFrame {
    private val MAGIC = byteArrayOf(0x4a, 0x44, 0x42, 0x31)

    fun encode(header: JsonObject, payload: ByteArray, offset: Int = 0, length: Int = payload.size): ByteArray {
        val h = header.toString().toByteArray(Charsets.UTF_8)
        val total = 8 + h.size + length
        if (total > Wire.MAX_MESSAGE_BYTES) throw IllegalArgumentException("binary frame $total bytes exceeds ${Wire.MAX_MESSAGE_BYTES}")
        val b = ByteBuffer.allocate(total).order(ByteOrder.BIG_ENDIAN)
        b.put(MAGIC)
        b.putInt(h.size)
        b.put(h)
        b.put(payload, offset, length)
        return b.array()
    }

    class Decoded(val header: JsonObject, val payload: ByteArray, val payloadOffset: Int) {
        val payloadSize: Int get() = payload.size - payloadOffset
        fun payloadBytes(): ByteArray = payload.copyOfRange(payloadOffset, payload.size)
    }

    fun decode(b: ByteArray): Decoded? {
        if (b.size < 8) return null
        for (i in 0 until 4) if (b[i] != MAGIC[i]) return null
        val n = ByteBuffer.wrap(b, 4, 4).order(ByteOrder.BIG_ENDIAN).int.toLong() and 0xffffffffL
        if (8 + n > b.size) return null
        val header = parseJsonObject(String(b, 8, n.toInt(), Charsets.UTF_8)) ?: return null
        return Decoded(header, b, 8 + n.toInt())
    }
}

// ── Pairing ─────────────────────────────────────────────────────────────

data class PairingOffer(
    val serverId: String,
    val daemonPublicKeyB64: String,
    val relayEndpoint: String,
    val relayUseTls: Boolean?,
    val pk: String,
    val expiresAt: Long,
    val hostName: String?,
) {
    companion object {
        /** `jagentdesk://device-pair#<base64url(JSON)>`. */
        fun parseLink(link: String): PairingOffer {
            val t = link.trim()
            val idx = t.indexOf('#')
            if (!t.startsWith(Wire.PAIRING_LINK_PREFIX) || idx < 0) throw IllegalArgumentException("Not a JAgentDesk device pairing link")
            val raw = try {
                String(B64.decode(t.substring(idx + 1)), Charsets.UTF_8)
            } catch (e: Exception) {
                throw IllegalArgumentException("The pairing link is damaged")
            }
            val o = parseJsonObject(raw) ?: throw IllegalArgumentException("The pairing link is damaged")
            if (o.long("v") != 1L) throw IllegalArgumentException("This pairing link needs a newer device agent")
            val relay = o.obj("relay") ?: throw IllegalArgumentException("The pairing link has no relay")
            return PairingOffer(
                serverId = o.str("serverId") ?: throw IllegalArgumentException("The pairing link has no host id"),
                daemonPublicKeyB64 = o.str("daemonPublicKeyB64") ?: throw IllegalArgumentException("The pairing link has no host key"),
                relayEndpoint = relay.str("endpoint") ?: throw IllegalArgumentException("The pairing link has no relay"),
                relayUseTls = relay.bool("useTls"),
                pk = o.str("pk") ?: throw IllegalArgumentException("The pairing link has no offer key"),
                expiresAt = o.long("expiresAt") ?: 0,
                hostName = o.str("hostName"),
            )
        }

        fun encodeLink(o: PairingOffer): String {
            val json = buildJsonObject {
                put("v", 1)
                put("serverId", o.serverId)
                put("daemonPublicKeyB64", o.daemonPublicKeyB64)
                put("relay", buildJsonObject {
                    put("endpoint", o.relayEndpoint)
                    o.relayUseTls?.let { put("useTls", it) }
                })
                put("pk", o.pk)
                put("expiresAt", o.expiresAt)
                o.hostName?.let { put("hostName", it) }
            }
            return Wire.PAIRING_LINK_PREFIX + B64.url(json.toString().toByteArray(Charsets.UTF_8))
        }
    }
}

object SetupCode {
    /** "abcd-efgh" → "ABCDEFGH"; alphabet 0-9A-Z without I L O U. */
    fun normalize(code: String): String {
        val c = code.trim().replace("-", "").replace(" ", "").uppercase()
        if (c.length != 8) throw IllegalArgumentException("The setup code has 8 characters")
        for (ch in c) {
            val ok = (ch in '0'..'9' || ch in 'A'..'Z') && ch !in "ILOU"
            if (!ok) throw IllegalArgumentException("The setup code cannot contain \"$ch\"")
        }
        return c
    }
}

object PairingSas {
    /**
     * derivePairingSas from packages/relay/src/pairing-sas.ts:
     * HKDF-SHA256(X25519(secret, peer), salt = nonceClient‖nonceHost, info = "jagentdesk-pair-v1"‖pkClient‖pkHost)
     * → u32 BE of the first 4 bytes mod 10^6, zero-padded to 6 digits.
     */
    fun derive(secret: ByteArray, peer: String, nonceClient: String, nonceHost: String, pkClient: String, pkHost: String): String {
        fun dec(s: String): ByteArray {
            val b = try {
                B64.decode(s)
            } catch (e: Exception) {
                throw IllegalArgumentException("pairing_bad_key")
            }
            if (b.size != 32) throw IllegalArgumentException("pairing_bad_key")
            return b
        }
        val shared = x25519(secret, dec(peer))
        val salt = dec(nonceClient) + dec(nonceHost)
        val info = "jagentdesk-pair-v1".toByteArray(Charsets.UTF_8) + dec(pkClient) + dec(pkHost)
        val prk = hmacSha256(salt, shared)
        val okm = hmacSha256(prk, info, byteArrayOf(0x01)) // first 32 bytes of the expansion
        val n = ByteBuffer.wrap(okm, 0, 4).order(ByteOrder.BIG_ENDIAN).int.toLong() and 0xffffffffL
        return String.format("%06d", n % 1_000_000)
    }
}

/** The relay address from a pairing offer or the owner's setting: bare host or host:port. */
data class RelayEndpoint(val endpoint: String, val useTls: Boolean) {
    private fun split(): Pair<String, Int> {
        val s = endpoint.trim()
        if (s.isEmpty()) throw IllegalArgumentException("relay endpoint is required")
        if (s.contains("://")) throw IllegalArgumentException("relay endpoint must be host or host:port, got \"$endpoint\"")
        if (s.startsWith("[")) {
            val close = s.indexOf(']')
            val host = s.substring(1, close)
            val port = s.substring(close + 1).removePrefix(":").toIntOrNull() ?: 443
            return host to port
        }
        val colon = s.lastIndexOf(':')
        if (colon > 0 && s.indexOf(':') == colon) {
            val port = s.substring(colon + 1).toIntOrNull()
            if (port == null || port <= 0 || port > 65535) throw IllegalArgumentException("invalid relay port in \"$endpoint\"")
            return s.substring(0, colon) to port
        }
        return s to 443
    }

    private fun hostPort(): String {
        val (h, p) = split()
        return (if (h.contains(':')) "[$h]" else h) + ":" + p
    }

    /** buildRelayWebSocketUrl in packages/protocol/src/daemon-endpoints.ts, plus the device's connectionId. */
    fun webSocketUrl(serverId: String, role: String, connectionId: String?): String {
        val q = StringBuilder()
        q.append("serverId=").append(java.net.URLEncoder.encode(serverId, "UTF-8"))
        q.append("&role=").append(role).append("&v=2")
        if (connectionId != null) q.append("&connectionId=").append(java.net.URLEncoder.encode(connectionId, "UTF-8"))
        return (if (useTls) "wss" else "ws") + "://" + hostPort() + "/ws?" + q
    }

    fun httpBase(): String = (if (useTls) "https" else "http") + "://" + hostPort()

    companion object {
        /** The hosted relay (docs/relay.md); setup codes resolve there unless the owner changes it. */
        const val DEFAULT = "desk-relay.jagents.workers.dev"

        /** The owner's relay setting: "host[:port]" (TLS), "https://host[:port]" or "http://host[:port]" (local relays). */
        fun parseOwnerSetting(v: String?): RelayEndpoint {
            val s = v?.trim()?.trimEnd('/') ?: ""
            return when {
                s.isEmpty() -> RelayEndpoint(DEFAULT, true)
                s.startsWith("http://") -> RelayEndpoint(s.removePrefix("http://"), false)
                s.startsWith("https://") -> RelayEndpoint(s.removePrefix("https://"), true)
                else -> RelayEndpoint(s, true)
            }
        }
    }
}

fun JsonElement?.asObject(): JsonObject? = this as? JsonObject
fun JsonElement.content(): String? = (this as? JsonPrimitive)?.contentOrNull
