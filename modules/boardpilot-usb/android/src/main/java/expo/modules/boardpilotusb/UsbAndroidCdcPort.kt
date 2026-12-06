package expo.modules.boardpilotusb

import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import com.hoho.android.usbserial.driver.UsbSerialPort
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

internal class UsbAndroidCdcPort(
  private val manager: UsbManager,
  private val device: UsbDevice,
  private val port: UsbSerialPort,
  private val canReset: (() -> Boolean)? = null,
  private val isCurrent: () -> Boolean,
) : UsbSerialPortIo {
  private val cancelled = AtomicBoolean(false)
  // Setup and teardown own the handle exclusively. Read and write hold shared
  // ownership through the driver's complete JNI path, including GET_STATUS.
  private val ownership = ReentrantReadWriteLock(true)
  private var connection: UsbDeviceConnection? = null
  private var driverOpened = false

  override fun open() = ownership.write {
    validate()
    connection = manager.openDevice(device) ?: throw IOException("Device unavailable")
    try {
      validate()
      port.open(requireNotNull(connection))
      driverOpened = true
      validate()
      port.setParameters(115200, UsbSerialPort.DATABITS_8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
      validate()
      port.dtr = true
      validate()
    } catch (error: Exception) {
      try {
        release()
      } catch (cleanup: Exception) {
        error.addSuppressed(cleanup)
      }
      throw error
    }
  }

  override fun read(bytes: ByteArray, timeoutMs: Int) = ownership.read { validate(); port.read(bytes, timeoutMs) }
  override fun write(bytes: ByteArray, timeoutMs: Int) = writeGuarded(bytes) { timeoutMs }
  override fun writeGuarded(bytes: ByteArray, beginIo: () -> Int) = ownership.read {
    validate()
    port.write(bytes, beginIo())
  }

  override fun close() {
    cancelled.set(true)
    ownership.write { release() }
  }

  // Called only by the setup owner. The pinned driver's DTR transfer has a 5000 ms
  // native timeout. The 1000 ms caller deadline quarantines the slot if this stalls;
  // failure retains the connection, so reconnect cannot inherit firmware state.
  private fun release() {
    val owned = connection ?: return
    if (driverOpened && (canReset?.invoke() ?: isCurrent())) port.dtr = false
    if (driverOpened) {
      port.close()
      driverOpened = false
    }
    owned.close()
    connection = null
  }

  private fun validate() {
    if (cancelled.get() || !isCurrent()) throw IOException("USB attachment is no longer current.")
  }
}
