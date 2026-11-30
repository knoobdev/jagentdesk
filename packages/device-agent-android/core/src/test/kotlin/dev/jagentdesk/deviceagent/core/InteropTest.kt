package dev.jagentdesk.deviceagent.core

import dev.jagentdesk.deviceagent.core.relay.OkHttpTransport
import dev.jagentdesk.deviceagent.core.relay.SecureChannel
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.Base64

/**
 * Runs packages/relay's openDaemonSecureChannel (built dist) on a loopback WebSocket and talks to it
 * with the Kotlin client, like the Go agent's interop test. Needs `npm run build --workspace=@jagentdesk/relay`
 * and JAGENTDESK_INTEROP_NODE=<path to node>; skipped otherwise.
 */
class InteropTest {
    @Test
    fun kotlinClientTalksToTheTypeScriptDaemon() = runBlocking {
        val node = System.getenv("JAGENTDESK_INTEROP_NODE")
        val repo = File(System.getenv("JAGENTDESK_REPO_ROOT") ?: "../../..")
        assumeTrue("set JAGENTDESK_INTEROP_NODE", !node.isNullOrBlank())
        assumeTrue("packages/relay/dist not built", File(repo, "packages/relay/dist/index.js").exists())
        val proc = ProcessBuilder(node, File(repo, "packages/device-agent-android/interop/ts-daemon-echo.mjs").absolutePath)
            .directory(repo).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            val info = parseJsonObject(proc.inputStream.bufferedReader().readLine())!!
            val port = info["port"].toString().toInt()
            val key = Base64.getDecoder().decode(info.str("daemonPublicKeyB64"))
            withTimeout(30_000) {
                val t = OkHttpTransport.connect("ws://127.0.0.1:$port/ws")
                val ch = coroutineScope { SecureChannel.openClient(this, t, key) }
                ch.sendText("""{"type":"ping","text":"Xin chào"}""")
                val m = ch.receive()
                assertEquals("""{"type":"ping","text":"Xin chào"}""", m.text())
                val big = ByteArray(1_200_000) { "jpeg"[it % 4].code.toByte() } // multi-chunk binary record
                ch.send(true, big)
                val b = ch.receive()
                assertTrue(b.binary)
                assertArrayEquals(big, b.data)
                ch.close(1000, "done")
            }
        } finally {
            proc.destroy()
        }
    }
}
