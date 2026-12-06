package expo.modules.boardpilotusb

import java.io.ByteArrayInputStream
import java.io.IOException
import org.junit.Assert.*
import org.junit.Test

class BootselVolumeTest {
  private val info = "UF2 Bootloader v1.0\r\nModel: Raspberry Pi RP2350\r\nBoard-ID: RP2350\r\n"

  @Test fun recognizesBootromInfo() {
    assertEquals(info.trim(), BootselVolume.parseInfoUf2(info)?.info)
    assertNull(BootselVolume.parseInfoUf2(info.replace("RP2350", "RP2040")))
    assertNull(BootselVolume.parseInfoUf2("A folder named RP2350"))
    assertNull(BootselVolume.parseInfoUf2(info.replace("Board-ID: RP2350", "Board-ID: RP23500")))
    assertNull(BootselVolume.parseInfoUf2(info + "x".repeat(16384)))
  }

  @Test fun copiedInfoInASubfolderOrOnInternalStorageDoesNotQualifyAsAVolumeRoot() {
    val volumes = listOf("ABCD-0123")
    assertTrue(BootselVolume.isAcceptableRoot(listOf("INFO_UF2.TXT")))
    assertNotNull(BootselVolume.parseInfoUf2(info))
    assertTrue(BootselVolume.isRemovableRoot("com.android.externalstorage.documents", "ABCD-0123:", volumes))
    assertFalse(BootselVolume.isRemovableRoot("com.android.externalstorage.documents", "ABCD-0123:folder", volumes))
    assertFalse(BootselVolume.isRemovableRoot("com.android.externalstorage.documents", "primary:", volumes))
    assertFalse(BootselVolume.isRemovableRoot("example.cloud", "ABCD-0123:", volumes))
  }

  @Test fun boundedReaderAcceptsSmallUnknownSizesButRejectsAnUnverifiableLimit() {
    assertEquals(info, BootselVolume.readInfo(info.byteInputStream(), null))
    val atLimit = info.padEnd(16_384)
    assertThrows(IOException::class.java) { BootselVolume.readInfo(atLimit.byteInputStream(), 16_384L) }
  }

  @Test fun rejectsExtraBytesWhenAFullLimitReadClaimsAnExactMetadataSize() {
    val reportedLimit = info.padEnd(16_384) + "extra bytes beyond the reported size"
    assertThrows(IOException::class.java) {
      BootselVolume.readInfo(reportedLimit.byteInputStream(), 16_384L)
    }
  }

  @Test fun requiresOneEvidenceFileAndRejectsProbeCollisions() {
    assertTrue(BootselVolume.isAcceptableRoot(listOf("info_uf2.txt", "INDEX.HTM")))
    assertFalse(BootselVolume.isAcceptableRoot(emptyList()))
    assertFalse(BootselVolume.isAcceptableRoot(listOf("INFO_UF2.TXT", "boardpilot.probe")))
    assertFalse(BootselVolume.isAcceptableRoot(listOf("INFO_UF2.TXT", "info_uf2.txt")))
  }

  @Test fun boundsActualStreamReadsEvenWhenMetadataIsUnknownOrWrong() {
    val oversized = ByteArray(20_000) { 65 }
    for (size in listOf(null, 12L, 20_000L)) {
      val input = ByteArrayInputStream(oversized)
      assertThrows(IOException::class.java) { BootselVolume.readInfo(input, size) }
      assertTrue(oversized.size - input.available() <= 16_384)
    }
  }

  @Test fun mapsCanceledMissingAndSelectedPickerResults() {
    assertEquals("canceled", BootselVolume.pickerError(0, false)?.get("status"))
    assertEquals("rejected", BootselVolume.pickerError(-1, false)?.get("status"))
    assertNull(BootselVolume.pickerError(-1, true))
  }

  @Test fun successfulRoundTripReadsFreshBytesAndRemovesTheCreatedFile() {
    val drive = Drive()
    assertEquals(mapOf("status" to "passed", "info" to info.trim()), BootselVolume.probe(drive))
    assertEquals(listOf("INFO_UF2.TXT"), drive.files.keys.toList())
    assertEquals(listOf("BOARDPILOT.PROBE"), drive.created)
  }

  @Test fun rejectsBadEvidenceBeforeCreatingAnything() {
    val drive = Drive()
    drive.files["INFO_UF2.TXT"] = info.replace("RP2350", "RP2040").toByteArray()
    assertEquals("rejected", BootselVolume.probe(drive)["status"])
    assertTrue(drive.created.isEmpty())
  }

  @Test fun rejectsPreexistingProbeAndPreservesItsContents() {
    val drive = Drive()
    drive.files["boardpilot.probe"] = "existing".toByteArray()
    assertEquals("rejected", BootselVolume.probe(drive)["status"])
    assertEquals("existing", drive.files.getValue("boardpilot.probe").decodeToString())
    assertTrue(drive.created.isEmpty())
  }

  @Test fun reportsEvidenceAndAttemptsCleanupWhenAProbeStepFails() {
    for (step in listOf("create", "name", "write", "read", "mismatch", "delete", "still present")) {
      val drive = Drive(step)
      val result = BootselVolume.probe(drive)
      assertEquals(step, "rejected", result["status"])
      assertEquals(step, info.trim(), result["info"])
      assertFalse(step, result["reason"].isNullOrBlank())
      assertEquals(step, step != "create", drive.cleanupAttempted)
      assertEquals(step, step in listOf("delete", "still present"), drive.files.containsKey("BOARDPILOT.PROBE"))
    }
  }

  private inner class Drive(val failure: String = "") : ProbeDrive {
    val files = mutableMapOf("INFO_UF2.TXT" to info.toByteArray())
    val created = mutableListOf<String>()
    var cleanupAttempted = false
    override fun children() = files.keys.map { DriveFile(it, it, files.getValue(it).size.toLong()) }
    override fun open(id: String): ByteArrayInputStream {
      if (id == "BOARDPILOT.PROBE") {
        if (failure == "read") throw IOException("read")
        if (failure == "mismatch") return byteArrayOf(0).inputStream()
      }
      return files.getValue(id).inputStream()
    }
    override fun create(name: String): String {
      if (failure == "create") throw IOException("create")
      created.add(name)
      files[name] = byteArrayOf()
      return name
    }
    override fun name(id: String) = if (failure == "name") "other" else id
    override fun write(id: String, bytes: ByteArray) {
      if (failure == "write") throw IOException("write")
      files[id] = bytes
    }
    override fun delete(id: String): Boolean {
      cleanupAttempted = true
      if (failure == "still present") return true
      return failure != "delete" && files.remove(id) != null
    }
  }
}
