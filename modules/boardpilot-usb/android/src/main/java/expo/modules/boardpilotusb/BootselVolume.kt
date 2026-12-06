package expo.modules.boardpilotusb

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.IOException
import java.io.InputStream
import java.util.UUID

internal data class BootselEvidence(val info: String)
internal data class DriveFile(val id: String, val name: String, val size: Long?)

internal interface ProbeDrive {
  fun children(): List<DriveFile>
  fun open(id: String): InputStream
  fun create(name: String): String
  fun name(id: String): String
  fun write(id: String, bytes: ByteArray)
  fun delete(id: String): Boolean
}

internal object BootselVolume {
  private const val INFO = "INFO_UF2.TXT"
  private const val PROBE = "BOARDPILOT.PROBE"
  private const val LIMIT = 16 * 1024

  fun parseInfoUf2(text: String): BootselEvidence? {
    if (text.length > LIMIT || text.toByteArray().size > LIMIT) return null
    val lines = text.trim().lines().map { it.trim() }
    if (!lines.first().startsWith("UF2 Bootloader ")) return null
    if (lines.filter { it.startsWith("Model:") } != listOf("Model: Raspberry Pi RP2350")) return null
    if (lines.filter { it.startsWith("Board-ID:") } != listOf("Board-ID: RP2350")) return null
    return BootselEvidence(text.trim())
  }

  fun isRemovableRoot(authority: String?, id: String, mountedIds: List<String>) =
    authority == "com.android.externalstorage.documents" &&
      mountedIds.any { id.equals("$it:", ignoreCase = true) }

  fun isAcceptableRoot(children: List<String>) =
    children.count { it.equals(INFO, ignoreCase = true) } == 1 &&
      children.none { it.equals(PROBE, ignoreCase = true) }

  fun readInfo(stream: InputStream, size: Long?): String {
    if (size != null && size > LIMIT) throw IOException("$INFO exceeds 16 KiB.")
    val bytes = ByteArray(LIMIT)
    var count = 0
    while (count < LIMIT) {
      val n = stream.read(bytes, count, LIMIT - count)
      if (n < 0) break
      if (n == 0) throw IOException("Could not finish reading $INFO.")
      count += n
    }
    if (count == LIMIT) {
      throw IOException("Could not verify end-of-file within the 16 KiB limit for $INFO.")
    }
    if (size != null && count.toLong() != size) {
      throw IOException("Could not verify the size of $INFO within 16 KiB.")
    }
    return String(bytes, 0, count, Charsets.UTF_8)
  }

  fun pickerError(code: Int, hasTree: Boolean): Map<String, String>? = when {
    code == Activity.RESULT_CANCELED -> mapOf("status" to "canceled")
    code != Activity.RESULT_OK || !hasTree -> rejected("Android returned no usable drive selection.")
    else -> null
  }

  fun rejected(reason: String) = mapOf("status" to "rejected", "reason" to reason)

  fun checkTree(context: Context, tree: Uri): Map<String, String> {
    return try {
      probe(openTree(context, tree))
    } catch (e: IOException) {
      rejected(e.message.orEmpty())
    }
  }

  fun openTree(context: Context, tree: Uri): AndroidDrive {
    if (!DocumentsContract.isTreeUri(tree)) throw IOException("Android did not grant a drive tree.")
    val storage = context.getSystemService(StorageManager::class.java)
    val mounted = storage.storageVolumes.filter { it.isRemovable && it.state == android.os.Environment.MEDIA_MOUNTED }
    val rootId = DocumentsContract.getTreeDocumentId(tree)
    if (!isRemovableRoot(tree.authority, rootId, mounted.mapNotNull { it.uuid })) {
      throw IOException("Select the top folder of a writable removable drive in Android Files. This folder or provider could not be verified.")
    }
    return AndroidDrive(context.contentResolver, tree, rootId)
  }

  fun validateEvidence(drive: ProbeDrive, children: List<DriveFile> = drive.children()): BootselEvidence {
    if (!isAcceptableRoot(children.map { it.name })) throw IOException("The root needs one $INFO and no existing $PROBE.")
    val file = children.single { it.name.equals(INFO, ignoreCase = true) }
    return drive.open(file.id).use { parseInfoUf2(readInfo(it, file.size)) }
      ?: throw IOException("$INFO did not identify an RP2350 BOOTSEL drive.")
  }

  fun probe(drive: ProbeDrive): Map<String, String> {
    var evidence: BootselEvidence? = null
    var step = "list the selected drive"
    return try {
      val children = drive.children()
      if (!isAcceptableRoot(children.map { it.name })) {
        return rejected("The root needs one $INFO and no existing $PROBE.")
      }
      val file = children.single { it.name.equals(INFO, ignoreCase = true) }
      step = "read $INFO"
      val text = drive.open(file.id).use { readInfo(it, file.size) }
      evidence = parseInfoUf2(text) ?: return rejected("$INFO did not identify an RP2350 BOOTSEL drive.")

      step = "create $PROBE"
      val payload = "BoardPilot drive check ${UUID.randomUUID()}\n".toByteArray()
      val created = drive.create(PROBE)
      if (children.any { it.id == created }) {
        return rejected("Android returned an existing file for $PROBE.") + ("info" to evidence.info)
      }
      try {
        if (drive.name(created) != PROBE) throw IOException("Android created a different filename.")
        step = "write $PROBE"
        drive.write(created, payload)
        step = "read back $PROBE"
        drive.open(created).use { stream ->
          if (!payload.all { stream.read() == (it.toInt() and 255) } || stream.read() != -1) {
            throw IOException("The probe bytes did not match.")
          }
        }
      } finally {
        val removed = try {
          drive.delete(created) && drive.children().none { it.id == created || it.name.equals(PROBE, ignoreCase = true) }
        } catch (_: Exception) {
          false
        }
        if (!removed) {
          step = "delete $PROBE"
          throw IOException("Check the drive for a remaining probe file.")
        }
      }
      mapOf("status" to "passed", "info" to evidence.info)
    } catch (e: Exception) {
      val result = rejected("Could not $step. ${e.localizedMessage.orEmpty()}".trim())
      evidence?.let { result + ("info" to it.info) } ?: result
    }
  }
}

internal class AndroidDrive(
  private val resolver: ContentResolver,
  private val tree: Uri,
  private val rootId: String,
) : ProbeDrive {
  private fun uri(id: String) = DocumentsContract.buildDocumentUriUsingTree(tree, id)

  override fun children(): List<DriveFile> {
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, rootId)
    val fields = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_SIZE)
    return resolver.query(children, fields, null, null, null)?.use { cursor ->
      buildList {
        while (cursor.moveToNext()) {
          add(DriveFile(cursor.getString(0), cursor.getString(1), if (cursor.isNull(2)) null else cursor.getLong(2)))
        }
      }
    } ?: throw IOException("Android could not list the drive.")
  }

  override fun open(id: String): InputStream =
    resolver.openInputStream(uri(id)) ?: throw IOException("Android could not open the file.")

  override fun create(name: String): String {
    val document = DocumentsContract.createDocument(resolver, uri(rootId), "application/octet-stream", name)
      ?: throw IOException("Android could not create the file.")
    return DocumentsContract.getDocumentId(document)
  }

  override fun name(id: String): String =
    resolver.query(uri(id), arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    } ?: throw IOException("Android could not confirm the probe filename.")

  override fun write(id: String, bytes: ByteArray) {
    openOutput(id).use { it.write(bytes) }
  }

  fun openOutput(id: String) =
    resolver.openOutputStream(uri(id), "w") ?: throw IOException("Android could not open the file for writing.")

  override fun delete(id: String) = DocumentsContract.deleteDocument(resolver, uri(id))
}
