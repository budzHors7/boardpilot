package expo.modules.boardpilotusb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UsbDescriptorMapperTest {
  private val hid = UsbInterfaceDescriptor(3, 1)
  private val cdcControl = UsbInterfaceDescriptor(2, 2)
  private val cdcData = UsbInterfaceDescriptor(10, 0)
  private val storage = UsbInterfaceDescriptor(8, 6)

  @Test
  fun selectsTheProbedCdcPortOfACompositeDevice() {
    assertEquals(
      UsbCdcPort(0, 1),
      UsbDescriptorMapper.selectCdcPort(listOf(hid, cdcControl, cdcData, storage), listOf(0)),
    )
  }

  @Test
  fun selectsTheLowestPortNumberAndReportsTheCdcPortCount() {
    assertEquals(
      UsbCdcPort(0, 2),
      UsbDescriptorMapper.selectCdcPort(listOf(cdcControl, cdcData, cdcControl, cdcData), listOf(1, 0)),
    )
  }

  @Test
  fun requiresARealProbedDriverPortEvenWithCdcDescriptors() {
    assertNull(UsbDescriptorMapper.selectCdcPort(listOf(cdcControl, cdcData), emptyList()))
    assertNull(UsbDescriptorMapper.selectCdcPort(listOf(cdcControl, cdcData), listOf(-1)))
    assertNull(UsbDescriptorMapper.selectCdcPort(listOf(cdcControl), listOf(0)))
    assertNull(UsbDescriptorMapper.selectCdcPort(listOf(storage), listOf(0)))
  }
}
