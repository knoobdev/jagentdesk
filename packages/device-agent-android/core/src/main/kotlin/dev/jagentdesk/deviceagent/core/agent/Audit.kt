package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.io.File
import java.io.RandomAccessFile

/**
 * The device's own append-only activity log (JSON lines, time in `ts_ms`). Metadata only: never
 * screenshots, typed text, file contents or shell output. One rotation to `activity.1.jsonl` at 4 MiB.
 */
class AuditLog(private val file: File, private val maxBytes: Long = 4L * 1024 * 1024) {
    class Entry(
        val op: String,
        val result: String,
        val sessionId: String? = null,
        val host: String? = null,
        val agent: String? = null,
        val error: String? = null,
        val detail: Map<String, Any?> = emptyMap(),
        val tsMs: Long = System.currentTimeMillis(),
    )

    private val listeners = mutableListOf<() -> Unit>()

    fun onAppend(f: () -> Unit) = synchronized(listeners) { listeners.add(f) }

    @Synchronized
    fun append(e: Entry) {
        val line = buildJsonObject {
            put("ts_ms", JsonPrimitive(e.tsMs))
            put("op", JsonPrimitive(e.op))
            put("result", JsonPrimitive(e.result))
            e.sessionId?.let { put("session_id", JsonPrimitive(it)) }
            e.host?.let { put("host", JsonPrimitive(it)) }
            e.agent?.let { put("agent", JsonPrimitive(it)) }
            e.error?.let { put("error", JsonPrimitive(it)) }
            if (e.detail.isNotEmpty()) put("detail", dev.jagentdesk.deviceagent.core.wire.toJsonElement(e.detail))
        }.toString()
        try {
            file.parentFile?.mkdirs()
            if (file.length() > maxBytes) {
                val old = File(file.parentFile, file.nameWithoutExtension + ".1.jsonl")
                old.delete()
                file.renameTo(old)
            }
            file.appendText(line + "\n")
        } catch (_: Exception) {
            // The log must never break control; a full disk only loses audit lines.
        }
        synchronized(listeners) { listeners.toList() }.forEach { it() }
    }

    /** The newest [limit] entries, newest first (the owner's Activity screen). */
    @Synchronized
    fun tail(limit: Int): List<JsonObject> {
        if (!file.exists()) return emptyList()
        val lines = ArrayDeque<String>()
        RandomAccessFile(file, "r").use { raf ->
            val len = raf.length()
            val start = maxOf(0L, len - 512L * 1024)
            raf.seek(start)
            val buf = ByteArray((len - start).toInt())
            raf.readFully(buf)
            val text = String(buf, Charsets.UTF_8)
            val all = text.split('\n').filter { it.isNotBlank() }
            val usable = if (start > 0) all.drop(1) else all
            for (l in usable.takeLast(limit)) lines.addFirst(l)
        }
        return lines.mapNotNull { parseJsonObject(it) }
    }
}
