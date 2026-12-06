package expo.modules.boardpilotusb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UsbPermissionControllerTest {
  private val requested = UsbDeviceIdentity(11, "/dev/bus/usb/001/011", 0x2e8a, 1)
  private val other = UsbDeviceIdentity(12, "/dev/bus/usb/001/012", 0x2e8a, 1)
  private val controller = UsbPermissionController()

  @Test
  fun ignoresAnUnrelatedDeviceAndAStaleRequest() {
    val results = mutableListOf<UsbPermissionOutcome>()
    assertTrue(controller.begin("current", requested, listOf(requested, other), results::add))
    assertFalse(controller.begin("another", other, listOf(requested, other), results::add))

    controller.result("stale", requested, true, listOf(requested, other))
    controller.result("current", other, true, listOf(requested, other))
    assertTrue(results.isEmpty())

    controller.result("current", requested, true, listOf(requested, other))
    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.GRANTED, 11, requested)), results)
  }

  @Test
  fun detachingDuringTheDialogFinishesOnceAndDiscardsLateGrants() {
    val results = mutableListOf<UsbPermissionOutcome>()
    controller.begin("detached", requested, listOf(requested, other), results::add)
    controller.detached(other)
    assertTrue(results.isEmpty())

    controller.detached(requested)
    controller.result("detached", requested, true, listOf(requested))
    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.DETACHED, 11, null)), results)
  }

  @Test
  fun denialIncludesTheCurrentDeviceIdentity() {
    val results = mutableListOf<UsbPermissionOutcome>()
    controller.begin("denied", requested, listOf(requested), results::add)
    controller.result("denied", requested, false, listOf(requested))

    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.DENIED, 11, requested)), results)
  }

  @Test
  fun aNewSameVidPidDeviceIsNotEvidenceOfReplacement() {
    val replacement = requested.copy(deviceId = 29, deviceName = "/dev/bus/usb/001/029")
    val results = mutableListOf<UsbPermissionOutcome>()
    controller.begin("old", requested, listOf(requested, other), results::add)
    controller.result("old", requested, true, listOf(other, replacement))

    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.DETACHED, 11, null)), results)
  }

  @Test
  fun preexistingIdenticalDevicesDoNotCountAsReplacements() {
    var result: UsbPermissionOutcome? = null
    controller.begin("old", requested, listOf(requested, other)) { result = it }
    controller.result("old", requested, true, listOf(other))

    assertEquals(UsbPermissionStatus.DETACHED, result?.status)
    assertNull(result?.current)
  }

  @Test
  fun reusedAddressWithTheSameDescriptorsCannotAcceptAnOldGrant() {
    val results = mutableListOf<UsbPermissionOutcome>()
    val old = requested.copy(attachmentGeneration = 1)
    val reused = requested.copy(attachmentGeneration = 2)
    controller.begin("reuse", old, listOf(old), results::add)
    controller.result("reuse", old, true, listOf(reused))
    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.REPLACED, 11, reused)), results)
  }

  @Test
  fun cancellationReleasesThePendingRequestSlot() {
    val results = mutableListOf<UsbPermissionOutcome>()
    controller.begin("old", requested, listOf(requested), results::add)
    controller.cancel("old")
    assertTrue(controller.begin("new", requested, listOf(requested), results::add))

    controller.result("old", requested, true, listOf(requested))
    assertTrue(results.isEmpty())
    controller.result("new", requested, true, listOf(requested))
    assertEquals(listOf(UsbPermissionOutcome(UsbPermissionStatus.GRANTED, 11, requested)), results)
  }
}
