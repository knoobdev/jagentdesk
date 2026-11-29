// Byte-exact Kotlin port of packages/relay/src/noise (Noise_NK_25519_ChaChaPoly_SHA256, Noise rev 34)
// and packages/relay/src/protected-records.ts, mirroring the Go device agent's internal/noise.
// The device agent is the initiator; the responder exists for tests (the in-process daemon).
package dev.jagentdesk.deviceagent.core.noise

import org.bouncycastle.crypto.modes.ChaCha20Poly1305
import org.bouncycastle.crypto.params.AEADParameters
import org.bouncycastle.crypto.params.KeyParameter
import org.bouncycastle.math.ec.rfc7748.X25519
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class NoiseProtocolException(message: String) : Exception("noise: $message")

private fun fail(message: String): Nothing = throw NoiseProtocolException(message)

const val PROTOCOL_NAME = "Noise_NK_25519_ChaChaPoly_SHA256"
const val DH_BYTES = 32
const val TAG_BYTES = 16
const val MAX_MESSAGE_BYTES = 65535
private const val HASH_LEN = 32

private val random = SecureRandom()

class KeyPair private constructor(val publicKey: ByteArray, val secretKey: ByteArray) {
    companion object {
        fun generate(): KeyPair {
            val secret = ByteArray(32)
            random.nextBytes(secret)
            return fromSecret(secret)
        }

        fun fromSecret(secret: ByteArray): KeyPair {
            if (secret.size != 32) fail("secret key must be 32 bytes")
            val pub = ByteArray(32)
            X25519.scalarMultBase(secret, 0, pub, 0)
            return KeyPair(pub, secret.copyOf())
        }
    }

    fun wipe() = secretKey.fill(0)
}

/** X25519(secret, public); rejects the all-zero output like isAllZero in the TS port. */
fun x25519(secret: ByteArray, public: ByteArray): ByteArray {
    if (public.size != 32) fail("invalid DH public key")
    val out = ByteArray(32)
    if (!X25519.calculateAgreement(secret, 0, public, 0, out, 0)) fail("invalid DH public key")
    return out
}

fun sha256(vararg parts: ByteArray): ByteArray {
    val d = MessageDigest.getInstance("SHA-256")
    for (p in parts) d.update(p)
    return d.digest()
}

fun hmacSha256(key: ByteArray, vararg data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    // An empty key is legal in HMAC but SecretKeySpec refuses it; HMAC pads keys with zeros anyway.
    mac.init(SecretKeySpec(if (key.isEmpty()) ByteArray(1) else key, "HmacSHA256"))
    for (d in data) mac.update(d)
    return mac.doFinal()
}

/** Noise §5.1 for ChaChaPoly; nonce = 4 zero bytes || u64 LE n. */
class CipherState internal constructor() {
    private var k: ByteArray? = null
    private var n: Long = 0 // treated as unsigned; -1 (0xFFFF…) is the reserved maximum
    private var cleared = false

    internal fun initializeKey(key: ByteArray?) {
        k = key?.copyOf()
        n = 0
    }

    fun hasKey(): Boolean = k != null

    private fun nonce(): ByteArray {
        val b = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
        b.putInt(0)
        b.putLong(n)
        return b.array()
    }

    private fun aead(encrypt: Boolean, ad: ByteArray?, input: ByteArray): ByteArray {
        val c = ChaCha20Poly1305()
        c.init(encrypt, AEADParameters(KeyParameter(k), TAG_BYTES * 8, nonce(), ad ?: ByteArray(0)))
        val out = ByteArray(c.getOutputSize(input.size))
        var len = c.processBytes(input, 0, input.size, out, 0)
        len += c.doFinal(out, len)
        return if (len == out.size) out else out.copyOf(len)
    }

    fun encryptWithAd(ad: ByteArray?, plaintext: ByteArray): ByteArray {
        if (cleared) fail("nonce exhausted")
        if (k == null) return plaintext.copyOf()
        if (n == -1L) fail("nonce exhausted")
        val out = aead(true, ad, plaintext)
        n++
        return out
    }

    fun decryptWithAd(ad: ByteArray?, ciphertext: ByteArray): ByteArray {
        if (cleared) fail("nonce exhausted")
        if (k == null) return ciphertext.copyOf()
        if (n == -1L) fail("nonce exhausted")
        val out = try {
            aead(false, ad, ciphertext)
        } catch (e: Exception) {
            fail("authentication failed")
        }
        // Only a successful authentication advances the receive counter.
        n++
        return out
    }

    fun clear() {
        k?.fill(0)
        k = null
        n = -1
        cleared = true
    }
}

private class SymmetricState(protocolName: String) {
    val cipher = CipherState()
    var ck: ByteArray
    var h: ByteArray

    init {
        val name = protocolName.toByteArray(Charsets.UTF_8)
        h = if (name.size <= HASH_LEN) name.copyOf(HASH_LEN) else sha256(name)
        ck = h.copyOf()
    }

    fun hkdf2(chainKey: ByteArray, ikm: ByteArray): Pair<ByteArray, ByteArray> {
        val temp = hmacSha256(chainKey, ikm)
        val o1 = hmacSha256(temp, byteArrayOf(0x01))
        val o2 = hmacSha256(temp, o1, byteArrayOf(0x02))
        return o1 to o2
    }

    fun mixKey(ikm: ByteArray) {
        val (newCk, k) = hkdf2(ck, ikm)
        ck = newCk
        cipher.initializeKey(k)
    }

    fun mixHash(data: ByteArray) {
        h = sha256(h, data)
    }

    fun encryptAndHash(p: ByteArray): ByteArray {
        val c = cipher.encryptWithAd(h, p)
        mixHash(c)
        return c
    }

    fun decryptAndHash(c: ByteArray): ByteArray {
        val p = cipher.decryptWithAd(h, c)
        mixHash(c)
        return p
    }

    fun split(): Pair<CipherState, CipherState> {
        val (k1, k2) = hkdf2(ck, ByteArray(0))
        val c1 = CipherState().also { it.initializeKey(k1) }
        val c2 = CipherState().also { it.initializeKey(k2) }
        ck.fill(0)
        cipher.clear()
        return c1 to c2
    }
}

private enum class Token { E, ES, EE }

private val NK_MESSAGES = listOf(listOf(Token.E, Token.ES), listOf(Token.E, Token.EE))

/** One side of an NK handshake. */
class Handshake private constructor(
    private val initiator: Boolean,
    private val s: KeyPair?,
    private var e: KeyPair?,
    private var rs: ByteArray?,
    prologue: ByteArray,
) {
    private val sym = SymmetricState(PROTOCOL_NAME)
    private var re: ByteArray? = null
    private var index = 0
    private var finished = false

    init {
        sym.mixHash(prologue)
        sym.mixHash(if (initiator) rs!! else s!!.publicKey)
    }

    companion object {
        /** The client side. [ephemeral] is for test vectors only. */
        fun initiator(remoteStatic: ByteArray, prologue: ByteArray, ephemeral: KeyPair? = null): Handshake {
            if (remoteStatic.size != DH_BYTES) fail("remote static key must be 32 bytes")
            return Handshake(true, null, ephemeral, remoteStatic.copyOf(), prologue)
        }

        /** The daemon side (tests). */
        fun responder(localStatic: KeyPair, prologue: ByteArray, ephemeral: KeyPair? = null): Handshake =
            Handshake(false, localStatic, ephemeral, null, prologue)
    }

    val isComplete: Boolean get() = index >= NK_MESSAGES.size

    fun handshakeHash(): ByteArray = sym.h.copyOf()

    private fun nextTokens(writerIsInitiator: Boolean): List<Token> {
        if (isComplete || finished) fail("handshake complete")
        if ((index % 2 == 0) != writerIsInitiator) fail("handshake message out of turn")
        return NK_MESSAGES[index]
    }

    private fun mixDh(local: KeyPair?, remote: ByteArray?) {
        if (local == null || remote == null) fail("missing DH key")
        val shared = x25519(local.secretKey, remote)
        sym.mixKey(shared)
        shared.fill(0)
    }

    private fun esPair(): Pair<KeyPair?, ByteArray?> = if (initiator) e to rs else s to re

    fun writeMessage(payload: ByteArray): ByteArray {
        val tokens = nextTokens(initiator)
        val out = java.io.ByteArrayOutputStream()
        for (t in tokens) when (t) {
            Token.E -> {
                val eph = e ?: KeyPair.generate().also { e = it }
                out.write(eph.publicKey)
                sym.mixHash(eph.publicKey)
            }
            Token.ES -> esPair().let { (l, r) -> mixDh(l, r) }
            Token.EE -> mixDh(e, re)
        }
        out.write(sym.encryptAndHash(payload))
        val bytes = out.toByteArray()
        if (bytes.size > MAX_MESSAGE_BYTES) fail("handshake message too large")
        index++
        return bytes
    }

    fun readMessage(message: ByteArray): ByteArray {
        if (message.size > MAX_MESSAGE_BYTES) fail("handshake message too large")
        val tokens = nextTokens(!initiator)
        var off = 0
        for (t in tokens) when (t) {
            Token.E -> {
                if (message.size < off + DH_BYTES) fail("handshake message truncated")
                val r = message.copyOfRange(off, off + DH_BYTES)
                re = r
                off += DH_BYTES
                sym.mixHash(r)
            }
            Token.ES -> esPair().let { (l, r) -> mixDh(l, r) }
            Token.EE -> mixDh(e, re)
        }
        val p = sym.decryptAndHash(message.copyOfRange(off, message.size))
        index++
        return p
    }

    /** (send, receive) oriented for this side. */
    fun split(): Pair<CipherState, CipherState> {
        if (!isComplete) fail("handshake incomplete")
        if (finished) fail("handshake already split")
        finished = true
        val (c1, c2) = sym.split()
        e?.wipe()
        e = null
        return if (initiator) c1 to c2 else c2 to c1
    }
}

// ---------------------------------------------------------------------------
// Protected records (protected-records.ts)
//
//   chunk plaintext = kind(1) || flags(1) || totalLength(u32 BE) || data
//   wire record     = for each chunk: ciphertextLength(u16 BE) || ciphertext
// ---------------------------------------------------------------------------

enum class FrameKind(val code: Int) { TEXT(0x00), BINARY(0x01) }

object ProtectedRecords {
    private const val FLAG_FIRST = 0x01
    private const val FLAG_FINAL = 0x02
    private const val HEADER_BYTES = 6
    private const val LENGTH_PREFIX_BYTES = 2
    const val MAX_CHUNK_DATA_BYTES = MAX_MESSAGE_BYTES - TAG_BYTES - HEADER_BYTES
    private const val CHUNK_OVERHEAD_BYTES = LENGTH_PREFIX_BYTES + HEADER_BYTES + TAG_BYTES

    fun chunkCount(frameBytes: Int): Int =
        if (frameBytes <= 0) 1 else (frameBytes + MAX_CHUNK_DATA_BYTES - 1) / MAX_CHUNK_DATA_BYTES

    fun recordByteLength(frameBytes: Int): Int = frameBytes + chunkCount(frameBytes) * CHUNK_OVERHEAD_BYTES

    fun encode(kind: FrameKind, frame: ByteArray, sender: CipherState): ByteArray {
        val chunks = chunkCount(frame.size)
        val out = ByteBuffer.allocate(recordByteLength(frame.size)).order(ByteOrder.BIG_ENDIAN)
        for (i in 0 until chunks) {
            val start = i * MAX_CHUNK_DATA_BYTES
            val end = minOf(frame.size, start + MAX_CHUNK_DATA_BYTES)
            val pt = ByteBuffer.allocate(HEADER_BYTES + end - start).order(ByteOrder.BIG_ENDIAN)
            pt.put(kind.code.toByte())
            var flags = 0
            if (i == 0) flags = flags or FLAG_FIRST
            if (i == chunks - 1) flags = flags or FLAG_FINAL
            pt.put(flags.toByte())
            pt.putInt(frame.size)
            pt.put(frame, start, end - start)
            val ct = sender.encryptWithAd(null, pt.array())
            out.putShort(ct.size.toShort())
            out.put(ct)
        }
        return out.array()
    }

    /** Authenticates and reassembles one wire record; any violation is fatal. */
    fun decode(record: ByteArray, receiver: CipherState): Pair<FrameKind, ByteArray> {
        var off = 0
        var started = false
        var kind = FrameKind.TEXT
        var total = 0
        var expected = 0
        var frame = ByteArray(0)
        var filled = 0
        var index = 0
        while (off < record.size) {
            if (started && index >= expected) fail("unexpected chunk after final")
            if (record.size - off < LENGTH_PREFIX_BYTES) fail("record truncated")
            val ctLen = ((record[off].toInt() and 0xff) shl 8) or (record[off + 1].toInt() and 0xff)
            val start = off + LENGTH_PREFIX_BYTES
            if (ctLen < TAG_BYTES + HEADER_BYTES || ctLen > MAX_MESSAGE_BYTES) fail("invalid chunk length")
            if (record.size - start < ctLen) fail("record truncated")
            val pt = receiver.decryptWithAd(null, record.copyOfRange(start, start + ctLen))
            off = start + ctLen
            val flags = pt[1].toInt() and 0xff
            if (flags and (FLAG_FIRST or FLAG_FINAL).inv() != 0) fail("reserved flag set")
            val ck = when (pt[0].toInt()) {
                0x00 -> FrameKind.TEXT
                0x01 -> FrameKind.BINARY
                else -> fail("invalid frame kind")
            }
            val ctotalLong = ByteBuffer.wrap(pt, 2, 4).order(ByteOrder.BIG_ENDIAN).int.toLong() and 0xffffffffL
            if (ctotalLong > Int.MAX_VALUE - 1_000_000) fail("frame too large")
            val ctotal = ctotalLong.toInt()
            val dataLen = pt.size - HEADER_BYTES
            val isFirst = flags and FLAG_FIRST != 0
            val isFinal = flags and FLAG_FINAL != 0
            if (!started) {
                if (!isFirst) fail("record does not start with FIRST")
                if (recordByteLength(ctotal) != record.size) fail("record length mismatch")
                started = true
                kind = ck
                total = ctotal
                expected = chunkCount(ctotal)
                frame = ByteArray(total)
            } else {
                if (isFirst) fail("FIRST repeated inside record")
                if (ck != kind) fail("frame kind changed inside record")
                if (ctotal != total) fail("frame length changed inside record")
            }
            val last = index == expected - 1
            if (isFinal != last) fail("FINAL flag mismatch")
            val want = if (last) total - index * MAX_CHUNK_DATA_BYTES else MAX_CHUNK_DATA_BYTES
            if (dataLen != want) fail("chunk size mismatch")
            System.arraycopy(pt, HEADER_BYTES, frame, filled, dataLen)
            filled += dataLen
            index++
        }
        if (!started) fail("empty record")
        if (index != expected || filled != total) fail("record incomplete")
        return kind to frame
    }
}

/** The 2-byte negotiated parameter payload carried in msg1/msg2. */
data class NoiseParams(val binaryCiphertext: Boolean) {
    fun encode(): ByteArray = byteArrayOf(0x01, if (binaryCiphertext) 0x01 else 0x00)

    companion object {
        fun decode(b: ByteArray): NoiseParams {
            if (b.size != 2) fail("invalid parameter payload")
            if (b[0].toInt() != 0x01) fail("unsupported parameter version")
            if (b[1].toInt() and 0x01.inv() != 0) fail("reserved parameter flag set")
            return NoiseParams(b[1].toInt() and 0x01 != 0)
        }
    }
}
