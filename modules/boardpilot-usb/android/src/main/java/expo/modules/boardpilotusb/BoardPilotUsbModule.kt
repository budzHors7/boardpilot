package expo.modules.boardpilotusb

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.objects.ObjectDefinitionBuilder
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.typedarray.Uint8Array
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private enum class TreeRequest { Open }
private data class TreeSelection(val code: Int, val tree: Uri?)
private data class FirmwareDrive(val profile: String, val tree: Uri, val bootDevice: UsbDeviceIdentity)

private object OpenBootselTree : AppContextActivityResultContract<TreeRequest, TreeSelection> {
  override fun createIntent(context: Context, input: TreeRequest) =
    Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
    )

  override fun parseResult(input: TreeRequest, resultCode: Int, intent: Intent?) =
    TreeSelection(resultCode, intent?.data)
}

internal class UsbConnectionOptions : Record {
  @Field
  val baudRate: Int = UsbSerialSession.BAUD_RATE
}

internal fun ObjectDefinitionBuilder.observeSerialData(start: () -> Unit, stop: () -> Unit) {
  // SDK 58 EventEmitter.cpp invokes these first/last listener hooks inline.
  // Its ordinary Android OnStopObserving runs on the async module queue,
  // which would leave a synchronous pull possible immediately after removal.
  Function<Unit, String>("__expo_onStartListeningToEvent") { event ->
    if (event == "onSerialData") start()
  }.enumerable(false)
  Function<Unit, String>("__expo_onStopListeningToEvent") { event ->
    if (event == "onSerialData") stop()
  }.enumerable(false)
}

class BoardPilotUsbModule : Module() {
  private val probing = AtomicBoolean(false)
  private val destroyed = AtomicBoolean(false)
  private val selectedFirmwareDrive = AtomicReference<FirmwareDrive?>()
  private val activeFirmwareCopy = AtomicReference<AtomicBoolean?>()
  private lateinit var treePicker: AppContextActivityResultLauncher<TreeRequest, TreeSelection>
  private var permissionReply: CompletableDeferred<UsbPermissionOutcome>? = null
  private var unregisterReceivers: (() -> Unit)? = null
  private var usbHostSupported = false
  private val controller = UsbSerialController(
    onState = { packet ->
      if (!destroyed.get()) {
        val body = mutableMapOf<String, Any>(
          "sessionId" to packet.sessionId,
          "stateSequence" to packet.stateSequence,
          "state" to packet.state,
          "deviceId" to packet.deviceId,
        )
        packet.reason?.let { body["reason"] = it }
        sendEvent("onSerialStateChanged", body)
      }
    },
    onData = { packet ->
      if (destroyed.get()) {
        false
      } else {
        sendEvent("onSerialData", packet.metadata())
        true
      }
    },
    onDevicesChanged = { token ->
      if (!destroyed.get()) sendEvent("onUsbDevicesChanged", mapOf("token" to token))
    },
    onUnregister = { unregisterReceivers?.invoke(); unregisterReceivers = null },
    delivery = UsbSerialDeliveryWindow.process,
    supervisor = UsbTransportSupervisor.process,
  )

  override fun definition() = ModuleDefinition {
    Name("BoardPilotUsb")
    Events("onUsbDevicesChanged", "onSerialData", "onSerialStateChanged", "onFirmwareProgress")
    observeSerialData(start = {
      controller.setPacketRuntime(appContext.runtime.reactContext?.javaScriptContextHolder)
      controller.setDataObserved(true)
    }, stop = {
      controller.setDataObserved(false)
      controller.setPacketRuntime(null)
    })
    AsyncFunction("scan") { scanUsbDevices() }
    Function("scanForNotice") { token: String ->
      controller.scanForNotice(token)?.let { mapOf("supported" to usbHostSupported, "devices" to it) }
    }
    AsyncFunction("requestPermission") Coroutine { deviceId: Int ->
      withContext(Dispatchers.Main.immediate) { requestUsbPermission(deviceId) }
    }
    AsyncFunction("connect") Coroutine { deviceId: Int, options: UsbConnectionOptions ->
      withContext(Dispatchers.Main.immediate) { connectSerial(deviceId, options.baudRate) }
    }
    AsyncFunction("activateSession") { sessionId: String -> controller.activateSession(sessionId) }
    AsyncFunction("writeSession") { sessionId: String, data: ByteArray, promise: Promise ->
      writeSerial(data, promise, sessionId)
    }
    AsyncFunction("disconnectSession") Coroutine { sessionId: String ->
      controller.disconnect(sessionId).awaitUsb(cancelOnCancellation = false)
      Unit
    }
    // SDK 58 exposes a direct view into this JS-owned Uint8Array. Use it only
    // on this synchronous call stack, so teardown never races a queued byte copy.
    Function("pullSerialData") { sessionId: String, sequence: Int, token: String, target: Uint8Array ->
      if (destroyed.get()) 0 else controller.pull(
        appContext.runtime.reactContext?.javaScriptContextHolder, sessionId, sequence, token, target.toDirectBuffer(),
      )
    }
    AsyncFunction("acknowledgeSerialData") { sessionId: String, sequence: Int, token: String ->
      controller.acknowledge(sessionId, sequence, token)
    }
    Function("getDeliveryStatus") { deliveryStatus() }
    Function("getSessionDeliveryStatus") { sessionId: String -> deliveryStatus(sessionId) }
    Function("getCleanupStatus") {
      val status = controller.cleanupStatus()
      mapOf(
        "sessionId" to status.sessionId,
        "state" to status.state,
        "attempts" to status.attempts,
        "retryPending" to status.retryPending,
        "nativeCallActive" to status.nativeCallActive,
        "destroyRequested" to status.destroyRequested,
        "lastFailure" to status.lastFailure,
      )
    }
    RegisterActivityContracts { treePicker = registerForActivityResult(OpenBootselTree) }
    AsyncFunction("probeBootselTree") Coroutine { -> probeBootselTree() }
    AsyncFunction("getFirmwareManifest") Coroutine { profile: String ->
      withContext(Dispatchers.IO) { FirmwareAssetStore.load(appContext.applicationContext.assets, profile).spec.map() }
    }
    AsyncFunction("pickBootselTree") Coroutine { profile: String -> pickFirmwareDrive(profile) }
    AsyncFunction("installFirmware") Coroutine { profile: String, treeUri: String -> installFirmware(profile, treeUri) }
    Function("cancelFirmwareInstall") { activeFirmwareCopy.get()?.set(true); Unit }
    OnCreate {
      val context = appContext.applicationContext
      usbHostSupported = context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)
      updateDevices(usbManager(context)?.deviceList?.values.orEmpty())
      registerUsbReceivers(context)
    }
    OnDestroy {
      if (destroyed.compareAndSet(false, true)) {
        activeFirmwareCopy.get()?.set(true)
        selectedFirmwareDrive.set(null)
        controller.destroy()
        permissionReply?.cancel()
      }
    }
  }

  private fun currentBootDevice(context: Context): UsbDeviceIdentity? {
    val device = usbManager(context)?.deviceList?.values?.filter {
      it.vendorId == 0x2e8a && it.productId == 0x000f &&
        UsbDescriptorMapper.interfaces(it).any { intf -> intf.interfaceClass == UsbConstants.USB_CLASS_MASS_STORAGE }
    }?.singleOrNull() ?: return null
    return controller.currentDevice(UsbDescriptorMapper.identity(device))
  }

  private suspend fun pickFirmwareDrive(profile: String): Map<String, String> {
    if (!probing.compareAndSet(false, true)) return BootselVolume.rejected("A drive operation is already active.")
    selectedFirmwareDrive.set(null)
    val context = appContext.applicationContext
    return try {
      val bootDevice = withContext(Dispatchers.IO) {
        FirmwareAssetStore.load(context.assets, profile)
        currentBootDevice(context)
      } ?: return BootselVolume.rejected("Connect one RP2350 in BOOTSEL mode before choosing its drive.")
      val reply = withContext(Dispatchers.Main.immediate) { treePicker.launch(TreeRequest.Open) }
      BootselVolume.pickerError(reply.code, reply.tree != null) ?: withContext(Dispatchers.IO) {
        val tree = requireNotNull(reply.tree)
        val evidence = BootselVolume.validateEvidence(BootselVolume.openTree(context, tree))
        if (currentBootDevice(context) != bootDevice || destroyed.get()) {
          BootselVolume.rejected("The RP2350 was disconnected. Select the drive again.")
        } else {
          selectedFirmwareDrive.set(FirmwareDrive(profile, tree, bootDevice))
          mapOf("status" to "selected", "treeUri" to tree.toString(), "info" to evidence.info)
        }
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      BootselVolume.rejected(e.message ?: "Android could not verify the firmware or drive.")
    } finally {
      probing.set(false)
    }
  }

  private suspend fun installFirmware(profile: String, treeUri: String): Map<String, String> {
    if (!probing.compareAndSet(false, true)) return BootselVolume.rejected("A drive operation is already active.")
    val canceled = AtomicBoolean(false)
    activeFirmwareCopy.set(canceled)
    return try {
      val chosen = selectedFirmwareDrive.getAndSet(null)
      if (chosen == null || chosen.profile != profile || chosen.tree.toString() != treeUri) {
        return BootselVolume.rejected("Choose and verify the RP2350 drive again.")
      }
      withContext(Dispatchers.IO) {
        val context = appContext.applicationContext
        val image = FirmwareAssetStore.load(context.assets, profile)
        val drive = BootselVolume.openTree(context, chosen.tree)
        val children = drive.children()
        BootselVolume.validateEvidence(drive, children)
        check(children.none { it.name.equals(image.filename, ignoreCase = true) }) {
          "The firmware filename already exists on this drive. Re-enter BOOTSEL and select the drive again."
        }
        fun progress(count: Int) {
          if (destroyed.get()) return
          sendEvent("onFirmwareProgress", mapOf(
            "profileId" to profile, "transferredBytes" to count, "totalBytes" to image.bytes.size,
            "phase" to if (count == image.bytes.size) "closing" else "copying",
          ))
        }
        val status = transferFirmware(image.bytes, {
          check(currentBootDevice(context) == chosen.bootDevice) { "The selected RP2350 is no longer attached." }
          val id = drive.create(image.filename)
          check(children.none { it.id == id } && drive.name(id) == image.filename) { "Android did not create the expected firmware file." }
          drive.openOutput(id)
        }, { canceled.get() || destroyed.get() }, ::progress)
        mapOf("status" to status)
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      BootselVolume.rejected(e.message ?: "Android could not write the firmware file.")
    } finally {
      activeFirmwareCopy.compareAndSet(canceled, null)
      probing.set(false)
    }
  }

  private fun writeSerial(data: ByteArray, promise: Promise, sessionId: String) {
    controller.write(data, sessionId).whenComplete { count, error ->
      if (!destroyed.get()) {
        if (error == null) promise.resolve(count)
        else promise.reject("ERR_USB_WRITE", error.message, error)
      }
    }
  }

  private fun deliveryStatus(sessionId: String? = null): Map<String, Int> {
    val status = controller.deliveryStatus(sessionId)
    return mapOf(
      "capacity" to status.capacity,
      "outstandingChunks" to status.outstandingChunks,
      "quarantinedChunks" to status.quarantinedChunks,
      "retainedByteArrayBudget" to status.retainedByteArrayBudget,
    )
  }

  private suspend fun probeBootselTree(): Map<String, String> {
    if (!probing.compareAndSet(false, true)) return BootselVolume.rejected("A drive check is already open.")
    return try {
      val selection = withContext(Dispatchers.Main.immediate) { treePicker.launch(TreeRequest.Open) }
      BootselVolume.pickerError(selection.code, selection.tree != null) ?: withContext(Dispatchers.IO) {
        BootselVolume.checkTree(appContext.applicationContext, requireNotNull(selection.tree))
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      BootselVolume.rejected("Android could not complete the drive check. ${e.localizedMessage.orEmpty()}".trim())
    } finally {
      probing.set(false)
    }
  }

  private fun updateDevices(
    devices: Collection<UsbDevice>,
    attached: UsbDeviceIdentity? = null,
    detached: UsbDeviceIdentity? = null,
    notify: Boolean = false,
  ) {
    controller.updateDevices(
      devices.map(UsbDescriptorMapper::identity), attached, detached, notify,
      devices.associate { it.deviceName to UsbDescriptorMapper.descriptor(it) },
    )
  }

  private fun scanUsbDevices(): Map<String, Any> {
    val context = appContext.applicationContext
    val supported = context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)
    val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
    val devices = if (supported && usbManager != null) {
      usbManager.deviceList.values
        .sortedBy { it.deviceId }
        .map(UsbDescriptorMapper::descriptor)
    } else {
      emptyList()
    }

    return mapOf(
      "supported" to supported,
      "devices" to devices,
    )
  }

  private suspend fun requestUsbPermission(deviceId: Int): Map<String, Any?> {
    check(!destroyed.get()) { "USB transport is closed." }
    if (permissionReply != null) {
      throw CodedException("ERR_USB_PERMISSION_BUSY", "A USB permission request is already open.", null)
    }
    val context = appContext.applicationContext
    val manager = usbManager(context)
      ?: return permissionResult(UsbPermissionStatus.UNSUPPORTED, deviceId)
    val devices = manager.deviceList.values
    updateDevices(devices)
    val device = devices.firstOrNull { it.deviceId == deviceId }
      ?: return permissionResult(UsbPermissionStatus.DETACHED, deviceId)
    val identity = requireNotNull(controller.currentDevice(UsbDescriptorMapper.identity(device)))
    if (UsbCdcProbe.select(device) == null) return permissionResult(UsbPermissionStatus.UNSUPPORTED, deviceId, device)
    if (manager.hasPermission(device)) return permissionResult(UsbPermissionStatus.GRANTED, deviceId, device)

    val token = UUID.randomUUID().toString()
    val result = CompletableDeferred<UsbPermissionOutcome>()
    val request = Intent(permissionAction(context)).setPackage(context.packageName)
      .setData(Uri.fromParts(PERMISSION_SCHEME, token, null))
    // UsbManager fills in EXTRA_DEVICE and EXTRA_PERMISSION_GRANTED when sending this intent.
    val mutability = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    val callback = PendingIntent.getBroadcast(context, 0, request, PendingIntent.FLAG_ONE_SHOT or mutability)
    try {
      check(controller.permission.begin(token, identity, controller.devices(), result::complete))
      permissionReply = result
      manager.requestPermission(device, callback)
      val outcome = withTimeoutOrNull(PERMISSION_TIMEOUT_MS) { result.await() }
        ?: throw CodedException("ERR_USB_PERMISSION_TIMEOUT", "Android did not return a USB permission result.", null)
      val current = outcome.current?.takeIf(controller::isCurrent)?.let { identity ->
        manager.deviceList[identity.deviceName]?.takeIf { UsbDescriptorMapper.identity(it).sameDescriptors(identity) }
      }
      val status = if (current == null && outcome.status == UsbPermissionStatus.GRANTED) {
        UsbPermissionStatus.DETACHED
      } else {
        outcome.status
      }
      return permissionResult(status, outcome.deviceId, current)
    } finally {
      controller.permission.cancel(token)
      permissionReply = null
      callback.cancel()
    }
  }

  private fun permissionResult(status: UsbPermissionStatus, deviceId: Int, device: UsbDevice? = null) = mapOf(
    "status" to status.name.lowercase(),
    "deviceId" to deviceId,
    "device" to device?.let(UsbDescriptorMapper::descriptor),
  )

  private fun usbManager(context: Context): UsbManager? =
    context.getSystemService(UsbManager::class.java)
      ?.takeIf { context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST) }

  private suspend fun connectSerial(deviceId: Int, baudRate: Int): Map<String, Any> {
    check(!destroyed.get()) { "USB transport is closed." }
    require(baudRate == UsbSerialSession.BAUD_RATE) { "USB CDC requires 115200 baud." }
    val manager = usbManager(appContext.applicationContext) ?: throw CodedException("ERR_USB_UNSUPPORTED", "USB host is unavailable.", null)
    val devices = manager.deviceList.values
    updateDevices(devices)
    val device = devices.firstOrNull { it.deviceId == deviceId } ?: throw CodedException("ERR_USB_DETACHED", "USB device is detached.", null)
    val identity = controller.currentDevice(UsbDescriptorMapper.identity(device)) ?: throw CodedException("ERR_USB_DETACHED", "USB attachment changed.", null)
    val (selection, port) = UsbCdcProbe.select(device) ?: throw CodedException("ERR_USB_UNSUPPORTED", "No CDC ACM port.", null)
    if (!manager.hasPermission(device)) throw CodedException("ERR_USB_PERMISSION_REQUIRED", "USB permission is required.", null)
    val io = UsbAndroidCdcPort(manager, device, port, canReset = {
      controller.isAttached(identity) &&
        manager.deviceList[identity.deviceName]?.let(UsbDescriptorMapper::identity)?.sameDescriptors(identity) == true
    }) {
      controller.isCurrent(identity) &&
        manager.deviceList[identity.deviceName]?.let(UsbDescriptorMapper::identity)?.sameDescriptors(identity) == true
    }
    // Cancellation belongs to this connect future; the controller closes its
    // captured entry without disconnecting a subsequent session.
    val sessionId = controller.connect(identity, io).awaitUsb()
    return mapOf("sessionId" to sessionId, "deviceId" to deviceId, "portIndex" to selection.index, "portCount" to selection.count,
      "baudRate" to baudRate, "vendorId" to identity.vendorId, "productId" to identity.productId, "transport" to "usb-cdc")
  }

  private fun permissionAction(context: Context) = context.packageName + ".boardpilotusb.USB_PERMISSION"

  private fun registerUsbReceivers(context: Context) {
    val devices = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        val raw = intent.usbDevice()?.let(UsbDescriptorMapper::identity)
        updateDevices(
          usbManager(context)?.deviceList?.values.orEmpty(),
          attached = raw?.takeIf { intent.action == UsbManager.ACTION_USB_DEVICE_ATTACHED },
          detached = raw?.takeIf { intent.action == UsbManager.ACTION_USB_DEVICE_DETACHED },
          notify = true,
        )
      }
    }
    val permissions = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        if (destroyed.get()) return
        val token = intent.data?.schemeSpecificPart ?: return
        val reported = intent.usbDevice() ?: return
        val manager = usbManager(context) ?: return
        val listed = manager.deviceList
        updateDevices(listed.values)
        val current = listed[reported.deviceName]
        val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false) &&
          current != null && UsbDescriptorMapper.identity(current).sameDescriptors(UsbDescriptorMapper.identity(reported)) && manager.hasPermission(current)
        controller.permission.result(token, UsbDescriptorMapper.identity(reported), granted, controller.devices())
      }
    }
    val deviceFilter = IntentFilter().apply {
      addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
      addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
    }
    val permissionFilter = IntentFilter(permissionAction(context)).apply { addDataScheme(PERMISSION_SCHEME) }
    ContextCompat.registerReceiver(context, devices, deviceFilter, ContextCompat.RECEIVER_EXPORTED)
    try {
      ContextCompat.registerReceiver(context, permissions, permissionFilter, ContextCompat.RECEIVER_NOT_EXPORTED)
    } catch (error: Exception) { context.unregisterReceiver(devices); throw error }
    unregisterReceivers = { context.unregisterReceiver(permissions); context.unregisterReceiver(devices) }
  }

  private fun Intent.usbDevice(): UsbDevice? = IntentCompat.getParcelableExtra(this, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)

  private suspend fun <T : Any> UsbOperation<T>.awaitUsb(cancelOnCancellation: Boolean = true): T = suspendCancellableCoroutine { continuation ->
    whenComplete { value, error ->
      if (error == null) continuation.resume(requireNotNull(value)) else continuation.resumeWithException(error)
    }
    if (cancelOnCancellation) continuation.invokeOnCancellation { cancel(true) }
  }

  companion object {
    private const val PERMISSION_SCHEME = "boardpilot-usb-permission"
    private const val PERMISSION_TIMEOUT_MS = 120_000L
  }
}
