// device.shell.* on Android: `sh -c` through ProcessBuilder as the app's own Linux user, so a
// command reaches only what the app may reach (its sandbox and the folders the owner allowed).
// No pty (Android gives apps none without native code): stdin is a pipe, `pty` requests run
// without a terminal and resize answers bad_request, like the Go agent's pipe mode.
package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.OutputStream
import java.util.concurrent.ConcurrentHashMap

class ShellManager(private val scope: CoroutineScope, private val retained: Int = Wire.SHELL_OUTPUT_RETAINED_BYTES) {
    class Shell(val id: String, val command: String, val startedAtMs: Long, val process: Process, val stdin: OutputStream, val pid: Int) {
        val lock = Any()
        var buf = ByteArray(0)
        var first = 0L
        var total = 0L
        var running = true
        var exitCode: Int? = null
        var signal: String? = null
        var killedWith: String? = null
        var endedAtMs = 0L
        val done = CompletableDeferred<Unit>()
    }

    private val shells = ConcurrentHashMap<String, Shell>()

    @Volatile
    private var sink: Sink? = null

    fun setSink(s: Sink?) {
        sink = s
    }

    private fun shellBinary(): String = if (File("/system/bin/sh").exists()) "/system/bin/sh" else "/bin/sh"

    fun start(id: String, command: String, cwd: String?, env: Map<String, String>?): Int {
        gc()
        if (shells.containsKey(id)) wireError(ErrorCode.EXISTS, "shell $id already exists")
        val pb = ProcessBuilder(shellBinary(), "-c", command).redirectErrorStream(true)
        if (cwd != null) {
            val d = File(cwd)
            if (!d.isDirectory) wireError(ErrorCode.NOT_FOUND, "cwd does not exist")
            pb.directory(d)
        }
        env?.let { pb.environment().putAll(it) }
        val p = try {
            pb.start()
        } catch (e: Exception) {
            throw WireException(ErrorCode.IO_ERROR, "start: ${e.message}")
        }
        val s = Shell(id, command, System.currentTimeMillis(), p, p.outputStream, pidOf(p))
        shells[id] = s
        scope.launch(Dispatchers.IO) { pump(s) }
        return s.pid
    }

    private suspend fun pump(s: Shell) {
        val buf = ByteArray(64 * 1024)
        val input = s.process.inputStream
        while (true) {
            val n = try {
                input.read(buf)
            } catch (e: Exception) {
                -1
            }
            if (n < 0) break
            if (n == 0) continue
            val off: Long
            synchronized(s.lock) {
                off = s.total
                val merged = s.buf + buf.copyOf(n)
                s.total += n
                val over = merged.size - retained
                if (over > 0) {
                    s.buf = merged.copyOfRange(over, merged.size)
                    s.first += over
                } else {
                    s.buf = merged
                }
            }
            try {
                sink?.sendBinary(jsonOf("type" to "device.shell.output", "shellId" to s.id, "offset" to off), buf, 0, n)
            } catch (_: Exception) {
                // Offline: the daemon catches up with device.shell.read after it reconnects.
            }
        }
        val code = try {
            s.process.waitFor()
        } catch (e: InterruptedException) {
            -1
        }
        val total: Long
        synchronized(s.lock) {
            s.running = false
            if (s.killedWith != null && code != 0) {
                s.signal = s.killedWith
                s.exitCode = null
            } else {
                s.exitCode = code
            }
            s.endedAtMs = System.currentTimeMillis()
            total = s.total
        }
        s.done.complete(Unit)
        try {
            sink?.sendJson(jsonOf("type" to "device.shell.exited", "shellId" to s.id, "exitCode" to s.exitCode, "signal" to s.signal, "outputBytes" to total))
        } catch (_: Exception) {
        }
    }

    private fun get(id: String): Shell = shells[id] ?: wireError(ErrorCode.NOT_FOUND, "no shell $id")

    fun input(id: String, data: String) {
        val s = get(id)
        try {
            s.stdin.write(data.toByteArray(Charsets.UTF_8))
            s.stdin.flush()
        } catch (e: Exception) {
            throw WireException(ErrorCode.IO_ERROR, e.message ?: "write failed")
        }
    }

    fun resize(id: String) {
        get(id)
        wireError(ErrorCode.BAD_REQUEST, "shell has no terminal")
    }

    /** SIGTERM and SIGINT ask the process to end; SIGKILL forces it. */
    fun kill(id: String, signal: String) {
        val s = get(id)
        synchronized(s.lock) {
            if (!s.running) return
            s.killedWith = signal
        }
        if (signal == "SIGKILL") s.process.destroyForcibly() else s.process.destroy()
    }

    class ReadResult(val offset: Long, val totalBytes: Long, val firstRetained: Long, val running: Boolean, val exitCode: Int?, val data: ByteArray)

    fun read(id: String, offset: Long, limit: Int): ReadResult {
        val s = get(id)
        synchronized(s.lock) {
            var start = maxOf(offset, s.first)
            if (start > s.total) start = s.total
            val from = (start - s.first).toInt()
            val to = minOf(s.buf.size, from + limit)
            return ReadResult(start, s.total, s.first, s.running, s.exitCode, s.buf.copyOfRange(from, to))
        }
    }

    fun list(): List<JsonObject> {
        gc()
        return shells.values.sortedBy { it.startedAtMs }.map { s ->
            synchronized(s.lock) {
                jsonOf(
                    "shellId" to s.id, "command" to s.command, "running" to s.running, "exitCode" to s.exitCode,
                    "outputBytes" to s.total, "startedAtMs" to s.startedAtMs,
                )
            }
        }
    }

    suspend fun waitFor(id: String) = get(id).done.await()

    fun killAll() {
        for (s in shells.values) if (s.running) s.process.destroy()
    }

    private fun gc() {
        val cutoff = System.currentTimeMillis() - 24L * 3600 * 1000
        shells.entries.removeIf { (_, s) -> synchronized(s.lock) { !s.running && s.endedAtMs < cutoff } }
    }

    companion object {
        /** java.lang.Process has no pid() before Java 9 / on Android: read the implementation's field. */
        fun pidOf(p: Process): Int {
            try {
                val m = p.javaClass.getMethod("pid")
                return (m.invoke(p) as Number).toInt()
            } catch (_: Exception) {
            }
            for (name in listOf("pid", "id")) {
                try {
                    val f = p.javaClass.getDeclaredField(name)
                    f.isAccessible = true
                    return (f.get(p) as Number).toInt()
                } catch (_: Exception) {
                }
            }
            return 0
        }
    }
}
