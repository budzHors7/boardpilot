package expo.modules.boardpilotusb

import com.facebook.react.bridge.JavaScriptContextHolder
import java.io.IOException
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.Executors

// Owns attachment epochs, the single session slot, admission, and event ordering.
// All transitions are serialized; port I/O never runs under this monitor.
internal class UsbSerialController(
  private val onState: (UsbSerialStatePacket) -> Unit,
  private val onData: (UsbSerialDataPacket) -> Boolean,
  private val onDevicesChanged: (String) -> Unit,
  private val onUnregister: () -> Unit,
  private val delivery: UsbSerialDeliveryWindow = UsbSerialDeliveryWindow(),
  private val supervisor: UsbTransportSupervisor = UsbTransportSupervisor(),
) {
  private class Active(val device: UsbDeviceIdentity) {
    val id = UUID.randomUUID().toString()
    lateinit var session: UsbSerialSession
    val connected = UsbOperation<String>()
    var readRuntime: JavaScriptContextHolder? = null
    var dataSequence = 0
    var stateSequence = 0
    var state = "connecting"
    var finalState = "disconnected"
    var finalReason: String? = null
    var reportedDetach = false
    var observedClose: UsbOperation<Unit>? = null
  }

  val permission = UsbPermissionController(UsbDispatch::deliver)
  private val lock = Object()
  private val listed = mutableMapOf<String, UsbDeviceIdentity>()
  private var nextGeneration = 1L
  private var active: Active? = null
  @Volatile private var destroyed = false
  private val events = Executors.newSingleThreadExecutor { task ->
    Thread(task, "BoardPilotUsbEvents").apply { isDaemon = true }
  }
  private var notifyPending = false
  private var scheduledNotice: Any? = null
  private var admittedNotice: String? = null
  private var descriptors = emptyList<Map<String, Any?>>()
  private val onSlotReleased: () -> Unit = { synchronized(lock) { flushDevices() } }
  private var packetRuntime: JavaScriptContextHolder? = null
  private var dataObserved = false
  private var destruction: UsbOperation<Unit>? = null
  private var unregisterScheduled = false

  @Suppress("UNUSED_PARAMETER")
  fun updateDevices(
    devices: List<UsbDeviceIdentity>,
    attached: UsbDeviceIdentity? = null,
    detached: UsbDeviceIdentity? = null,
    notify: Boolean = true,
    descriptors: Map<String, Map<String, Any?>> = emptyMap(),
  ) = synchronized(lock) {
    // A destroyed module retains its attach/detach observer while it owns a handle.
    if (destroyed && active == null) return
    if (detached != null && listed[detached.deviceName]?.sameDescriptors(detached) == true) {
      listed.remove(detached.deviceName)
    }
    val observed = devices.filterNot { detached?.sameDescriptors(it) == true }.associateBy { it.deviceName }
    listed.keys.retainAll(observed.keys)
    observed.values.forEach { raw ->
      val old = listed[raw.deviceName]
      if (old == null || !old.sameDescriptors(raw)) {
        listed[raw.deviceName] = raw.copy(attachmentGeneration = nextGeneration++)
      }
    }
    if (!destroyed) {
      // Snapshot exactly the reconciled attachments. A late event must never
      // enumerate a newer Android device list outside the teardown barrier.
      this.descriptors = listed.values.sortedBy { it.deviceId }.mapNotNull { descriptors[it.deviceName] }
      if (notify) admittedNotice = null
      notifyPending = notifyPending || notify
      permission.devicesChanged(listed.values.toList())
    }
    active?.takeIf { !current(it.device) && !it.reportedDetach }?.let {
      it.reportedDetach = true
      close(it, "disconnected", "device-detached", retry = true)
    }
    flushDevices()
  }

  fun devices(): List<UsbDeviceIdentity> = synchronized(lock) { listed.values.toList() }
  fun scanForNotice(token: String): List<Map<String, Any?>>? = synchronized(lock) {
    if (destroyed || admittedNotice != token || active?.state == "closing") return null
    if (!supervisor.canNotify(active?.id, onSlotReleased)) {
      admittedNotice = null
      notifyPending = true
      return null
    }
    descriptors
  }
  fun currentDevice(raw: UsbDeviceIdentity): UsbDeviceIdentity? = synchronized(lock) {
    listed[raw.deviceName]?.takeIf { it.sameDescriptors(raw) && !destroyed }
  }
  fun isCurrent(device: UsbDeviceIdentity): Boolean = synchronized(lock) { !destroyed && current(device) }
  fun isAttached(device: UsbDeviceIdentity): Boolean = synchronized(lock) { current(device) }
  private fun current(device: UsbDeviceIdentity) = listed[device.deviceName] == device

  fun connect(device: UsbDeviceIdentity, port: UsbSerialPortIo): UsbOperation<String> = synchronized(lock) {
    if (destroyed || !current(device)) return failed(IOException("USB attachment is no longer current."))
    active?.let(::finishClose)
    if (active != null) return failed(UsbWriteRejectedException("USB session is occupied."))
    val entry = Active(device)
    entry.session = UsbSerialSession(port, onData = { receive(entry, it) }, onError = {})
    if (!supervisor.acquire(entry.id, entry.session.termination, { cleanupStatus(entry) }, {
        synchronized(lock) {
          if (entry.session.termination.isDone) UsbOperation.completedFuture(Unit)
          else close(entry, "disconnected", retry = true)
        }
      })) return failed(UsbWriteRejectedException("USB session is occupied."))
    entry.session.termination.observe { _, _ -> synchronized(lock) { finishClose(entry) } }
    entry.session.failure.observe { error, _ -> synchronized(lock) {
      if (active === entry && error != null) {
        close(entry, "error", if (error is UsbPortWriteException) "write-failed" else "read-failed")
      }
    } }
    active = entry
    emit(entry, "connecting")
    entry.connected.onCancelled { synchronized(lock) { close(entry, "disconnected") } }
    entry.session.openAsync().observe { _, error -> synchronized(lock) {
      if (active !== entry || entry.state != "connecting") return@observe
      if (error != null || !current(device) || destroyed) {
        close(entry, if (error == null) "disconnected" else "error", if (error == null) "device-detached" else "connect-failed")
      } else {
        entry.state = "connected"
        emit(entry, "connected")
        entry.connected.complete(entry.id)
      }
    } }
    entry.connected
  }

  fun setDataObserved(observed: Boolean) = synchronized(lock) {
    dataObserved = observed && !destroyed
    if (!dataObserved) closeIfReading()
  }

  fun setPacketRuntime(runtime: JavaScriptContextHolder?) = synchronized(lock) {
    if (packetRuntime !== runtime) closeIfReading()
    packetRuntime = if (destroyed) null else runtime
  }

  private fun closeIfReading() {
    active?.takeIf { it.readRuntime != null }?.let { close(it, "disconnected", "listener-removed") }
  }

  fun activateSession(sessionId: String): Boolean = synchronized(lock) {
    val entry = active ?: return false
    val runtime = packetRuntime ?: return false
    if (destroyed || !dataObserved || runtime.isDestroyed() || entry.id != sessionId ||
      entry.state != "connected" || !current(entry.device)) return false
    if (!entry.session.startReading()) return false
    entry.readRuntime = runtime
    true
  }

  fun write(data: ByteArray, sessionId: String): UsbOperation<Int> = synchronized(lock) {
    val entry = active
    if (destroyed || entry == null || entry.state != "connected" || entry.id != sessionId) {
      return failed(UsbWriteRejectedException("USB serial is not connected for this session."))
    }
    entry.session.submitWrite(data)
  }

  fun disconnect(sessionId: String): UsbOperation<Unit> {
    synchronized(lock) {
      val entry = active
      if (entry != null && entry.id == sessionId) {
        return close(entry, "disconnected", retry = true)
      }
    }
    return supervisor.retry(sessionId)
  }

  fun pull(runtime: JavaScriptContextHolder?, sessionId: String, sequence: Int, token: String, target: ByteBuffer): Int =
    synchronized(lock) {
      val entry = active ?: return 0
      if (destroyed || !dataObserved || runtime == null || packetRuntime !== runtime ||
        entry.readRuntime !== runtime || runtime.isDestroyed() || entry.id != sessionId ||
        entry.state != "connected" || !current(entry.device)) return 0
      delivery.pull(sessionId, sequence, token, target)
    }

  fun acknowledge(sessionId: String, sequence: Int, token: String) = synchronized(lock) {
    val acknowledged = !destroyed && active?.id == sessionId && delivery.acknowledge(sessionId, sequence, token)
    if (acknowledged) lock.notifyAll()
    acknowledged
  }
  fun deliveryStatus(sessionId: String? = null) = delivery.status(sessionId)
  fun cleanupStatus() = supervisor.status()

  fun destroy(): UsbOperation<Unit> = synchronized(lock) {
    destruction?.let { return it }
    destroyed = true
    notifyPending = false
    admittedNotice = null
    packetRuntime = null
    dataObserved = false
    supervisor.stopObservingRelease(onSlotReleased)
    permission.cancelAll()
    events.shutdown()
    val result = active?.let { close(it, "disconnected", retry = true) } ?: UsbOperation.completedFuture(Unit)
    destruction = result
    unregisterWhenReleased()
    result
  }

  private fun receive(entry: Active, bytes: ByteBuffer) {
    synchronized(lock) {
      val sequence = entry.dataSequence + 1
      while (!destroyed && active === entry && entry.state == "connected" && current(entry.device)) {
        val runtime = entry.readRuntime ?: return
        if (runtime.isDestroyed()) {
          close(entry, "disconnected", "listener-removed")
          return
        }
        val token = delivery.reserve(entry.id, entry.device.deviceId, sequence, bytes)
        if (token != null) {
          entry.dataSequence = sequence
          events.execute { deliver(entry, token) }
          return
        }
        // Keep this chunk in the reader's scratch buffer and pause USB reads.
        // ACK and teardown wake the reader. The timed wake also checks runtime retirement.
        lock.wait(250L)
      }
    }
  }

  private fun deliver(entry: Active, token: String) {
    val packet = delivery.beginSend(token) ?: return
    val sent = try { onData(packet) } catch (_: Exception) { false }
    if (!sent) {
      synchronized(lock) { if (active === entry) close(entry, "error", "read-failed") }
    }
  }

  private fun close(entry: Active, state: String, reason: String? = null, retry: Boolean = false): UsbOperation<Unit> {
    if (active !== entry) return UsbOperation.completedFuture(Unit)
    if (entry.state != "closing") {
      entry.state = "closing"
      // Requeue an admitted device notice behind the terminal state after physical release.
      scheduledNotice = null
      if (admittedNotice != null) notifyPending = true
      admittedNotice = null
      entry.finalState = state
      entry.finalReason = reason
      delivery.cancelSession(entry.id)
      lock.notifyAll()
      entry.connected.completeExceptionally(IOException("USB connection closed before completion."))
    }
    val attempt = entry.session.requestClose(retry)
    if (entry.observedClose !== attempt) {
      entry.observedClose = attempt
      attempt.observe { _, error -> synchronized(lock) {
        if (active === entry && error != null && !attempt.isCancelled) emit(entry, "error", "close-timeout")
      } }
    }
    finishClose(entry)
    return attempt
  }

  private fun finishClose(entry: Active) {
    if (active !== entry || entry.state != "closing" || !entry.session.termination.isDone) return
    active = null
    supervisor.released(entry.id, cleanupStatus(entry))
    emit(entry, entry.finalState, entry.finalReason)
    flushDevices()
    unregisterWhenReleased()
  }

  private fun cleanupStatus(entry: Active): UsbCleanupStatus {
    val progress = entry.session.cleanupProgress()
    return UsbCleanupStatus(entry.id, progress.state, progress.attempts, progress.retryPending,
      progress.nativeCallActive, destroyed, progress.lastFailure)
  }

  private fun unregisterWhenReleased() {
    if (destroyed && active == null && !unregisterScheduled) {
      unregisterScheduled = true
      UsbDispatch.cleanup.execute(onUnregister)
    }
  }

  private fun flushDevices() {
    if (scheduledNotice != null || !canNotifyDevices()) return
    val notice = Any()
    scheduledNotice = notice
    events.execute {
      val token = synchronized(lock) {
        if (scheduledNotice !== notice) return@execute
        scheduledNotice = null
        if (!canNotifyDevices()) return@execute
        notifyPending = false
        UUID.randomUUID().toString().also { admittedNotice = it }
      }
      onDevicesChanged(token)
    }
  }

  private fun canNotifyDevices() = !destroyed && notifyPending && active?.state != "closing" &&
    supervisor.canNotify(active?.id, onSlotReleased)

  private fun emit(entry: Active, state: String, reason: String? = null) {
    if (destroyed) return
    val packet = UsbSerialStatePacket(entry.id, ++entry.stateSequence, state, entry.device.deviceId, reason)
    events.execute { if (!destroyed) onState(packet) }
  }

  private fun <T : Any> failed(error: Exception) = UsbOperation<T>().apply { completeExceptionally(error) }
}
