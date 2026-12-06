package expo.modules.boardpilotusb

import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import com.hoho.android.usbserial.driver.UsbSerialPort
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test
import org.mockito.Mockito.*

class UsbAndroidCdcPortTest {
  private val manager = mock(UsbManager::class.java)
  private val device = mock(UsbDevice::class.java)
  private val connection = mock(UsbDeviceConnection::class.java)
  private val port = mock(UsbSerialPort::class.java)
  private val valid = AtomicBoolean(true)
  private val adapter = UsbAndroidCdcPort(manager, device, port) { valid.get() }

  @Test fun closeWaitsForActiveReadJniOwnership() = closeDuringBulk("read")
  @Test fun closeWaitsForActiveWriteJniOwnership() = closeDuringBulk("write")
  @Test fun closeWaitsForTheDriversGetStatusErrorPath() = closeDuringBulk("get-status")

  private fun closeDuringBulk(kind: String) {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val inside = AtomicBoolean(false)
    val raced = AtomicBoolean(false)
    val workers = Executors.newFixedThreadPool(2)
    `when`(manager.openDevice(device)).thenReturn(connection)
    adapter.open()
    fun hold() { inside.set(true); entered.countDown(); release.await(); inside.set(false) }
    doAnswer { hold(); if (kind == "get-status") throw IOException("GET_STATUS completed"); 0 }.`when`(port).read(any(ByteArray::class.java), anyInt())
    doAnswer { hold(); null }.`when`(port).write(any(ByteArray::class.java), anyInt())
    doAnswer { if (inside.get()) raced.set(true); null }.`when`(port).setDTR(false)
    doAnswer { if (inside.get()) raced.set(true); null }.`when`(port).close()
    doAnswer { if (inside.get()) raced.set(true); null }.`when`(connection).close()
    try {
      val io = workers.submit { runCatching { if (kind == "write") adapter.write(byteArrayOf(1), 1000) else adapter.read(ByteArray(1), 200) } }
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      val close = workers.submit { adapter.close() }
      Thread.sleep(150)
      assertFalse("bulk and its control error path retain native ownership", raced.get())
      release.countDown()
      io.get(2, TimeUnit.SECONDS)
      close.get(2, TimeUnit.SECONDS)
      assertFalse(raced.get())
    } finally { release.countDown(); workers.shutdownNow(); workers.awaitTermination(2, TimeUnit.SECONDS) }
  }

  @Test fun disconnectThenReconnectResetsTheFirmwareFaultAndReplaySession() {
    val dtr = AtomicBoolean(false)
    val faulted = AtomicBoolean(false)
    val edges = mutableListOf<Boolean>()
    `when`(manager.openDevice(device)).thenReturn(connection)
    doAnswer { call ->
      val next = call.getArgument<Boolean>(0)
      if (dtr.getAndSet(next) != next) { edges.add(next); faulted.set(false) }
      null
    }.`when`(port).setDTR(anyBoolean())
    adapter.open()
    faulted.set(true)
    adapter.close()
    val next = UsbAndroidCdcPort(manager, device, port) { true }
    try {
      next.open()
      assertEquals(listOf(true, false, true), edges)
      assertFalse("the next host must not inherit tx_faulted/replay state", faulted.get())
    } finally { next.close() }
  }

  @Test fun failedDtrResetCannotBeReportedAsReleasedHardware() {
    `when`(manager.openDevice(device)).thenReturn(connection)
    adapter.open()
    doThrow(IOException("DTR reset failed")).`when`(port).setDTR(false)
    assertThrows(IOException::class.java) { adapter.close() }
    verify(connection, never()).close()
    verify(port, never()).close()
  }

  @Test fun moduleDestructionStillResetsDtrOnTheAttachedConnection() {
    `when`(manager.openDevice(device)).thenReturn(connection)
    val owned = UsbAndroidCdcPort(manager, device, port, canReset = { true }) { valid.get() }
    owned.open()
    valid.set(false) // destroy invalidates new work without physically detaching USB
    owned.close()
    val order = inOrder(port, connection)
    order.verify(port).setDTR(false)
    order.verify(port).close()
    order.verify(connection).close()
  }

  @Test fun closeDuringDeviceOpenWaitsForTheJniStepToExit() = closeDuringStep("device")
  @Test fun closeDuringDriverOpenWaitsForClaimInterfaceToExit() = closeDuringStep("driver")
  @Test fun closeDuringLineCodingWaitsForTheControlTransferToExit() = closeDuringStep("coding")
  @Test fun closeDuringDtrAssertionWaitsForTheControlTransferToExit() = closeDuringStep("dtr")

  @Test fun connectionReleaseWaitsForTheShutdownDtrTransfer() {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val workers = Executors.newFixedThreadPool(2)
    `when`(manager.openDevice(device)).thenReturn(connection)
    adapter.open()
    doAnswer { entered.countDown(); release.await(); null }.`when`(port).setDTR(false)
    try {
      val close = workers.submit { adapter.close() }
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      verify(connection, never()).close()
      verify(port, never()).close()
      release.countDown()
      close.get(2, TimeUnit.SECONDS)
      val order = inOrder(port, connection)
      order.verify(port).setDTR(false)
      order.verify(port).close()
    } finally { release.countDown(); workers.shutdownNow(); workers.awaitTermination(2, TimeUnit.SECONDS) }
  }

  private fun closeDuringStep(step: String) {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val inJni = AtomicBoolean(false)
    val raced = AtomicBoolean(false)
    val workers = Executors.newFixedThreadPool(2)
    fun block() {
      inJni.set(true)
      entered.countDown()
      release.await()
      inJni.set(false)
    }
    `when`(manager.openDevice(device)).thenAnswer { if (step == "device") block(); connection }
    doAnswer { if (step == "driver") block(); null }.`when`(port).open(connection)
    doAnswer { if (step == "coding") block(); null }.`when`(port).setParameters(anyInt(), anyInt(), anyInt(), anyInt())
    doAnswer { if (step == "dtr") block(); null }.`when`(port).setDTR(true)
    doAnswer { if (inJni.get()) raced.set(true); null }.`when`(connection).close()
    doAnswer { if (inJni.get()) raced.set(true); null }.`when`(port).close()
    try {
      val open = workers.submit { runCatching { adapter.open() } }
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      val close = workers.submit { adapter.close() }
      assertFalse("setup owns the connection until the JNI call exits", close.isDone)
      Thread.sleep(150)
      assertFalse("native connection cannot be freed under setup", raced.get())
      release.countDown()
      open.get(2, TimeUnit.SECONDS)
      close.get(2, TimeUnit.SECONDS)
      assertFalse(raced.get())
      verify(connection, atLeastOnce()).close()
    } finally { release.countDown(); workers.shutdownNow(); workers.awaitTermination(2, TimeUnit.SECONDS) }
  }

  @Test fun aStaleAttachmentCannotOpenTheDevice() {
    valid.set(false)
    assertThrows(IOException::class.java) { adapter.open() }
    verifyNoInteractions(manager, port)
  }

  @Test fun invalidationDuringDeviceOpenPreventsDriverOpenAndLineCoding() {
    `when`(manager.openDevice(device)).thenAnswer { valid.set(false); connection }
    assertThrows(IOException::class.java) { adapter.open() }
    verify(connection).close()
    verify(port, never()).open(connection)
    verify(port, never()).setParameters(anyInt(), anyInt(), anyInt(), anyInt())
    verify(port, never()).setDTR(true)
  }

  @Test fun invalidationDuringDriverOpenPreventsConfigurationAndDtr() {
    `when`(manager.openDevice(device)).thenReturn(connection)
    doAnswer { valid.set(false); null }.`when`(port).open(connection)
    assertThrows(IOException::class.java) { adapter.open() }
    verify(port, never()).setParameters(anyInt(), anyInt(), anyInt(), anyInt())
    verify(port, never()).setDTR(true)
    verify(connection, atLeastOnce()).close()
  }

  @Test fun normalOpenUses1152008N1AndCloseResetsDtrBeforeRelease() {
    `when`(manager.openDevice(device)).thenReturn(connection)
    adapter.open()
    verify(port).setParameters(115200, 8, 1, 0)
    verify(port).setDTR(true)
    adapter.close()
    adapter.close()
    val order = inOrder(port, connection)
    order.verify(port).setDTR(false)
    order.verify(port).close()
    order.verify(connection).close()
    verify(connection, times(1)).close()
  }
}
