package expo.modules.boardpilotusb

import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver

internal data class UsbDeviceIdentity(
  val deviceId: Int,
  val deviceName: String,
  val vendorId: Int,
  val productId: Int,
  val attachmentGeneration: Long = 0,
)

internal data class UsbInterfaceDescriptor(val interfaceClass: Int, val interfaceSubclass: Int)

internal data class UsbCdcPort(val index: Int, val count: Int)

internal object UsbDescriptorMapper {
  fun identity(device: UsbDevice) =
    UsbDeviceIdentity(device.deviceId, device.deviceName, device.vendorId, device.productId)

  fun interfaces(device: UsbDevice): List<UsbInterfaceDescriptor> =
    (0 until device.interfaceCount).map { index ->
      val usbInterface = device.getInterface(index)
      UsbInterfaceDescriptor(usbInterface.interfaceClass, usbInterface.interfaceSubclass)
    }

  fun descriptor(device: UsbDevice): Map<String, Any?> = mapOf(
    "deviceId" to device.deviceId,
    "vendorId" to device.vendorId,
    "productId" to device.productId,
    "manufacturerName" to runCatching { device.manufacturerName }.getOrNull(),
    "productName" to runCatching { device.productName }.getOrNull(),
    "interfaces" to interfaces(device).map {
      mapOf("interfaceClass" to it.interfaceClass, "interfaceSubclass" to it.interfaceSubclass)
    },
  )

  fun selectCdcPort(interfaces: List<UsbInterfaceDescriptor>, probedPorts: List<Int>): UsbCdcPort? {
    val hasControl = interfaces.any {
      it.interfaceClass == UsbConstants.USB_CLASS_COMM && it.interfaceSubclass == CdcAcmSerialDriver.USB_SUBCLASS_ACM
    }
    val hasData = interfaces.any { it.interfaceClass == UsbConstants.USB_CLASS_CDC_DATA }
    if (!hasControl || !hasData) return null

    // The driver numbers the real CDC functions from zero. A negative number is its fallback port.
    val ports = probedPorts.filter { it >= 0 }.distinct()
    val index = ports.minOrNull() ?: return null
    return UsbCdcPort(index, ports.size)
  }
}
