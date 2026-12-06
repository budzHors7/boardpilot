package expo.modules.boardpilotusb

import java.io.IOException
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.util.ArrayDeque
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

internal interface UsbSerialPortIo {
  fun open()
  fun read(bytes: ByteArray, timeoutMs: Int): Int
  fun write(bytes: ByteArray, timeoutMs: Int)
  // Android takes lifecycle ownership before invoking the admission arbiter.
  fun writeGuarded(bytes: ByteArray, beginIo: () -> Int) { write(bytes, beginIo()) }
  fun close()
}
internal class UsbWriteRejectedException(message: String) : SocketTimeoutException(message)
internal class UsbPortWriteException(cause: Throwable) : IOException("USB port write failed.", cause)
internal data class UsbCleanupProgress(
  val state: String, val attempts: Int, val retryPending: Boolean,
  val nativeCallActive: Boolean, val lastFailure: String?,
)

internal object UsbDeadlines {
  private val timer = ScheduledThreadPoolExecutor(1) { task ->
    Thread(task, "BoardPilotUsbDeadline").apply { isDaemon = true }
  }.apply { removeOnCancelPolicy = true }
  fun after(ms: Long, action: () -> Unit): ScheduledFuture<*> =
    timer.schedule({ UsbDispatch.control.execute(action) }, ms, TimeUnit.MILLISECONDS)
}

internal class UsbSerialSession(
  private val port: UsbSerialPortIo,
  // A borrowed view of the reusable read buffer, valid only during this callback.
  private val onData: (ByteBuffer) -> Unit,
  onError: (Exception) -> Unit,
  private val writerExecutor: Executor = Executor { task -> daemon("BoardPilotUsbWrite", task::run).start() },
  private val nowNanos: () -> Long = System::nanoTime,
) {
  private class Write(data: ByteArray, val deadline: Long) {
    var bytes: ByteArray? = data
    val result = UsbOperation<Int>()
    var timer: ScheduledFuture<*>? = null
    var dequeued = false
    var inPortIo = false
    var expired = false
    var finished = false
  }
  private val lock = Any()
  private val stopped = AtomicBoolean(false)
  private var opened = false
  private var opening: Thread? = null
  private var openStarted = false
  private var reader: Thread? = null
  private var writer: Thread? = null
  private var writerScheduled = false
  private var readInFlight = false
  private var writeInFlight = false
  private var pendingWrites = 0
  private val writes = ArrayDeque<Write>()
  private var closing = false
  private var portClosed = false
  private var closeInFlight = false
  private var retryPending = false
  private var cleanupAttempts = 0
  private var callerTimedOut = false
  private var lastCleanupFailure: String? = null
  private var closeAttempt: UsbOperation<Unit>? = null
  private var closeDeadline: ScheduledFuture<*>? = null
  val termination = UsbOperation<Unit>()
  val failure = UsbOperation<Exception>()
  init { failure.whenComplete { error, _ -> if (error != null) onError(error) } }

  fun open() {
    synchronized(lock) {
      ensureRunning()
      check(!openStarted) { "USB serial is already open." }
      openStarted = true
      opening = Thread.currentThread()
    }
    try {
      port.open()
      synchronized(lock) { ensureRunning(); opened = true }
    } finally {
      synchronized(lock) { opening = null; settleTerminationLocked() }
    }
  }

  fun openAsync(): UsbOperation<Unit> {
    val result = UsbOperation<Unit>()
    val settled = AtomicBoolean(false)
    val deadline = UsbDeadlines.after(2000) {
      if (settled.compareAndSet(false, true)) {
        closeAsync()
        result.completeExceptionally(SocketTimeoutException("USB open timed out."))
      }
    }
    daemon("BoardPilotUsbOpen") {
      try { open(); if (settled.compareAndSet(false, true)) result.complete(Unit) }
      catch (error: Exception) { if (settled.compareAndSet(false, true)) result.completeExceptionally(error) }
      finally { deadline.cancel(false) }
    }.start()
    return result
  }

  fun startReading(): Boolean = synchronized(lock) {
    if (stopped.get() || !opened || failure.isDone) return false
    if (reader == null) reader = daemon("BoardPilotUsbRead", ::readLoop).also { it.start() }
    true
  }

  fun submitWrite(data: ByteArray): UsbOperation<Int> {
    val request: Write
    var schedule = false
    synchronized(lock) {
      if (data.size > MAX_WRITE_BYTES) return failed(IllegalArgumentException("USB write is too large."))
      if (stopped.get() || !opened) return failed(UsbWriteRejectedException("USB serial is not connected."))
      if (data.isEmpty()) return UsbOperation.completedFuture(0)
      if (pendingWrites >= MAX_PENDING_WRITES) return failed(UsbWriteRejectedException("USB writer is busy."))
      request = Write(data.copyOf(), nowNanos() + TimeUnit.MILLISECONDS.toNanos(1000))
      writes.addLast(request)
      pendingWrites++
      if (!writerScheduled) { writerScheduled = true; schedule = true }
    }
    request.timer = UsbDeadlines.after(1000) { expire(request) }
    request.result.onCancelled {
      synchronized(lock) {
        if (!request.inPortIo) {
          request.expired = true
          if (!request.dequeued && writes.remove(request)) releasePayloadLocked(request)
          request.timer?.cancel(false)
        }
      }
    }
    if (schedule) writerExecutor.execute(::writeLoop)
    return request.result
  }

  fun write(data: ByteArray): Int = try { submitWrite(data).get() }
  catch (error: ExecutionException) { throw (error.cause as? Exception ?: IOException("USB write failed.", error)) }

  private fun expire(request: Write) {
    val activeIo: Boolean
    synchronized(lock) {
      if (request.finished || request.expired) return
      activeIo = request.inPortIo
      request.expired = true
      if (activeIo) stop()
      if (!request.dequeued && writes.remove(request)) releasePayloadLocked(request)
      // Outcome publication and I/O admission share this exact arbiter.
      request.result.completeExceptionally(
        if (activeIo) UsbPortWriteException(SocketTimeoutException("USB write deadline elapsed."))
        else UsbWriteRejectedException("USB write expired before I/O."),
      )
    }
    if (activeIo) {
      closeAsync()
      failure.complete(UsbPortWriteException(SocketTimeoutException("USB write deadline elapsed.")))
    }
  }

  private fun beginWriteIo(request: Write): Int {
    return synchronized(lock) {
      val now = nowNanos()
      if (request.expired || request.finished || request.result.isDone || now >= request.deadline) {
        request.expired = true
        request.result.completeExceptionally(UsbWriteRejectedException("USB write expired before I/O."))
        throw UsbWriteRejectedException("USB write expired before I/O.")
      }
      ensureRunning()
      request.inPortIo = true
      writeInFlight = true
      TimeUnit.NANOSECONDS.toMillis(request.deadline - now).coerceIn(1, 1000).toInt()
    }
  }

  private fun writeLoop() {
    synchronized(lock) {
      if (stopped.get()) { writerScheduled = false; return }
      writer = Thread.currentThread()
    }
    try {
      while (true) {
        val request = synchronized(lock) {
          if (stopped.get() || writes.isEmpty()) { writer = null; writerScheduled = false; return }
          writes.removeFirst().also { it.dequeued = true }
        }
        var count = 0
        var error: Exception? = null
        try {
          val bytes = requireNotNull(request.bytes)
          port.writeGuarded(bytes) { beginWriteIo(request) }
          ensureRunning()
          count = bytes.size
        } catch (caught: Exception) {
          error = if (!request.inPortIo || caught is UsbWriteRejectedException)
            UsbWriteRejectedException("USB write rejected before I/O.") else UsbPortWriteException(caught)
        } finally {
          request.timer?.cancel(false)
          synchronized(lock) {
            writeInFlight = false
            releasePayloadLocked(request)
            if (error == null) request.result.complete(count) else request.result.completeExceptionally(requireNotNull(error))
            settleTerminationLocked()
          }
        }
        if (error is UsbPortWriteException && !stopped.get()) { closeAsync(); failure.complete(requireNotNull(error)) }
      }
    } finally {
      synchronized(lock) {
        if (writer == Thread.currentThread()) { writer = null; writerScheduled = false }
        settleTerminationLocked()
      }
    }
  }

  private fun releasePayloadLocked(request: Write) {
    if (!request.finished) { request.bytes = null; request.finished = true; pendingWrites-- }
  }

  fun stop() { stopped.set(true) }

  fun closeAsync(): UsbOperation<Unit> {
    beginClose(retry = false)
    return termination
  }

  private fun beginClose(retry: Boolean) {
    val cancelled: List<Write>
    val threads: List<Thread>
    synchronized(lock) {
      if (closing) {
        if (retry && !portClosed) {
          if (closeInFlight) retryPending = true else startCloseAttemptLocked()
        }
        return
      }
      stop()
      closing = true
      opened = false
      cancelled = writes.toList()
      writes.clear()
      cancelled.forEach { it.expired = true; releasePayloadLocked(it) }
      threads = listOfNotNull(opening, reader, writer)
      if (writer == null) writerScheduled = false
      startCloseAttemptLocked()
    }
    threads.filter { it != Thread.currentThread() }.forEach(Thread::interrupt)
    cancelled.forEach { it.timer?.cancel(false); it.result.completeExceptionally(UsbWriteRejectedException("USB serial closed.")) }
  }

  // Each retry after a rejected attempt gets a new observable deadline. A pending
  // attempt is coalesced, while its additional cleanup intent is retained.
  fun requestClose(retry: Boolean = false): UsbOperation<Unit> {
    val result = synchronized(lock) {
      settleTerminationLocked()
      if (termination.isDone) return UsbOperation.completedFuture(Unit)
      closeAttempt?.takeIf { !it.isDone }?.let { return@synchronized it }
      callerTimedOut = false
      UsbOperation<Unit>().also { attempt ->
        closeAttempt = attempt
        closeDeadline = UsbDeadlines.after(CLOSE_TIMEOUT_MS) {
          synchronized(lock) {
            settleTerminationLocked()
            if (!attempt.isDone) {
              callerTimedOut = true
              attempt.completeExceptionally(IOException("USB cleanup quarantined; native ownership retained."))
            }
          }
        }
      }
    }
    beginClose(retry)
    return result
  }

  fun close(): Boolean = try { requestClose().get(CLOSE_TIMEOUT_MS + 200, TimeUnit.MILLISECONDS); true }
  catch (_: ExecutionException) { false }
  catch (_: TimeoutException) { false }

  private fun startCloseAttemptLocked() {
    closeInFlight = true
    retryPending = false
    cleanupAttempts++
    daemon("BoardPilotUsbClose") {
      val outcome = runCatching { port.close() }
      synchronized(lock) {
        portClosed = outcome.isSuccess
        closeInFlight = false
        lastCleanupFailure = outcome.exceptionOrNull()?.javaClass?.simpleName?.take(64)
        val retry = retryPending && !portClosed
        retryPending = false
        if (retry) startCloseAttemptLocked()
        settleTerminationLocked()
      }
    }.start()
  }

  private fun readLoop() {
    val buffer = ByteArray(READ_BUFFER_BYTES)
    try {
      while (!stopped.get()) {
        synchronized(lock) { ensureRunning(); readInFlight = true }
        val count = try { port.read(buffer, 200) }
        finally { synchronized(lock) { readInFlight = false; settleTerminationLocked() } }
        if (count !in 0..buffer.size) throw IOException("Invalid USB read size.")
        if (!stopped.get() && count > 0) onData(ByteBuffer.wrap(buffer, 0, count).asReadOnlyBuffer())
      }
    } catch (error: Exception) { if (!stopped.get()) failure.complete(error) }
    finally { synchronized(lock) { reader = null; settleTerminationLocked() } }
  }

  private fun settleTerminationLocked() {
    if (closing && portClosed && opening == null && !readInFlight && !writeInFlight) {
      termination.complete(Unit)
      closeAttempt?.complete(Unit)
      closeDeadline?.cancel(false)
    }
  }

  fun cleanupProgress(): UsbCleanupProgress = synchronized(lock) {
    UsbCleanupProgress(
      if (termination.isDone) "released" else if (closing && (callerTimedOut || (lastCleanupFailure != null && !closeInFlight))) "quarantined"
      else if (closing) "closing" else if (opened) "connected" else "connecting",
      cleanupAttempts, retryPending, opening != null || readInFlight || writeInFlight || closeInFlight, lastCleanupFailure,
    )
  }
  private fun ensureRunning() { if (stopped.get()) throw IOException("USB serial is closed.") }
  companion object {
    const val BAUD_RATE = 115200
    const val READ_BUFFER_BYTES = 4096
    const val MAX_WRITE_BYTES = 4096
    const val MAX_PENDING_WRITES = 4
    const val CLOSE_TIMEOUT_MS = 1000L
    private fun daemon(name: String, block: () -> Unit) = Thread(block, name).apply { isDaemon = true }
    private fun <T : Any> failed(error: Exception) = UsbOperation<T>().apply { completeExceptionally(error) }
  }
}
