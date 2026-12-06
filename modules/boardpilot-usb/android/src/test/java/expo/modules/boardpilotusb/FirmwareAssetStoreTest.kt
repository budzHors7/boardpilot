package expo.modules.boardpilotusb

import java.io.File
import java.io.IOException
import java.io.OutputStream
import org.junit.Assert.*
import org.junit.Test

class FirmwareAssetStoreTest {
  private val profile = "waveshare.rp2350-usb-c"
  private val spec = FirmwareSpec(
    profile, "0.1.0", 66560, "9b37cd11bb2f5c0f3f2150bebc15a3d3da1614f41b82d8133359bfc3f04f04ab",
    0xe48bff59, 0x10000000, 0x10200000,
    E10Spec(0x10ffff00, "beba6c28ea1a9d1bb050c7870c039077e6b5a2a0d77d3b4d2d9c2b52bc5c585f"),
  )

  private fun fixture() = File("src/main/assets/firmware/boardpilot-waveshare-rp2350-usb-c-0.1.0.uf2").readBytes()

  @Test fun validatesTheRealEmbeddedArtifactAndRejectsDifferentBytesOrManifestIdentity() {
    val data = fixture()
    val artifact = FirmwareAssetStore.validate(profile, spec, data)
    assertEquals("boardpilot-waveshare-rp2350-usb-c-0.1.0.uf2", artifact.filename)
    assertThrows(IllegalArgumentException::class.java) { FirmwareAssetStore.validate(profile, spec, data.dropLast(1).toByteArray()) }
    assertThrows(IllegalArgumentException::class.java) { FirmwareAssetStore.validate("waveshare.rp2350-usb-a", spec, data) }
    data[550] = (data[550].toInt() xor 1).toByte()
    assertThrows(IllegalArgumentException::class.java) { FirmwareAssetStore.validate(profile, spec, data) }
  }

  @Test fun boundsWritesReportsProgressAndTreatsCloseFailureAsIndeterminate() {
    val data = fixture()
    val offsets = mutableListOf<Int>()
    val output = object : OutputStream() {
      override fun write(byte: Int) = error("Expected a bounded chunk.")
      override fun write(bytes: ByteArray, offset: Int, length: Int) { assertTrue(length <= 32768) }
      override fun close() { throw IOException("drive detached") }
    }
    val result = transferFirmware(data, { output }, { false }) { offsets += it }
    assertEquals("indeterminate", result)
    assertEquals(listOf(32768, 65536, 66560), offsets)
  }

  @Test fun checksCancellationBeforeOpeningOrWritingTheNextChunk() {
    val data = fixture()
    var writes = 0
    val output = object : OutputStream() {
      override fun write(byte: Int) = error("Expected a bounded chunk.")
      override fun write(bytes: ByteArray, offset: Int, length: Int) { writes += 1 }
    }
    assertEquals("canceled", transferFirmware(data, { error("Do not open.") }, { true }) {})
    assertEquals("indeterminate", transferFirmware(data, { output }, { writes > 0 }) {})
    assertEquals(1, writes)
  }
}
