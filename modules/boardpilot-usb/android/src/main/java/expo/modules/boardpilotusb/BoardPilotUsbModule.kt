package expo.modules.boardpilotusb

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BoardPilotUsbModule : Module() {
  private var usbReceiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("BoardPilotUsb")

    Events("onUsbDevicesChanged")

    AsyncFunction("scan") {
      scanUsbDevices()
    }

    OnStartObserving("onUsbDevicesChanged") {
      registerUsbReceiver()
    }

    OnStopObserving("onUsbDevicesChanged") {
      unregisterUsbReceiver()
    }

    OnDestroy {
      unregisterUsbReceiver()
    }

    OnStopObserving("onUsbDevicesChanged") {
      unregisterUsbReceiver()
    }

    OnDestroy {
      unregisterUsbReceiver()
    }
  }

  private fun scanUsbDevices(): Map<String, Any> {
    val context = appContext.applicationContext
    val supported = context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)
    val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
    val devices = if (supported && usbManager != null) {
      usbManager.deviceList.values
        .sortedBy { it.deviceId }
        .map(::deviceDescriptor)
    } else {
      emptyList()
    }

    return mapOf(
      "supported" to supported,
      "devices" to devices,
    )
  }

  private fun deviceDescriptor(device: UsbDevice): Map<String, Any?> {
    val interfaces = (0 until device.interfaceCount).map { index ->
      val usbInterface = device.getInterface(index)
      mapOf(
        "interfaceClass" to usbInterface.interfaceClass,
        "interfaceSubclass" to usbInterface.interfaceSubclass,
      )
    }

    return mapOf(
      "deviceId" to device.deviceId,
      "vendorId" to device.vendorId,
      "productId" to device.productId,
      "manufacturerName" to runCatching { device.manufacturerName }.getOrNull(),
      "productName" to runCatching { device.productName }.getOrNull(),
      "interfaces" to interfaces,
    )
  }

  private fun registerUsbReceiver() {
    if (usbReceiver != null) {
      return
    }

    val context = appContext.applicationContext
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        sendEvent("onUsbDevicesChanged")
      }
    }
    val filter = IntentFilter().apply {
      addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
      addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
    }

    ContextCompat.registerReceiver(
      context,
      receiver,
      filter,
      ContextCompat.RECEIVER_EXPORTED,
    )
    usbReceiver = receiver
  }

  private fun unregisterUsbReceiver() {
    val receiver = usbReceiver ?: return
    runCatching {
      appContext.applicationContext.unregisterReceiver(receiver)
    }
    usbReceiver = null
  }
}
