package expo.modules.boardpilotusb

import android.content.res.AssetManager
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import org.json.JSONObject

internal data class E10Spec(val target: Long, val sha256: String)
internal data class FirmwareSpec(
  val profileId: String,
  val version: String,
  val length: Int,
  val sha256: String,
  val family: Long,
  val min: Long,
  val max: Long,
  val e10: E10Spec?,
) {
  fun map() = buildMap<String, Any> {
    put("boardId", profileId)
    put("version", version)
    put("byteLength", length)
    put("sha256", sha256)
    put("uf2FamilyId", family)
    put("minAddress", min)
    put("maxAddressExclusive", max)
    e10?.let { put("rp2350E10Workaround", mapOf("targetAddress" to it.target, "blockSha256" to it.sha256)) }
  }
}

internal data class FirmwareAsset(val filename: String, val spec: FirmwareSpec, val bytes: ByteArray)

internal object FirmwareAssetStore {
  private const val RELEASE = "0.1.0"
  private const val BLOCK = 512
  private const val START = 0x10000000L
  private const val END = 0x10200000L
  private const val FAMILY = 0xe48bff59L
  private const val MAX_FILE = 2 * 2 * 1024 * 1024 + BLOCK
  private val hex = Regex("[0-9a-fA-F]{64}")

  private fun stem(profile: String): String {
    require(profile == "waveshare.rp2350-usb-c" || profile == "waveshare.rp2350-usb-a") { "Unsupported firmware profile." }
    return "boardpilot-${profile.replace('.', '-')}-${RELEASE}"
  }

  fun load(assets: AssetManager, profile: String): FirmwareAsset {
    val stem = stem(profile)
    val manifest = assets.open("firmware/$stem.json").use { input ->
      JSONObject(String(input.readWithin(4096), Charsets.UTF_8))
    }
    val e10 = manifest.optJSONObject("rp2350E10Workaround")
    require(e10 != null || !manifest.has("rp2350E10Workaround")) { "Invalid E10 metadata." }
    val spec = FirmwareSpec(
      manifest.getString("boardId"), manifest.getString("version"), manifest.getInt("byteLength"),
      manifest.getString("sha256"), manifest.getLong("uf2FamilyId"), manifest.getLong("minAddress"),
      manifest.getLong("maxAddressExclusive"),
      e10?.let { E10Spec(it.getLong("targetAddress"), it.getString("blockSha256")) },
    )
    require(spec.length in BLOCK..MAX_FILE) { "Invalid firmware length." }
    val bytes = assets.open("firmware/$stem.uf2").use { it.readWithin(spec.length) }
    return validate(profile, spec, bytes)
  }

  fun validate(profile: String, spec: FirmwareSpec, bytes: ByteArray): FirmwareAsset {
    val stem = stem(profile)
    require(spec.profileId == profile && spec.version == RELEASE && spec.family == FAMILY) { "Incorrect firmware manifest." }
    require(spec.min >= START && spec.max <= END && spec.min < spec.max) { "Invalid flash range." }
    require(bytes.size == spec.length && bytes.size in BLOCK..MAX_FILE && bytes.size % BLOCK == 0) { "Incorrect UF2 length." }
    require(hex.matches(spec.sha256) && digest(bytes).equals(spec.sha256, ignoreCase = true)) { "Incorrect firmware SHA-256." }
    val uf2 = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    fun read(at: Int) = uf2.getInt(at).toLong() and 0xffffffffL
    fun magic(at: Int) = read(at) == 0x0a324655L && read(at + 4) == 0x9e5d5157L && read(at + 508) == 0x0ab16f30L

    val start = if (spec.e10 == null) 0 else {
      require(spec.e10.target == 0x10ffff00L && hex.matches(spec.e10.sha256) &&
        magic(0) && read(8) == 0xa000L && read(12) == spec.e10.target && read(16) == 256L &&
        read(20) == 0L && read(24) == 2L && read(28) == 0xe48bff57L &&
        (32 until 288).all { bytes[it] == 0xef.toByte() } && read(288) == 0x9957e304L &&
        (292 until 508).all { bytes[it] == 0.toByte() } &&
        digest(bytes.copyOfRange(0, BLOCK)).equals(spec.e10.sha256, ignoreCase = true)) { "Invalid E10 metadata block." }
      BLOCK
    }
    val count = (bytes.size - start) / BLOCK
    require(count > 0) { "No firmware blocks." }
    val seen = BooleanArray(count)
    for (at in start until bytes.size step BLOCK) {
      require(magic(at) && read(at + 8) == 0x2000L && read(at + 28) == FAMILY) { "Unsupported UF2 block." }
      val address = read(at + 12)
      val size = read(at + 16)
      require(size in 1L..476L && address >= spec.min && address + size <= spec.max) { "UF2 block exceeds flash range." }
      val number = read(at + 20)
      require(read(at + 24) == count.toLong() && number < count && !seen[number.toInt()]) { "Invalid UF2 block numbering." }
      seen[number.toInt()] = true
    }
    return FirmwareAsset("$stem.uf2", spec, bytes)
  }

  private fun InputStream.readWithin(limit: Int): ByteArray {
    val buffer = ByteArray(limit)
    var count = 0
    while (count < limit) {
      val n = read(buffer, count, limit - count)
      if (n == -1) break
      if (n == 0) throw IOException("The firmware asset could not be read.")
      count += n
    }
    require(read() == -1) { "The firmware asset exceeds its size limit." }
    return if (count == limit) buffer else buffer.copyOf(count)
  }

  private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}

internal fun transferFirmware(
  bytes: ByteArray, open: () -> OutputStream, canceled: () -> Boolean, progress: (Int) -> Unit,
): String {
  if (canceled()) return "canceled"
  var written = 0
  var writeStarted = false
  return try {
    open().use { output ->
      while (written < bytes.size) {
        if (canceled()) return if (writeStarted) "indeterminate" else "canceled"
        val size = minOf(32 * 1024, bytes.size - written)
        writeStarted = true
        output.write(bytes, written, size)
        written += size
        progress(written)
      }
      output.flush()
    }
    "written"
  } catch (e: IOException) {
    if (writeStarted) "indeterminate" else throw e
  } catch (e: SecurityException) {
    if (writeStarted) "indeterminate" else throw e
  }
}
