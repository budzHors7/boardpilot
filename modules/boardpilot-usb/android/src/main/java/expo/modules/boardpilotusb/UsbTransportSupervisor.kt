package expo.modules.boardpilotusb

import java.io.IOException

internal data class UsbCleanupStatus(
  val sessionId: String?,
  val state: String,
  val attempts: Int,
  val retryPending: Boolean,
  val nativeCallActive: Boolean,
  val destroyRequested: Boolean,
  val lastFailure: String?,
)

// The handle owner and its cleanup hooks survive the Expo module that opened it.
internal class UsbTransportSupervisor {
  private class Owner(
    val id: String,
    val termination: UsbOperation<Unit>,
    val status: () -> UsbCleanupStatus,
    val retry: () -> UsbOperation<Unit>,
  )

  private val lock = Any()
  private var owner: Owner? = null
  private var last = UsbCleanupStatus(null, "idle", 0, false, false, false, null)
  private val releaseObservers = mutableSetOf<() -> Unit>()

  fun acquire(
    sessionId: String,
    termination: UsbOperation<Unit>,
    status: () -> UsbCleanupStatus,
    retry: () -> UsbOperation<Unit>,
  ): Boolean = synchronized(lock) {
    if (owner?.termination?.isDone == false) return false
    // The physical operation can settle before its controller's release observer runs.
    if (owner != null) wakeReleaseObservers()
    owner = Owner(sessionId, termination, status, retry)
    true
  }

  fun released(sessionId: String, status: UsbCleanupStatus) = synchronized(lock) {
    if (owner?.id == sessionId && owner?.termination?.isDone == true) {
      owner = null
      last = status
      wakeReleaseObservers()
    }
  }

  // Register and inspect the slot together so a release between them cannot be missed.
  fun canNotify(localSessionId: String?, onReleased: () -> Unit): Boolean = synchronized(lock) {
    val held = owner ?: return true
    if (held.id == localSessionId || held.termination.isDone) return true
    releaseObservers.add(onReleased)
    false
  }

  fun stopObservingRelease(observer: () -> Unit) = synchronized(lock) { releaseObservers.remove(observer) }

  private fun wakeReleaseObservers() {
    releaseObservers.forEach { UsbDispatch.control.execute(it) }
    releaseObservers.clear()
  }

  fun status(): UsbCleanupStatus {
    val (current, previous) = synchronized(lock) { owner to last }
    return current?.status?.invoke() ?: previous
  }

  fun retry(sessionId: String): UsbOperation<Unit> {
    val (current, previous) = synchronized(lock) { owner to last }
    if (current?.id == sessionId && current.status().state in listOf("closing", "quarantined", "released")) {
      return current.retry()
    }
    if (current == null && previous.sessionId == sessionId) return UsbOperation.completedFuture(Unit)
    return UsbOperation<Unit>().apply { completeExceptionally(IOException("USB cleanup owner is no longer current.")) }
  }

  companion object {
    val process = UsbTransportSupervisor()
  }
}
