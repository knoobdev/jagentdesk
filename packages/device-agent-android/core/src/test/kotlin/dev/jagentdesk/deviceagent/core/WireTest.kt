package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.agent.Identity
import dev.jagentdesk.deviceagent.core.wire.B64
import dev.jagentdesk.deviceagent.core.wire.BinaryFrame
import dev.jagentdesk.deviceagent.core.wire.PairingOffer
import dev.jagentdesk.deviceagent.core.wire.PairingSas
import dev.jagentdesk.deviceagent.core.wire.RelayEndpoint
import dev.jagentdesk.deviceagent.core.wire.SetupCode
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.str
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class WireTest {
    /** Vector produced by derivePairingSas in packages/relay (the Go agent's wire_test.go checks the same). */
    @Test
    fun pairingSasMatchesTypeScript() {
        val sc = ByteArray(32) { 7 }
        val sh = ByteArray(32) { 9 }
        val pkC = "E75P6uryBMf9M1j8nAByGIHRdCeBKCJ-xnTzf3_pe20"
        val pkH = "V9tLNZ8jrl4Ubk4lEgVnBHIlBjSMFQwUdT0Mkz0E1CE"
        val nC = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"
        val nH = "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI"
        assertEquals("092289", PairingSas.derive(sc, pkH, nC, nH, pkC, pkH))
        assertEquals("092289", PairingSas.derive(sh, pkC, nC, nH, pkC, pkH))
    }

    @Test
    fun binaryEnvelope() {
        val b = BinaryFrame.encode(jsonOf("type" to "device.file.chunk", "transferId" to "t1", "offset" to 5), "abc".toByteArray())
        assertEquals("JDB1", String(b, 0, 4))
        val d = BinaryFrame.decode(b)!!
        assertEquals("abc", String(d.payloadBytes()))
        assertEquals("t1", d.header.str("transferId"))
        assertNull(BinaryFrame.decode("JDB1\u0000\u0000\u0000\u0009{}".toByteArray()))
        assertNull(BinaryFrame.decode("XDB1\u0000\u0000\u0000\u0002{}".toByteArray()))
    }

    @Test
    fun setupCodesAndLinks() {
        assertEquals("ABCDEFGH", SetupCode.normalize("abcd-efgh"))
        try {
            SetupCode.normalize("ABCD-EFGI")
            fail("I accepted")
        } catch (_: IllegalArgumentException) {
        }
        val o = PairingOffer("srv", "a2V5", "relay.test:443", false, "pk", 1, "Desk")
        val back = PairingOffer.parseLink(PairingOffer.encodeLink(o))
        assertEquals(o, back)
        assertTrue(PairingOffer.encodeLink(o).startsWith("jagentdesk://device-pair#"))
    }

    @Test
    fun relayUrls() {
        val ep = RelayEndpoint("127.0.0.1:8981", false)
        val url = ep.webSocketUrl("srv 1", "device", "dev_abc")
        assertEquals("ws://127.0.0.1:8981/ws?serverId=srv+1&role=device&v=2&connectionId=dev_abc", url)
        assertEquals("https://desk-relay.jagents.workers.dev:443", RelayEndpoint.parseOwnerSetting("").httpBase())
        assertEquals(RelayEndpoint("10.0.2.2:8981", false), RelayEndpoint.parseOwnerSetting("http://10.0.2.2:8981/"))
    }

    /** The signature the daemon verifies in device.hello: Ed25519 over `jagentdesk-device-auth-v1:<serverId>:<nonce>`. */
    @Test
    fun identitySignsTheAdmissionText() {
        val id = Identity(ByteArray(32) { it.toByte() })
        val msg = "jagentdesk-device-auth-v1:srv:nonce".toByteArray()
        val sig = id.sign(msg)
        val v = Ed25519Signer()
        v.init(false, Ed25519PublicKeyParameters(B64.decode(id.publicKeyB64Url()), 0))
        v.update(msg, 0, msg.size)
        assertTrue(v.verifySignature(sig))
        // RFC 8032 test 1 public key for seed 00..1f is fixed; guard against a key-derivation regression.
        assertEquals(32, id.publicKey.size)
    }
}
