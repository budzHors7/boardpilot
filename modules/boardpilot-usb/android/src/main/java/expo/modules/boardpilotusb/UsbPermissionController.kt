package expo.modules.boardpilotusb

internal enum class UsbPermissionStatus { GRANTED, DENIED, DETACHED, REPLACED, UNSUPPORTED }
internal data class UsbPermissionOutcome(val status: UsbPermissionStatus, val deviceId: Int, val current: UsbDeviceIdentity?)

internal fun UsbDeviceIdentity.sameDescriptors(other: UsbDeviceIdentity) =
  copy(attachmentGeneration = 0) == other.copy(attachmentGeneration = 0)

internal class UsbPermissionController(private val deliver: (() -> Unit) -> Unit = { it() }) {
  private data class Pending(
    val token: String,
    val requested: UsbDeviceIdentity,
    val complete: (UsbPermissionOutcome) -> Unit,
  )
  private val lock = Any()
  private var pending: Pending? = null

  fun begin(token: String, requested: UsbDeviceIdentity, devices: List<UsbDeviceIdentity>, complete: (UsbPermissionOutcome) -> Unit): Boolean =
    synchronized(lock) {
      if (pending != null || requested !in devices) return false
      pending = Pending(token, requested, complete)
      true
    }

  fun result(token: String, reported: UsbDeviceIdentity, granted: Boolean, devices: List<UsbDeviceIdentity>) {
    val completion = synchronized(lock) {
      val request = pending ?: return
      if (token != request.token || !reported.sameDescriptors(request.requested)) return
      val outcome = missing(request, devices)
        ?: UsbPermissionOutcome(if (granted) UsbPermissionStatus.GRANTED else UsbPermissionStatus.DENIED, request.requested.deviceId, request.requested)
      pending = null
      request to outcome
    }
    deliver { completion.first.complete(completion.second) }
  }

  fun devicesChanged(devices: List<UsbDeviceIdentity>) {
    val completion = synchronized(lock) {
      val request = pending ?: return
      val outcome = missing(request, devices) ?: return
      pending = null
      request to outcome
    }
    deliver { completion.first.complete(completion.second) }
  }

  fun detached(device: UsbDeviceIdentity) {
    val request = synchronized(lock) {
      val request = pending ?: return
      if (!request.requested.sameDescriptors(device)) return
      pending = null
      request
    }
    deliver { request.complete(UsbPermissionOutcome(UsbPermissionStatus.DETACHED, request.requested.deviceId, null)) }
  }

  fun cancelAll() {
    val request = synchronized(lock) { pending.also { pending = null } } ?: return
    deliver { request.complete(UsbPermissionOutcome(UsbPermissionStatus.DETACHED, request.requested.deviceId, null)) }
  }
  fun cancel(token: String) = synchronized(lock) { if (pending?.token == token) pending = null }

  private fun missing(request: Pending, devices: List<UsbDeviceIdentity>): UsbPermissionOutcome? {
    if (request.requested in devices) return null
    // Only the observed address/generation proves replacement; VID/PID is not identity.
    val replacement = devices.firstOrNull {
      it.deviceName == request.requested.deviceName || it.deviceId == request.requested.deviceId
    }
    return UsbPermissionOutcome(
      if (replacement == null) UsbPermissionStatus.DETACHED else UsbPermissionStatus.REPLACED,
      request.requested.deviceId, replacement,
    )
  }
}
