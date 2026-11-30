package dev.jagentdesk.deviceagent.core.relay

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.util.concurrent.TimeUnit

/**
 * The relay socket on OkHttp. Credentials never travel in the upgrade; everything after it is
 * the secure channel. OkHttp closes a socket whose outgoing queue passes 16 MiB, so [send] waits
 * while more than [MAX_QUEUED_BYTES] are queued.
 */
class OkHttpTransport private constructor(private val ws: WebSocketHolder) : Transport {
    private class WebSocketHolder {
        lateinit var socket: WebSocket
        val inbox = Channel<Frame>(Channel.UNLIMITED)
        val opened = CompletableDeferred<Unit>()

        @Volatile
        var closedBy: TransportClosedException? = null
    }

    companion object {
        const val MAX_QUEUED_BYTES = 4L * 1024 * 1024

        val sharedClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                // Protocol pings keep the relay's idle timer and NAT mappings fresh.
                .pingInterval(30, TimeUnit.SECONDS)
                .build()
        }

        suspend fun connect(url: String, client: OkHttpClient = sharedClient): OkHttpTransport {
            val h = WebSocketHolder()
            val listener = object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    h.opened.complete(Unit)
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    h.inbox.trySend(Frame.text(text))
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    h.inbox.trySend(Frame(true, bytes.toByteArray()))
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, null)
                    finish(TransportClosedException(code, reason))
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    finish(TransportClosedException(code, reason))
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    val detail = if (response != null) "HTTP ${response.code}: ${t.message}" else (t.message ?: t.javaClass.simpleName)
                    val e = TransportClosedException(-1, detail)
                    h.opened.completeExceptionally(e)
                    finish(e)
                }

                private fun finish(e: TransportClosedException) {
                    if (h.closedBy == null) h.closedBy = e
                    h.inbox.close(e)
                }
            }
            h.socket = client.newWebSocket(Request.Builder().url(url).build(), listener)
            try {
                withTimeout(25_000) { h.opened.await() }
            } catch (e: Exception) {
                h.socket.cancel()
                throw if (e is TransportClosedException) e else TransportClosedException(-1, "relay dial: ${e.message}")
            }
            return OkHttpTransport(h)
        }
    }

    override suspend fun receive(): Frame {
        val r = ws.inbox.receiveCatching()
        return r.getOrNull() ?: throw (ws.closedBy ?: TransportClosedException(-1, "closed"))
    }

    override suspend fun send(frame: Frame) {
        ws.closedBy?.let { throw it }
        while (ws.socket.queueSize() > MAX_QUEUED_BYTES) {
            ws.closedBy?.let { throw it }
            delay(10)
        }
        val ok = if (frame.binary) ws.socket.send(frame.data.toByteString()) else ws.socket.send(frame.text())
        if (!ok) throw ws.closedBy ?: TransportClosedException(-1, "send failed")
    }

    override fun queuedBytes(): Long = ws.socket.queueSize()

    override fun close(code: Int, reason: String) {
        // Close codes must be 1000 or 3000–4999 for close frames an application sends.
        val c = if (code == 1000 || code in 3000..4999) code else 1000
        try {
            ws.socket.close(c, reason.take(120))
        } catch (e: Exception) {
            ws.socket.cancel()
        }
        if (ws.closedBy == null) ws.closedBy = TransportClosedException(c, reason)
        ws.inbox.close(ws.closedBy)
    }
}
