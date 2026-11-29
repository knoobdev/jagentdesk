package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.noise.FrameKind
import dev.jagentdesk.deviceagent.core.noise.Handshake
import dev.jagentdesk.deviceagent.core.noise.KeyPair
import dev.jagentdesk.deviceagent.core.noise.NoiseParams
import dev.jagentdesk.deviceagent.core.noise.NoiseProtocolException
import dev.jagentdesk.deviceagent.core.noise.ProtectedRecords
import dev.jagentdesk.deviceagent.core.wire.Wire
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

fun hex(s: String): ByteArray = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }

class NoiseTest {
    /**
     * The vectors packages/relay/src/noise/fixtures/nk-25519-chachapoly-sha256.json checks (and the Go
     * agent's noise_test.go), so the Kotlin, Go and TypeScript handshakes are byte-identical.
     */
    @Test
    fun vectorsMatchTheRelayFixture() {
        val raw = javaClass.classLoader.getResource("nk-25519-chachapoly-sha256.json")!!.readText()
        val vectors = Wire.json.parseToJsonElement(raw).jsonObject["vectors"]!!.jsonArray
        assertEquals(2, vectors.size)
        for (v in vectors.map { it.jsonObject }) {
            fun s(k: String) = v[k]!!.jsonPrimitive.content
            val respStatic = KeyPair.fromSecret(hex(s("resp_static")))
            assertEquals(s("init_remote_static"), respStatic.publicKey.hex())
            val ini = Handshake.initiator(hex(s("init_remote_static")), hex(s("init_prologue")), KeyPair.fromSecret(hex(s("init_ephemeral"))))
            val resp = Handshake.responder(respStatic, hex(s("resp_prologue")), KeyPair.fromSecret(hex(s("resp_ephemeral"))))
            val msgs = v["messages"]!!.jsonArray.map { it.jsonObject }
            fun m(i: Int, k: String) = (msgs[i] as JsonObject)[k]!!.jsonPrimitive.content
            val msg1 = ini.writeMessage(hex(m(0, "payload")))
            assertEquals(m(0, "ciphertext"), msg1.hex())
            assertEquals(m(0, "payload"), resp.readMessage(msg1).hex())
            val msg2 = resp.writeMessage(hex(m(1, "payload")))
            assertEquals(m(1, "ciphertext"), msg2.hex())
            assertEquals(m(1, "payload"), ini.readMessage(msg2).hex())
            v["handshake_hash"]?.let { assertEquals(it.jsonPrimitive.content, ini.handshakeHash().hex()) }
            val (iSend, iRecv) = ini.split()
            val (rSend, rRecv) = resp.split()
            // Transport messages alternate initiator → responder → initiator…
            for (i in 2 until msgs.size) {
                val (send, recv) = if (i % 2 == 0) iSend to rRecv else rSend to iRecv
                val ct = send.encryptWithAd(ByteArray(0), hex(m(i, "payload")))
                assertEquals("message $i", m(i, "ciphertext"), ct.hex())
                assertEquals(m(i, "payload"), recv.decryptWithAd(ByteArray(0), ct).hex())
            }
        }
    }

    @Test
    fun protectedRecordsRoundTripAndRejectTampering() {
        val daemon = KeyPair.generate()
        val ini = Handshake.initiator(daemon.publicKey, "p".toByteArray())
        val resp = Handshake.responder(daemon, "p".toByteArray())
        resp.readMessage(ini.writeMessage(NoiseParams(true).encode()))
        ini.readMessage(resp.writeMessage(NoiseParams(true).encode()))
        val (send, _) = ini.split()
        val (_, recv) = resp.split()
        for (size in listOf(0, 1, 65_000, ProtectedRecords.MAX_CHUNK_DATA_BYTES, ProtectedRecords.MAX_CHUNK_DATA_BYTES + 1, 1_200_000)) {
            val frame = ByteArray(size) { (it * 7).toByte() }
            val rec = ProtectedRecords.encode(FrameKind.BINARY, frame, send)
            assertEquals(ProtectedRecords.recordByteLength(size), rec.size)
            val (kind, back) = ProtectedRecords.decode(rec, recv)
            assertEquals(FrameKind.BINARY, kind)
            assertArrayEquals(frame, back)
        }
        val rec = ProtectedRecords.encode(FrameKind.TEXT, "hello".toByteArray(), send)
        rec[rec.size - 1] = (rec[rec.size - 1].toInt() xor 1).toByte()
        try {
            ProtectedRecords.decode(rec, recv)
            fail("tampered record accepted")
        } catch (e: NoiseProtocolException) {
            assertTrue(e.message!!.contains("authentication failed"))
        }
    }

    @Test
    fun paramsRejectReservedBits() {
        assertEquals(NoiseParams(true), NoiseParams.decode(byteArrayOf(1, 1)))
        try {
            NoiseParams.decode(byteArrayOf(1, 3))
            fail("reserved flag accepted")
        } catch (_: NoiseProtocolException) {
        }
    }
}
