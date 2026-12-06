package expo.modules.boardpilotusb

import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbInterface
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver
import org.junit.Assert.*
import org.junit.Test
import org.mockito.Mockito.*

class UsbCdcProbeTest {
  @Test fun probesThePinnedDriverForACompositeDeviceAndUsesItsRealPort() {
    val device = device(3 to 1, 2 to 2, 10 to 0, 8 to 6)
    val (selection, port) = requireNotNull(UsbCdcProbe.select(device))
    assertEquals(UsbCdcPort(0, 1), selection)
    assertTrue(port.driver is CdcAcmSerialDriver)
    assertSame(device, port.driver.device)
    assertEquals(0, port.portNumber)
  }

  @Test fun countsRealCdcPortsWithoutCountingOtherCompositeInterfaces() {
    val (selection, port) = requireNotNull(UsbCdcProbe.select(device(2 to 2, 10 to 0, 3 to 0, 2 to 2, 10 to 0)))
    assertEquals(UsbCdcPort(0, 2), selection)
    assertEquals(2, port.driver.ports.size)
  }

  @Test fun rejectsMissingDataOrControlAndTheDriversFallbackPort() {
    assertNull(UsbCdcProbe.select(device(2 to 2)))
    assertNull(UsbCdcProbe.select(device(8 to 6, 10 to 0)))
    assertNull(UsbCdcProbe.select(device(2 to 1, 10 to 0)))
  }

  private fun device(vararg descriptors: Pair<Int, Int>): UsbDevice {
    val device = mock(UsbDevice::class.java)
    `when`(device.interfaceCount).thenReturn(descriptors.size)
    descriptors.forEachIndexed { index, (type, subclass) ->
      val item = mock(UsbInterface::class.java)
      `when`(item.interfaceClass).thenReturn(type)
      `when`(item.interfaceSubclass).thenReturn(subclass)
      `when`(device.getInterface(index)).thenReturn(item)
    }
    return device
  }
}
