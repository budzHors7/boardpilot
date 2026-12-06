package expo.modules.boardpilotstudio

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.Serializable
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

private data class DocumentRequest(val name: String?) : Serializable
private data class DocumentResult(val code: Int, val uri: Uri?)
private const val PROJECT_ENTRY = "boardpilot.json"
private const val MAX_JSON_BYTES = 2 * 1024 * 1024
private const val MAX_ZIP_BYTES = MAX_JSON_BYTES + 64 * 1024

private object ProjectDocument : AppContextActivityResultContract<DocumentRequest, DocumentResult> {
  override fun createIntent(context: Context, input: DocumentRequest) =
    Intent(if (input.name == null) Intent.ACTION_OPEN_DOCUMENT else Intent.ACTION_CREATE_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType(if (input.name == null) "*/*" else "application/zip")
      .apply { input.name?.let { putExtra(Intent.EXTRA_TITLE, it) } }

  override fun parseResult(input: DocumentRequest, resultCode: Int, intent: Intent?) =
    DocumentResult(resultCode, intent?.data)
}

class BoardPilotStudioModule : Module() {
  private val active = AtomicBoolean(false)
  private lateinit var picker: AppContextActivityResultLauncher<DocumentRequest, DocumentResult>

  override fun definition() = ModuleDefinition {
    Name("BoardPilotStudio")
    RegisterActivityContracts { picker = registerForActivityResult(ProjectDocument) }

    AsyncFunction("importArchive") Coroutine { ->
      withDocument(null) { uri ->
        val resolver = appContext.applicationContext.contentResolver
        val bytes = resolver.openInputStream(uri)?.use { readBounded(it, MAX_ZIP_BYTES) }
          ?: error("Android could not open the selected archive.")
        ZipInputStream(bytes.inputStream()).use { zip ->
          require(zip.nextEntry?.name == PROJECT_ENTRY) { "Select a BoardPilot project ZIP." }
          val json = readBounded(zip, MAX_JSON_BYTES).decodeToString(throwOnInvalidSequence = true)
          require(zip.nextEntry == null) { "The project ZIP contains unexpected entries." }
          json
        }
      }
    }

    AsyncFunction("exportArchive") Coroutine { name: String, json: String ->
      val bytes = json.encodeToByteArray()
      require(bytes.size <= MAX_JSON_BYTES) { "The project is too large to export." }
      withDocument(name) { uri ->
        val resolver = appContext.applicationContext.contentResolver
        val output = resolver.openOutputStream(uri, "wt") ?: error("Android could not write the project archive.")
        ZipOutputStream(output).use { zip ->
          zip.putNextEntry(ZipEntry(PROJECT_ENTRY))
          zip.write(bytes)
          zip.closeEntry()
        }
        true
      } ?: false
    }
  }

  private suspend fun <T> withDocument(name: String?, use: (Uri) -> T): T? {
    check(active.compareAndSet(false, true)) { "A Studio file picker is already open." }
    try {
      val result = withContext(Dispatchers.Main.immediate) { picker.launch(DocumentRequest(name)) }
      if (result.code != Activity.RESULT_OK) return null
      val uri = result.uri ?: error("Android did not return a document.")
      check(uri.scheme == "content") { "Android returned an unsupported document URL." }
      return withContext(Dispatchers.IO) { use(uri) }
    } finally {
      active.set(false)
    }
  }
}

private fun readBounded(input: InputStream, maxBytes: Int): ByteArray {
  val buffer = ByteArray(8192)
  val output = ByteArrayOutputStream()
  while (true) {
    val count = input.read(buffer)
    if (count < 0) return output.toByteArray()
    require(output.size() + count <= maxBytes) { "The project archive exceeds the size limit." }
    output.write(buffer, 0, count)
  }
}
