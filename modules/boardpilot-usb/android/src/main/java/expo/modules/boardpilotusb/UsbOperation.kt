package expo.modules.boardpilotusb

import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

internal object UsbDispatch {
  // Resource observers never run consumer callbacks or native I/O.
  val control = Executors.newSingleThreadExecutor { task -> daemon("BoardPilotUsbControl", task) }
  val cleanup = Executors.newSingleThreadExecutor { task -> daemon("BoardPilotUsbSupervisor", task) }
  private val delivery = Executors.newFixedThreadPool(4) { task -> daemon("BoardPilotUsbResult", task) }
  fun deliver(action: () -> Unit) = delivery.execute(action)
  val results = Executor { task -> delivery.execute(task) }
  private fun daemon(name: String, task: Runnable) = Thread(task, name).apply { isDaemon = true }
}

// Native-internal operation: state and waiters settle atomically; arbitrary
// consumers are delivered separately and cannot hold a watchdog or resource owner.
internal class UsbOperation<T : Any> {
  private data class Outcome<T>(val value: T?, val error: Throwable?, val cancelled: Boolean = false)
  private data class Observer<T>(val executor: Executor, val action: (T?, Throwable?) -> Unit)
  private val outcome = AtomicReference<Outcome<T>?>()
  private val ready = CountDownLatch(1)
  private val observers = ConcurrentLinkedQueue<Observer<T>>()
  private val cancelAction = AtomicReference<(() -> Unit)?>()
  private val cancellationDelivered = AtomicBoolean(false)
  val isDone: Boolean get() = outcome.get() != null
  val isCancelled: Boolean get() = outcome.get()?.cancelled == true

  fun complete(value: T): Boolean = settle(Outcome(value, null))
  fun completeExceptionally(error: Throwable): Boolean = settle(Outcome(null, error))
  fun cancel(mayInterrupt: Boolean): Boolean {
    if (!settle(Outcome(null, CancellationException("USB operation cancelled."), true))) return false
    deliverCancellation()
    return true
  }
  fun onCancelled(action: () -> Unit) {
    cancelAction.set(action)
    if (isCancelled) deliverCancellation()
  }
  private fun deliverCancellation() {
    val action = cancelAction.get() ?: return
    if (cancellationDelivered.compareAndSet(false, true)) action()
  }
  private fun settle(result: Outcome<T>): Boolean {
    if (!outcome.compareAndSet(null, result)) return false
    ready.countDown()
    drain()
    return true
  }
  fun whenComplete(action: (T?, Throwable?) -> Unit): UsbOperation<T> = register(UsbDispatch.results, action)
  fun observe(action: (T?, Throwable?) -> Unit): UsbOperation<T> = register(UsbDispatch.control, action)
  private fun register(executor: Executor, action: (T?, Throwable?) -> Unit): UsbOperation<T> {
    observers.add(Observer(executor, action))
    if (isDone) drain()
    return this
  }
  private fun drain() {
    val result = outcome.get() ?: return
    while (true) {
      val observer = observers.poll() ?: return
      observer.executor.execute { observer.action(result.value, result.error) }
    }
  }
  fun get(): T { ready.await(); return value() }
  fun get(timeout: Long, unit: TimeUnit): T {
    if (!ready.await(timeout, unit)) throw TimeoutException("USB operation did not settle.")
    return value()
  }
  private fun value(): T {
    val result = requireNotNull(outcome.get())
    if (result.cancelled) throw CancellationException("USB operation cancelled.")
    result.error?.let { throw ExecutionException(it) }
    return requireNotNull(result.value)
  }
  companion object {
    fun <T : Any> completedFuture(value: T) = UsbOperation<T>().apply { complete(value) }
  }
}
