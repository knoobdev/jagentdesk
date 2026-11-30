package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.B64
import dev.jagentdesk.deviceagent.core.wire.bool
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.io.File
import java.security.SecureRandom

/** The owner's settings. Only the device changes them. */
data class Settings(
    val name: String,
    /** "ask" (default) or "unattended". */
    val mode: String = "ask",
    val allowShell: Boolean = false,
    val allowFiles: Boolean = true,
    /** "Share clipboard with the host" (ADR-0076 §2); off unless the owner turns it on. */
    val allowClipboard: Boolean = false,
    /** "" = the hosted relay; "host[:port]", "https://…" or "http://…" otherwise. */
    val relay: String = "",
) {
    fun toJson() = jsonOf(
        "name" to name, "mode" to mode, "allowShell" to allowShell, "allowFiles" to allowFiles,
        "allowClipboard" to allowClipboard, "relay" to relay,
    )

    companion object {
        fun fromJson(text: String?, defaultName: String): Settings {
            val o = text?.let { parseJsonObject(it) } ?: return Settings(defaultName)
            return Settings(
                name = o.str("name")?.takeIf { it.isNotBlank() } ?: defaultName,
                mode = if (o.str("mode") == "unattended") "unattended" else "ask",
                allowShell = o.bool("allowShell") ?: false,
                allowFiles = o.bool("allowFiles") ?: true,
                allowClipboard = o.bool("allowClipboard") ?: false,
                relay = o.str("relay") ?: "",
            )
        }
    }
}

/** What the device remembers about its host after pairing. */
data class Pairing(
    val serverId: String,
    val daemonPublicKeyB64: String,
    val relayEndpoint: String,
    val relayUseTls: Boolean,
    val hostName: String?,
    val deviceId: String,
    val pairedAtMs: Long,
) {
    fun toJson() = jsonOf(
        "serverId" to serverId, "daemonPublicKeyB64" to daemonPublicKeyB64, "relayEndpoint" to relayEndpoint,
        "relayUseTls" to relayUseTls, "hostName" to hostName, "deviceId" to deviceId, "pairedAtMs" to pairedAtMs,
    )

    companion object {
        fun fromJson(text: String?): Pairing? {
            val o = text?.let { parseJsonObject(it) } ?: return null
            return Pairing(
                serverId = o.str("serverId") ?: return null,
                daemonPublicKeyB64 = o.str("daemonPublicKeyB64") ?: return null,
                relayEndpoint = o.str("relayEndpoint") ?: return null,
                relayUseTls = o.bool("relayUseTls") ?: true,
                hostName = o.str("hostName"),
                deviceId = o.str("deviceId") ?: return null,
                pairedAtMs = o.long("pairedAtMs") ?: 0,
            )
        }
    }
}

/** Pairing and identity storage. The app keeps the identity seed wrapped by the Android Keystore. */
interface StateStore {
    fun pairing(): Pairing?
    fun savePairing(p: Pairing?)

    /** The device's long-term Ed25519 seed (32 bytes), generated once. */
    fun identitySeed(): ByteArray
}

class Identity(seed: ByteArray) {
    private val key = Ed25519PrivateKeyParameters(seed, 0)
    val publicKey: ByteArray = key.generatePublicKey().encoded

    fun sign(message: ByteArray): ByteArray {
        val s = Ed25519Signer()
        s.init(true, key)
        s.update(message, 0, message.size)
        return s.generateSignature()
    }

    fun publicKeyB64Url(): String = B64.url(publicKey)

    companion object {
        fun newSeed(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }
    }
}

/** Plain-file store (0600 in an app-private folder); tests and the JVM use it directly. */
open class FileStateStore(private val dir: File) : StateStore {
    init {
        dir.mkdirs()
    }

    private val pairingFile = File(dir, "pairing.json")
    private val identityFile = File(dir, "identity.key")

    override fun pairing(): Pairing? = if (pairingFile.exists()) Pairing.fromJson(pairingFile.readText()) else null

    override fun savePairing(p: Pairing?) {
        if (p == null) {
            pairingFile.delete()
            return
        }
        writeAtomic(pairingFile, p.toJson().toString().toByteArray())
    }

    @Synchronized
    override fun identitySeed(): ByteArray {
        if (identityFile.exists()) {
            val b = readSeed(identityFile.readBytes())
            if (b != null && b.size == 32) return b
        }
        val seed = Identity.newSeed()
        writeAtomic(identityFile, writeSeed(seed))
        return seed
    }

    /** Hooks for the app to wrap the seed at rest. */
    protected open fun writeSeed(seed: ByteArray): ByteArray = seed

    protected open fun readSeed(stored: ByteArray): ByteArray? = stored

    companion object {
        fun writeAtomic(target: File, bytes: ByteArray) {
            val tmp = File(target.parentFile, ".${target.name}.tmp")
            tmp.outputStream().use { it.write(bytes); it.fd.sync() }
            tmp.setReadable(false, false)
            tmp.setReadable(true, true)
            tmp.setWritable(false, false)
            tmp.setWritable(true, true)
            if (!tmp.renameTo(target)) {
                target.delete()
                tmp.renameTo(target)
            }
        }
    }
}
