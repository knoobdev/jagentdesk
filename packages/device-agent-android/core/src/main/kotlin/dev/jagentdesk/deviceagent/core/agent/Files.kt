// device.file.* (docs/remote-devices-protocol.md § Files): listing inside the owner's allowed
// folders, resumable pushes into a partial file, and windowed resumable pulls with a whole-file
// sha256. Mirrors the Go agent's internal/files, with folders behind [RootStore] so the app can
// add Storage Access Framework folders the owner picked.
package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.coroutineContext

data class FileEntry(val name: String, val type: String, val size: Long, val mtimeMs: Long) {
    fun toJson(): JsonObject = jsonOf("name" to name, "type" to type, "size" to maxOf(0L, size), "mtimeMs" to mtimeMs)
}

/** One owner-allowed folder. Paths below it are lists of names (no "." / ".."). */
interface RootStore {
    val id: String
    /** Absolute path shown on the wire (a real path, or `/saf/<id>` for picked folders). */
    val path: String
    val label: String

    fun list(rel: List<String>): List<FileEntry>
    /** null when nothing exists there. */
    fun stat(rel: List<String>): FileEntry?
    fun mkdirs(rel: List<String>)

    /** Where the partial of a push is written (appended in order). */
    fun partialFile(rel: List<String>, key: String): File

    /** Moves a verified partial into place (replacing an existing file). */
    fun commit(partial: File, rel: List<String>)

    fun openRead(rel: List<String>): InputStream
}

fun ioError(e: Throwable): WireException = when {
    e is WireException -> e
    e is FileNotFoundException && (e.message ?: "").contains("EACCES") -> WireException(ErrorCode.NOT_PERMITTED, e.message ?: "permission denied")
    e is FileNotFoundException -> WireException(ErrorCode.NOT_FOUND, e.message ?: "not found")
    (e.message ?: "").contains("ENOSPC") || (e.message ?: "").contains("No space") -> WireException(ErrorCode.NO_SPACE, "the device is out of storage space")
    e is SecurityException -> WireException(ErrorCode.NOT_PERMITTED, e.message ?: "permission denied")
    else -> WireException(ErrorCode.IO_ERROR, e.message ?: e.javaClass.simpleName)
}

/** A real directory (app-specific storage). Symlinks may not lead outside it. */
class LocalRoot(override val id: String, private val dir: File, override val label: String) : RootStore {
    override val path: String = dir.absolutePath.trimEnd('/')
    private val canonicalDir: String by lazy { dir.canonicalPath }

    private fun fileOf(rel: List<String>): File {
        val f = if (rel.isEmpty()) dir else File(dir, rel.joinToString("/"))
        val canon = canonicalExisting(f)
        if (canon != canonicalDir && !canon.startsWith("$canonicalDir/")) {
            wireError(ErrorCode.NOT_PERMITTED, "path is outside the folders the device owner allows")
        }
        return f
    }

    private fun canonicalExisting(f: File): String {
        var cur: File? = f
        val rest = ArrayList<String>()
        while (cur != null && !cur.exists()) {
            rest.add(0, cur.name)
            cur = cur.parentFile
        }
        val base = cur?.canonicalPath ?: f.absolutePath
        return if (rest.isEmpty()) base else base + "/" + rest.joinToString("/")
    }

    private fun entryOf(f: File): FileEntry {
        val type = when {
            java.nio.file.Files.isSymbolicLink(f.toPath()) -> "symlink"
            f.isDirectory -> "dir"
            f.isFile -> "file"
            else -> "other"
        }
        return FileEntry(f.name, type, if (f.isFile) f.length() else 0, f.lastModified())
    }

    override fun list(rel: List<String>): List<FileEntry> {
        val d = fileOf(rel)
        if (!d.exists()) throw WireException(ErrorCode.NOT_FOUND, "no such folder")
        if (!d.isDirectory) throw WireException(ErrorCode.BAD_REQUEST, "not a folder")
        val children = d.listFiles() ?: throw WireException(ErrorCode.NOT_PERMITTED, "cannot read this folder")
        return children.map { entryOf(it) }
    }

    override fun stat(rel: List<String>): FileEntry? {
        val f = fileOf(rel)
        return if (f.exists() || java.nio.file.Files.isSymbolicLink(f.toPath())) entryOf(f) else null
    }

    override fun mkdirs(rel: List<String>) {
        val f = fileOf(rel)
        if (f.isDirectory) return
        if (!f.mkdirs() && !f.isDirectory) throw WireException(ErrorCode.IO_ERROR, "could not create the folder")
    }

    override fun partialFile(rel: List<String>, key: String): File {
        val target = fileOf(rel)
        return File(target.parentFile, ".${target.name}.$key.jdpart")
    }

    override fun commit(partial: File, rel: List<String>) {
        val target = fileOf(rel)
        if (!partial.renameTo(target)) {
            target.delete()
            if (!partial.renameTo(target)) throw WireException(ErrorCode.IO_ERROR, "could not move the file into place")
        }
    }

    override fun openRead(rel: List<String>): InputStream = fileOf(rel).inputStream()
}

class FileManager(roots: List<RootStore>, private val spoolDir: File, private val scope: CoroutineScope) {
    @Volatile
    private var roots: List<RootStore> = roots
    private val pushes = ConcurrentHashMap<String, Push>()
    private val pulls = ConcurrentHashMap<String, Pull>()

    private class Push(val meta: JsonObject, val root: RootStore, val rel: List<String>, val partial: File, val raf: RandomAccessFile, var end: Long, val size: Long, val sha256: String)
    private class Pull(val job: Job, val acks: Channel<Long>)

    init {
        spoolDir.mkdirs()
        cleanStale(24L * 3600 * 1000)
    }

    fun setRoots(r: List<RootStore>) {
        roots = r
    }

    fun roots(): List<RootStore> = roots

    fun rootsJson(): List<JsonObject> = roots.map { jsonOf("id" to it.id, "path" to it.path, "label" to it.label.take(64)) }

    /** Finds the root holding [path] (the longest matching root) and the names below it. */
    fun resolve(path: String): Pair<RootStore, List<String>> {
        if (!path.startsWith("/")) wireError(ErrorCode.BAD_REQUEST, "path must be absolute")
        val parts = path.split('/').filter { it.isNotEmpty() && it != "." }
        if (parts.any { it == ".." }) wireError(ErrorCode.NOT_PERMITTED, "path is outside the folders the device owner allows")
        var best: Pair<RootStore, List<String>>? = null
        var bestLen = -1
        for (r in roots) {
            val rp = r.path.split('/').filter { it.isNotEmpty() }
            if (parts.size >= rp.size && parts.subList(0, rp.size) == rp && rp.size > bestLen) {
                best = r to parts.subList(rp.size, parts.size)
                bestLen = rp.size
            }
        }
        return best ?: wireError(ErrorCode.NOT_PERMITTED, "path is outside the folders the device owner allows")
    }

    fun list(path: String): Pair<List<FileEntry>, Boolean> {
        val (root, rel) = resolve(path)
        val all = try {
            root.list(rel)
        } catch (e: Exception) {
            throw ioError(e)
        }.sortedBy { it.name }
        return if (all.size > 5000) all.take(5000) to true else all to false
    }

    fun stat(path: String): FileEntry? {
        val (root, rel) = resolve(path)
        return try {
            root.stat(rel)
        } catch (e: Exception) {
            throw ioError(e)
        }
    }

    fun mkdir(path: String) {
        val (root, rel) = resolve(path)
        try {
            root.mkdirs(rel)
        } catch (e: Exception) {
            throw ioError(e)
        }
    }

    // ── push ──────────────────────────────────────────────────────────────

    private fun metaFile(transferId: String) = File(spoolDir, hex(sha256Bytes(transferId.toByteArray())).take(24) + ".json")

    private fun shortKey(id: String) = hex(sha256Bytes(id.toByteArray())).take(12)

    /** Answers the resume offset for [transferId]. */
    @Synchronized
    fun pushBegin(transferId: String, path: String, size: Long, sha256: String, overwrite: Boolean): Long {
        val (root, rel) = resolve(path)
        if (rel.isEmpty()) wireError(ErrorCode.EXISTS, "a folder exists at that path")
        try {
            val existing = root.stat(rel)
            if (existing != null) {
                if (existing.type == "dir") wireError(ErrorCode.EXISTS, "a folder exists at that path")
                if (!overwrite) wireError(ErrorCode.EXISTS, "the file already exists")
            }
            if (rel.size > 1) root.mkdirs(rel.dropLast(1))
            pushes.remove(transferId)?.raf?.close()
            val mf = metaFile(transferId)
            var meta = if (mf.exists()) parseJsonObject(mf.readText()) else null
            val partial = root.partialFile(rel, shortKey(transferId))
            if (meta != null && (meta.str("transferId") != transferId || meta.str("path") != path || meta.long("size") != size || meta.str("sha256") != sha256)) {
                meta.str("partial")?.let { File(it).delete() }
                meta = null
            }
            if (meta == null) partial.delete()
            val raf = RandomAccessFile(partial, "rw")
            var end = raf.length()
            if (end > size) {
                raf.setLength(0)
                end = 0
            }
            val m = jsonOf(
                "transferId" to transferId, "path" to path, "partial" to partial.absolutePath, "size" to size,
                "sha256" to sha256, "updatedMs" to System.currentTimeMillis(),
            )
            FileStateStore.writeAtomic(mf, m.toString().toByteArray())
            pushes[transferId] = Push(m, root, rel, partial, raf, end, size, sha256)
            return end
        } catch (e: Exception) {
            throw ioError(e)
        }
    }

    /** Appends bytes at [offset] when it is the current end; returns the offset to acknowledge. */
    fun pushChunk(transferId: String, offset: Long, data: ByteArray, dataOffset: Int, length: Int): Long {
        val p = pushes[transferId] ?: wireError(ErrorCode.NOT_FOUND, "unknown transfer")
        synchronized(p) {
            if (offset != p.end) return p.end
            if (p.end + length > p.size) wireError(ErrorCode.BAD_REQUEST, "chunk goes past the announced size")
            try {
                p.raf.seek(offset)
                p.raf.write(data, dataOffset, length)
            } catch (e: IOException) {
                throw ioError(e)
            }
            p.end += length
            return p.end
        }
    }

    /** Verifies the partial and moves it into place. */
    fun pushCommit(transferId: String): Pair<Long, String> {
        val p = pushes.remove(transferId) ?: wireError(ErrorCode.NOT_FOUND, "unknown transfer")
        synchronized(p) {
            try {
                p.raf.fd.sync()
                p.raf.close()
                val (sum, n) = p.partial.inputStream().use { digestStream(it) }
                if (n != p.size || sum != p.sha256) {
                    p.partial.delete()
                    metaFile(transferId).delete()
                    wireError(
                        ErrorCode.CHECKSUM_MISMATCH,
                        "received $n bytes with sha256 ${sum.take(12)}; expected ${p.size} bytes with ${p.sha256.take(12)}",
                    )
                }
                p.root.commit(p.partial, p.rel)
                metaFile(transferId).delete()
                return n to sum
            } catch (e: Exception) {
                throw ioError(e)
            }
        }
    }

    // ── pull ──────────────────────────────────────────────────────────────

    class PullInfo(val size: Long, val sha256: String, val mtimeMs: Long, internal val root: RootStore, internal val rel: List<String>)

    fun pullBegin(path: String): PullInfo {
        val (root, rel) = resolve(path)
        try {
            val st = root.stat(rel) ?: wireError(ErrorCode.NOT_FOUND, "no such file")
            if (st.type != "file") wireError(ErrorCode.BAD_REQUEST, "not a regular file")
            val (sum, n) = root.openRead(rel).use { digestStream(it) }
            return PullInfo(n, sum, st.mtimeMs, root, rel)
        } catch (e: Exception) {
            throw ioError(e)
        }
    }

    /**
     * Streams chunks from [offset] within the window of the last ack, then `device.file.pull.done`.
     * [sessionJob] ends it (Stop, session end); [cancel] and disconnects too.
     */
    fun startPull(sessionJob: Job, transferId: String, info: PullInfo, offset: Long, sink: Sink) {
        pulls.remove(transferId)?.job?.cancel()
        val acks = Channel<Long>(Channel.CONFLATED)
        val job = scope.launch(Job(sessionJob)) {
            var acked = offset
            info.root.openRead(info.rel).use { input ->
                var skipped = 0L
                while (skipped < offset) {
                    val s = input.skip(offset - skipped)
                    if (s <= 0) {
                        if (input.read() < 0) return@launch
                        skipped++
                    } else {
                        skipped += s
                    }
                }
                val buf = ByteArray(Wire.FILE_CHUNK_BYTES)
                var pos = offset
                while (pos < info.size) {
                    while (pos - acked >= Wire.FILE_WINDOW_BYTES) {
                        acked = maxOf(acked, acks.receive())
                    }
                    acks.tryReceive().getOrNull()?.let { acked = maxOf(acked, it) }
                    val want = minOf(buf.size.toLong(), info.size - pos).toInt()
                    var n = 0
                    while (n < want) {
                        val r = input.read(buf, n, want - n)
                        if (r < 0) break
                        n += r
                    }
                    if (n == 0) return@launch
                    coroutineContext.ensureActive()
                    sink.sendBinary(jsonOf("type" to "device.file.chunk", "transferId" to transferId, "offset" to pos), buf, 0, n)
                    pos += n
                }
            }
            coroutineContext.ensureActive()
            sink.sendJson(jsonOf("type" to "device.file.pull.done", "transferId" to transferId, "size" to info.size))
        }
        val pull = Pull(job, acks)
        pulls[transferId] = pull
        job.invokeOnCompletion { pulls.remove(transferId, pull) }
    }

    fun pullAck(transferId: String, offset: Long) {
        pulls[transferId]?.acks?.trySend(offset)
    }

    /** Stops a pull and forgets an open push (the partial stays for resume). */
    fun cancel(transferId: String) {
        pulls.remove(transferId)?.job?.cancel()
        pushes.remove(transferId)?.raf?.close()
    }

    /** Ends every running transfer (Stop, disconnect). Push partials stay for resume. */
    fun stopAll() {
        for (k in pulls.keys.toList()) pulls.remove(k)?.job?.cancel()
        for (k in pushes.keys.toList()) pushes.remove(k)?.raf?.close()
    }

    private fun cleanStale(ageMs: Long) {
        val cutoff = System.currentTimeMillis() - ageMs
        spoolDir.listFiles()?.filter { it.name.endsWith(".json") }?.forEach { f ->
            val m = try {
                parseJsonObject(f.readText())
            } catch (e: Exception) {
                null
            }
            if (m == null || (m.long("updatedMs") ?: 0) < cutoff) {
                m?.str("partial")?.let { File(it).delete() }
                f.delete()
            }
        }
    }

    companion object {
        fun sha256Bytes(b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(b)

        fun hex(b: ByteArray): String = b.joinToString("") { "%02x".format(it) }

        fun digestStream(input: InputStream): Pair<String, Long> {
            val d = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(256 * 1024)
            var n = 0L
            while (true) {
                val r = input.read(buf)
                if (r < 0) break
                d.update(buf, 0, r)
                n += r
            }
            return hex(d.digest()) to n
        }
    }
}
