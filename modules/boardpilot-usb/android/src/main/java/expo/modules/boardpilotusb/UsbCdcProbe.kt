package expo.modules.boardpilotusb

import android.hardware.usb.UsbDevice
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort

internal object UsbCdcProbe {
  fun select(device: UsbDevice): Pair<UsbCdcPort, UsbSerialPort>? {
    if (!CdcAcmSerialDriver.probe(device)) return null
    val ports = CdcAcmSerialDriver(device).ports
    val selected = UsbDescriptorMapper.selectCdcPort(UsbDescriptorMapper.interfaces(device), ports.map { it.portNumber }) ?: return null
    return selected to ports.first { it.portNumber == selected.index }
  }
}
