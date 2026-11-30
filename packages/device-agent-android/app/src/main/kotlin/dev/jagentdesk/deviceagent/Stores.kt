package dev.jagentdesk.deviceagent

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.database.Cursor
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import dev.jagentdesk.deviceagent.core.agent.FileEntry
import dev.jagentdesk.deviceagent.core.agent.FileStateStore
import dev.jagentdesk.deviceagent.core.agent.RootStore
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.parseJsonObject
import dev.jagentdesk.deviceagent.core.wire.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.InputStream
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The device's Ed25519 seed is stored wrapped by an AES-GCM key that lives in the Android Keystore
 * (Ed25519 itself is not a Keystore algorithm on every release this app supports). The pairing
 * record is public data and stays a plain 0600 file in no-backup storage.
 */
class KeystoreStateStore(dir: File) : FileStateStore(dir) {
    private val alias = "jagentdesk_device_identity_wrap"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        kg.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return kg.generateKey()
    }

    override fun writeSeed(seed: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val iv = c.iv
        return byteArrayOf(1, iv.size.toByte()) + iv + c.doFinal(seed)
    }

    override fun readSeed(stored: ByteArray): ByteArray? {
        if (stored.size < 2 || stored[0].toInt() != 1) return null
        val ivLen = stored[1].toInt()
        val iv = stored.copyOfRange(2, 2 + ivLen)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
        return try {
            c.doFinal(stored, 2 + ivLen, stored.size - 2 - ivLen)
        } catch (e: Exception) {
            null
        }
    }
}

/** Folders the owner picked with the system folder picker (Storage Access Framework). */
class SafFolders(private val context: Context, private val prefs: SharedPreferences, private val spool: File) {
    data class Folder(val id: String, val uri: Uri, val label: String)

    fun list(): List<Folder> {
        val arr = prefs.getString("saf_folders", null)?.let { parseJsonObject(it) }?.get("folders") as? JsonArray ?: return emptyList()
        return arr.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            Folder(o.str("id") ?: return@mapNotNull null, Uri.parse(o.str("uri") ?: return@mapNotNull null), o.str("label") ?: "Folder")
        }
    }

    private fun save(folders: List<Folder>) {
        prefs.edit().putString("saf_folders", jsonOf("folders" to folders.map { jsonOf("id" to it.id, "uri" to it.uri.toString(), "label" to it.label) }).toString()).apply()
    }

    fun add(uri: Uri): Folder {
        context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val docId = DocumentsContract.getTreeDocumentId(uri)
        val label = displayName(DocumentsContract.buildDocumentUriUsingTree(uri, docId)) ?: docId.substringAfterLast(':').ifEmpty { "Folder" }
        val existing = list()
        existing.firstOrNull { it.uri == uri }?.let { return it }
        var slug = label.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').ifEmpty { "folder" }.take(40)
        val taken = existing.map { it.id }.toSet()
        var n = 2
        val base = slug
        while ("saf-$slug" in taken) slug = "$base-${n++}"
        val f = Folder("saf-$slug", uri, label)
        save(existing + f)
        return f
    }

    fun remove(id: String) {
        val all = list()
        all.firstOrNull { it.id == id }?.let {
            try {
                context.contentResolver.releasePersistableUriPermission(it.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            } catch (_: Exception) {
            }
        }
        save(all.filter { it.id != id })
    }

    fun roots(): List<RootStore> = list().map { SafRoot(context.contentResolver, it, File(spool, it.id)) }

    private fun displayName(doc: Uri): String? = try {
        context.contentResolver.query(doc, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    } catch (e: Exception) {
        null
    }
}

/** A picked folder on the wire as `/saf/<id>/…`; partials of pushes wait in the app's own spool. */
class SafRoot(private val resolver: ContentResolver, private val folder: SafFolders.Folder, private val spool: File) : RootStore {
    override val id: String = folder.id
    override val path: String = "/saf/${folder.id}"
    override val label: String = folder.label

    private val tree = folder.uri
    private val rootDocId = DocumentsContract.getTreeDocumentId(tree)

    private class Child(val docId: String, val name: String, val mime: String, val size: Long, val mtime: Long)

    private fun children(docId: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
        val cols = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)
        val out = ArrayList<Child>()
        val c: Cursor = resolver.query(uri, cols, null, null, null) ?: throw WireException(ErrorCode.NOT_PERMITTED, "The folder can no longer be read; pick it again on the device")
        c.use {
            while (it.moveToNext()) {
                out.add(Child(it.getString(0), it.getString(1) ?: "", it.getString(2) ?: "", if (it.isNull(3)) 0 else it.getLong(3), if (it.isNull(4)) 0 else it.getLong(4)))
            }
        }
        return out
    }

    /** The document id at [rel], or null. */
    private fun find(rel: List<String>): Child? {
        var cur = Child(rootDocId, label, Document.MIME_TYPE_DIR, 0, 0)
        for (name in rel) {
            if (cur.mime != Document.MIME_TYPE_DIR) return null
            cur = children(cur.docId).firstOrNull { it.name == name } ?: return null
        }
        return cur
    }

    private fun entry(c: Child) = FileEntry(c.name, if (c.mime == Document.MIME_TYPE_DIR) "dir" else "file", c.size, c.mtime)

    override fun list(rel: List<String>): List<FileEntry> {
        val d = find(rel) ?: throw WireException(ErrorCode.NOT_FOUND, "no such folder")
        if (d.mime != Document.MIME_TYPE_DIR) throw WireException(ErrorCode.BAD_REQUEST, "not a folder")
        return children(d.docId).map { entry(it) }
    }

    override fun stat(rel: List<String>): FileEntry? = find(rel)?.let { entry(it) }

    private fun docUri(docId: String) = DocumentsContract.buildDocumentUriUsingTree(tree, docId)

    override fun mkdirs(rel: List<String>) {
        var cur = Child(rootDocId, label, Document.MIME_TYPE_DIR, 0, 0)
        for (name in rel) {
            val next = children(cur.docId).firstOrNull { it.name == name }
            cur = when {
                next == null -> {
                    val uri = DocumentsContract.createDocument(resolver, docUri(cur.docId), Document.MIME_TYPE_DIR, name)
                        ?: throw WireException(ErrorCode.IO_ERROR, "could not create $name")
                    Child(DocumentsContract.getDocumentId(uri), name, Document.MIME_TYPE_DIR, 0, 0)
                }
                next.mime != Document.MIME_TYPE_DIR -> throw WireException(ErrorCode.EXISTS, "$name is a file")
                else -> next
            }
        }
    }

    override fun partialFile(rel: List<String>, key: String): File {
        spool.mkdirs()
        return File(spool, "$key.jdpart")
    }

    override fun commit(partial: File, rel: List<String>) {
        val parentRel = rel.dropLast(1)
        mkdirs(parentRel)
        val parent = find(parentRel) ?: throw WireException(ErrorCode.NOT_FOUND, "no such folder")
        val name = rel.last()
        children(parent.docId).firstOrNull { it.name == name }?.let { DocumentsContract.deleteDocument(resolver, docUri(it.docId)) }
        val created = DocumentsContract.createDocument(resolver, docUri(parent.docId), "application/octet-stream", name)
            ?: throw WireException(ErrorCode.IO_ERROR, "could not create $name")
        resolver.openOutputStream(created, "w")?.use { out -> partial.inputStream().use { it.copyTo(out, 256 * 1024) } }
            ?: throw WireException(ErrorCode.IO_ERROR, "could not write $name")
        partial.delete()
    }

    override fun openRead(rel: List<String>): InputStream {
        val c = find(rel) ?: throw WireException(ErrorCode.NOT_FOUND, "no such file")
        return resolver.openInputStream(docUri(c.docId)) ?: throw WireException(ErrorCode.IO_ERROR, "could not open the file")
    }
}
