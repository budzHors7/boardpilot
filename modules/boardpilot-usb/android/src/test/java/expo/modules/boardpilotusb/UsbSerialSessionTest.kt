package expo.modules.boardpilotusb

import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class UsbSerialSessionTest {
  @Test fun repeatedActivationConfirmsTheSingleReaderOnlyWhileThePortIsLive() {
    val reading = CountDownLatch(1)
    val release = CountDownLatch(1)
    val readers = AtomicInteger()
    val session = UsbSerialSession(FakePort(onRead = { _, _ ->
      readers.incrementAndGet()
      reading.countDown()
      release.await()
      0
    }), {}, {})
    try {
      session.open()
      assertTrue(session.startReading())
      assertTrue(reading.await(2, TimeUnit.SECONDS))
      assertTrue(session.startReading())
      assertEquals(1, readers.get())
      session.stop()
      assertFalse(session.startReading())
    } finally { release.countDown(); session.close() }
  }

  @Test fun waitingForTheAdmissionMonitorCannotPreserveAnExpiredWriteBudget() {
    val enterAdmission = CountDownLatch(1)
    val writerReady = CountDownLatch(1)
    val holdingMonitor = CountDownLatch(1)
    val releaseMonitor = CountDownLatch(1)
    val clock = java.util.concurrent.atomic.AtomicLong(0)
    val worker = java.util.concurrent.atomic.AtomicReference<Thread>()
    val dispatch = java.util.concurrent.atomic.AtomicReference<Runnable>()
    val sent = java.util.Collections.synchronizedList(mutableListOf<Int>())
    val port = FakePort(beforeAdmission = { writerReady.countDown(); enterAdmission.await() },
      onWrite = { bytes, _ -> sent.add(bytes.single().toInt()) })
    val session = UsbSerialSession(port, {}, {}, Executor { dispatch.set(it) }, nowNanos = {
      if (Thread.currentThread().name == "competing-admission") {
        holdingMonitor.countDown()
        releaseMonitor.await()
      }
      clock.get()
    })
    try {
      session.open()
      val first = session.submitWrite(byteArrayOf(1))
      val writer = Thread { requireNotNull(dispatch.get()).run() }.apply { isDaemon = true; start() }
      worker.set(writer)
      assertTrue(writerReady.await(2, TimeUnit.SECONDS))
      val competing = Thread({ session.submitWrite(byteArrayOf(2)) }, "competing-admission").apply { isDaemon = true; start() }
      assertTrue(holdingMonitor.await(2, TimeUnit.SECONDS))
      enterAdmission.countDown()
      val limit = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(500)
      while (writer.state != Thread.State.BLOCKED && System.nanoTime() < limit) Thread.yield()
      assertEquals("writer must be contending for admission", Thread.State.BLOCKED, writer.state)
      clock.set(TimeUnit.SECONDS.toNanos(2))
      releaseMonitor.countDown()
      assertThrows(java.util.concurrent.ExecutionException::class.java) { first.get(2, TimeUnit.SECONDS) }
      competing.join(2000)
      writer.join(2000)
      assertEquals(listOf(2), sent.toList())
      assertEquals(0, port.closes.get())
    } finally { enterAdmission.countDown(); releaseMonitor.countDown(); worker.get()?.join(2000); session.close() }
  }

  @Test fun preIoExpiryAndAdmissionCannotBothWinTheSettlementGap() {
    val dispatch = java.util.concurrent.atomic.AtomicReference<Runnable>()
    val expiryEntered = CountDownLatch(1)
    val releaseExpiry = CountDownLatch(1)
    val ioEntered = CountDownLatch(1)
    val releaseIo = CountDownLatch(1)
    val budgetEntered = CountDownLatch(1)
    val releaseBudget = CountDownLatch(1)
    val watchdogPaused = CountDownLatch(1)
    val runWatchdog = CountDownLatch(1)
    val workers = Executors.newSingleThreadExecutor()
    val session = UsbSerialSession(FakePort(
      beforeAdmission = { budgetEntered.countDown(); releaseBudget.await() },
      onWrite = { _, _ -> ioEntered.countDown(); releaseIo.await() },
    ), {}, {}, Executor { dispatch.set(it) }, nowNanos = { 0L })
    try {
      session.open()
      // A cold Mockito agent can take longer than the write deadline to install the observer.
      UsbDispatch.control.execute { watchdogPaused.countDown(); runWatchdog.await() }
      assertTrue(watchdogPaused.await(2, TimeUnit.SECONDS))
      val result = session.submitWrite(byteArrayOf(1))
      val queueField = session.javaClass.getDeclaredField("writes").apply { isAccessible = true }
      val request = requireNotNull((queueField.get(session) as java.util.ArrayDeque<*>).peekFirst())
      val observed = org.mockito.Mockito.spy(result)
      org.mockito.Mockito.doAnswer { call -> expiryEntered.countDown(); releaseExpiry.await(); call.callRealMethod() }
        .`when`(observed).completeExceptionally(org.mockito.Mockito.any(Throwable::class.java) ?: IOException())
      request.javaClass.getDeclaredField("result").apply { isAccessible = true }.set(request, observed)
      val worker = workers.submit { requireNotNull(dispatch.get()).run() }
      assertTrue(budgetEntered.await(2, TimeUnit.SECONDS))
      runWatchdog.countDown()
      assertTrue(expiryEntered.await(2, TimeUnit.SECONDS))
      releaseBudget.countDown()
      assertFalse("a pre-I/O winner must exclude all later byte transmission", ioEntered.await(250, TimeUnit.MILLISECONDS))
      releaseExpiry.countDown()
      releaseIo.countDown()
      assertThrows(java.util.concurrent.ExecutionException::class.java) { result.get(2, TimeUnit.SECONDS) }
      worker.get(2, TimeUnit.SECONDS)
    } finally { runWatchdog.countDown(); releaseExpiry.countDown(); releaseBudget.countDown(); releaseIo.countDown(); workers.shutdownNow(); workers.awaitTermination(2, TimeUnit.SECONDS); session.close() }
  }

  @Test fun expiryAfterDequeueButBeforePortIoDoesNotCloseTheHealthyPort() {
    val atBudgetCheck = CountDownLatch(1)
    val releaseBudgetCheck = CountDownLatch(1)
    val writes = AtomicInteger()
    val port = FakePort(
      beforeAdmission = { atBudgetCheck.countDown(); releaseBudgetCheck.await() },
      onWrite = { _, _ -> writes.incrementAndGet() },
    )
    val session = UsbSerialSession(port, {}, {})
    try {
      session.open()
      val request = session.submitWrite(byteArrayOf(1))
      assertTrue(atBudgetCheck.await(2, TimeUnit.SECONDS))
      assertThrows(java.util.concurrent.ExecutionException::class.java) { request.get(1500, TimeUnit.MILLISECONDS) }
      assertEquals("dequeued is not port I/O", 0, port.closes.get())
      assertEquals(0, writes.get())
      releaseBudgetCheck.countDown()
      assertEquals(1, session.write(byteArrayOf(2)))
    } finally { releaseBudgetCheck.countDown(); session.close() }
  }

  @Test fun blockedExpiredResultConsumerCannotStallUnrelatedWatchdogs() {
    val entered = CountDownLatch(1)
    val releaseConsumer = CountDownLatch(1)
    val releaseOpen = CountDownLatch(1)
    val first = UsbSerialSession(FakePort(), {}, {}, Executor {})
    val second = UsbSerialSession(FakePort(), {}, {}, Executor {})
    val opening = UsbSerialSession(FakePort(onOpen = {
      while (releaseOpen.count > 0) { try { releaseOpen.await() } catch (_: InterruptedException) {} }
    }), {}, {})
    try {
      first.open(); second.open()
      first.submitWrite(byteArrayOf(1)).whenComplete { _, _ ->
        entered.countDown()
        while (releaseConsumer.count > 0) { try { releaseConsumer.await() } catch (_: InterruptedException) {} }
      }
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      val write = second.submitWrite(byteArrayOf(2))
      val open = opening.openAsync()
      assertThrows(java.util.concurrent.ExecutionException::class.java) { write.get(1500, TimeUnit.MILLISECONDS) }
      assertThrows(java.util.concurrent.ExecutionException::class.java) { open.get(3, TimeUnit.SECONDS) }
    } finally { releaseConsumer.countDown(); releaseOpen.countDown(); first.close(); second.close(); opening.close() }
  }

  @Test fun successfulWriteResultDeliveryDoesNotRemainTrackedAsPortIo() {
    val releaseWrite = CountDownLatch(1)
    val entered = CountDownLatch(1)
    val releaseConsumer = CountDownLatch(1)
    val session = UsbSerialSession(FakePort(onWrite = { _, _ -> releaseWrite.await() }), {}, {})
    try {
      session.open()
      session.submitWrite(byteArrayOf(1)).whenComplete { _, _ ->
        entered.countDown()
        while (releaseConsumer.count > 0) { try { releaseConsumer.await() } catch (_: InterruptedException) {} }
      }
      releaseWrite.countDown()
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      session.closeAsync().get(500, TimeUnit.MILLISECONDS)
    } finally { releaseWrite.countDown(); releaseConsumer.countDown(); session.close() }
  }

  @Test fun aSlowOpenResultConsumerCannotTriggerTheCompletedOpenDeadline() {
    val releaseOpen = CountDownLatch(1)
    val consumerEntered = CountDownLatch(1)
    val releaseConsumer = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val session = UsbSerialSession(FakePort(onOpen = { releaseOpen.await() }, onClose = { closed.countDown() }), {}, {})
    try {
      val opened = session.openAsync()
      opened.whenComplete { _, _ -> consumerEntered.countDown(); releaseConsumer.await(3, TimeUnit.SECONDS) }
      releaseOpen.countDown()
      assertTrue(consumerEntered.await(2, TimeUnit.SECONDS))
      assertFalse("successful open must cancel its deadline before result callbacks", closed.await(2200, TimeUnit.MILLISECONDS))
    } finally { releaseOpen.countDown(); releaseConsumer.countDown(); session.close() }
  }

  @Test fun aSlowWriteResultConsumerCannotTurnASuccessfulWriteIntoAPortTimeout() {
    val releaseWrite = CountDownLatch(1)
    val consumerEntered = CountDownLatch(1)
    val releaseConsumer = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val session = UsbSerialSession(FakePort(onWrite = { _, _ -> releaseWrite.await() }, onClose = { closed.countDown() }), {}, {})
    try {
      session.open()
      val written = session.submitWrite(byteArrayOf(1))
      written.whenComplete { _, _ -> consumerEntered.countDown(); releaseConsumer.await(2, TimeUnit.SECONDS) }
      releaseWrite.countDown()
      assertTrue(consumerEntered.await(2, TimeUnit.SECONDS))
      assertFalse("port I/O completion must precede result callbacks", closed.await(1200, TimeUnit.MILLISECONDS))
    } finally { releaseWrite.countDown(); releaseConsumer.countDown(); session.close() }
  }

  @Test fun cancelledQueuedWritesReleaseAdmissionBeforeTheDispatcherRuns() {
    var dispatch: Runnable? = null
    val session = UsbSerialSession(FakePort(), {}, {}, Executor { dispatch = it })
    try {
      session.open()
      repeat(4) { session.submitWrite(ByteArray(4096)).cancel(true) }
      val next = session.submitWrite(byteArrayOf(1))
      assertFalse("cancelled payloads must release the bounded slot", next.isDone)
      requireNotNull(dispatch).run()
      assertEquals(1, next.get(2, TimeUnit.SECONDS))
    } finally { session.close() }
  }

  @Test fun cancellingAnActiveWriteCannotDisableItsDeadline() {
    val writing = CountDownLatch(1)
    val release = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val session = UsbSerialSession(FakePort(
      onWrite = { _, _ ->
        writing.countDown()
        while (release.count > 0) { try { release.await() } catch (_: InterruptedException) { } }
      },
      onClose = { closed.countDown() },
    ), {}, {})
    try {
      session.open()
      val write = session.submitWrite(byteArrayOf(1))
      assertTrue(writing.await(2, TimeUnit.SECONDS))
      write.cancel(true)
      assertTrue("active I/O still requires deadline cancellation", closed.await(1500, TimeUnit.MILLISECONDS))
      assertFalse(session.close())
    } finally { release.countDown(); session.close() }
  }

  @Test
  fun closeDoesNotWaitForABlockedOpenBeforeClosingThePort() {
    val opening = CountDownLatch(1)
    val release = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val workers = Executors.newFixedThreadPool(2)
    val session = UsbSerialSession(FakePort(
      onOpen = { opening.countDown(); release.await() },
      onClose = { closed.countDown() },
    ), {}, {})
    try {
      val open = workers.submit { runCatching { session.open() } }
      assertTrue(opening.await(2, TimeUnit.SECONDS))
      val close = workers.submit { session.close() }
      assertTrue("closing the connection must precede waiting for open", closed.await(400, TimeUnit.MILLISECONDS))
      release.countDown()
      open.get(2, TimeUnit.SECONDS)
      close.get(2, TimeUnit.SECONDS)
    } finally {
      release.countDown()
      workers.shutdownNow()
      workers.awaitTermination(2, TimeUnit.SECONDS)
      session.close()
    }
  }

  @Test
  fun closeHasADeadlineWhenReadDoesNotHonorPortCloseOrItsTimeout() {
    val reading = CountDownLatch(1)
    val release = CountDownLatch(1)
    val returned = CountDownLatch(1)
    val workers = Executors.newSingleThreadExecutor()
    val session = UsbSerialSession(FakePort(onRead = { _, _ ->
      reading.countDown()
      while (release.count > 0) {
        try { release.await() } catch (_: InterruptedException) { }
      }
      0
    }), {}, {})
    try {
      session.open()
      session.startReading()
      assertTrue(reading.await(2, TimeUnit.SECONDS))
      val close = workers.submit { session.close(); returned.countDown() }
      assertTrue("close must return at its deadline", returned.await(1300, TimeUnit.MILLISECONDS))
      release.countDown()
      close.get(2, TimeUnit.SECONDS)
    } finally {
      release.countDown()
      workers.shutdownNow()
      workers.awaitTermination(2, TimeUnit.SECONDS)
      session.close()
    }
  }

  @Test
  fun aQueuedWriterTimesOutWithoutReachingThePort() {
    val writes = AtomicInteger()
    var dispatch: Runnable? = null
    val port = FakePort(onWrite = { _, _ -> writes.incrementAndGet() })
    val session = UsbSerialSession(port, {}, {}, Executor { dispatch = it })
    try {
      session.open()
      // A deliberately starved dispatcher must not postpone admission's deadline.
      assertThrows(SocketTimeoutException::class.java) { session.write(byteArrayOf(2)) }
      assertEquals(0, writes.get())
      assertEquals(0, port.closes.get())
      val next = session.submitWrite(byteArrayOf(3))
      requireNotNull(dispatch).run()
      assertEquals(1, next.get(2, TimeUnit.SECONDS))
      assertEquals(1, writes.get())
    } finally {
      session.close()
    }
  }

  @Test
  fun stoppingDuringOpenStillReleasesTheNewConnection() {
    val openStarted = CountDownLatch(1)
    val finishOpen = CountDownLatch(1)
    val executor = Executors.newSingleThreadExecutor()
    val port = FakePort(onOpen = {
      openStarted.countDown()
      assertTrue(finishOpen.await(2, TimeUnit.SECONDS))
    })
    val session = UsbSerialSession(port, {}, {})
    try {
      val open = executor.submit { assertThrows(IOException::class.java) { session.open() } }
      assertTrue(openStarted.await(2, TimeUnit.SECONDS))
      session.stop()
      finishOpen.countDown()
      open.get(2, TimeUnit.SECONDS)

      session.close()
      session.close()
      assertEquals(1, port.closes.get())
      assertThrows(IOException::class.java) { session.open() }
    } finally {
      finishOpen.countDown()
      session.close()
      executor.shutdownNow()
    }
  }

  @Test
  fun writesAreSerializedAndUseABoundedSizeAndTimeout() {
    val firstStarted = CountDownLatch(1)
    val releaseFirst = CountDownLatch(1)
    val secondStarted = CountDownLatch(1)
    val executor = Executors.newFixedThreadPool(2)
    val port = FakePort(onWrite = { bytes, timeout ->
      assertTrue(timeout in 1..1000)
      if (bytes[0] == 1.toByte()) {
        firstStarted.countDown()
        assertTrue(releaseFirst.await(2, TimeUnit.SECONDS))
      } else {
        secondStarted.countDown()
      }
    })
    val session = UsbSerialSession(port, {}, {})
    try {
      session.open()
      assertThrows(IllegalArgumentException::class.java) { session.write(ByteArray(4097)) }
      assertEquals(0, session.write(ByteArray(0)))
      val first = executor.submit<Int> { session.write(ByteArray(4096) { 1 }) }
      assertTrue(firstStarted.await(2, TimeUnit.SECONDS))
      val second = executor.submit<Int> { session.write(byteArrayOf(2)) }
      assertFalse(secondStarted.await(100, TimeUnit.MILLISECONDS))

      releaseFirst.countDown()
      assertEquals(4096, first.get(2, TimeUnit.SECONDS))
      assertEquals(1, second.get(2, TimeUnit.SECONDS))
      assertEquals(0, secondStarted.count)
    } finally {
      releaseFirst.countDown()
      session.close()
      executor.shutdownNow()
    }
  }

  @Test
  fun forwardsOnlyReadBytesAndReportsAnActiveReadError() {
    var chunk: ByteArray? = null
    var error: Exception? = null
    val observedError = CountDownLatch(1)
    val reads = AtomicInteger()
    val readError = IOException("read failed")
    val port = FakePort(onRead = { bytes, timeout ->
      assertTrue(bytes.size in 3..4096)
      assertTrue(timeout in 1..1000)
      if (reads.getAndIncrement() != 0) throw readError
      byteArrayOf(0, -1, 42).copyInto(bytes)
      3
    })
    val session = UsbSerialSession(port, { source -> chunk = ByteArray(source.remaining()).also { source.get(it) } }, {
      error = it
      observedError.countDown()
    })
    try {
      session.open()
      session.startReading()
      assertTrue(observedError.await(2, TimeUnit.SECONDS))
      assertArrayEquals(byteArrayOf(0, -1, 42), chunk)
      assertEquals(readError, error)
    } finally {
      session.close()
    }
  }

  @Test
  fun detachFinishesCleanupBeforeCloseReturnsAndSuppressesOldCallbacks() {
    val readStarted = CountDownLatch(1)
    val writeStarted = CountDownLatch(1)
    val portClosed = CountDownLatch(1)
    val readFinished = CountDownLatch(1)
    val writeFinished = CountDownLatch(1)
    val callbacks = AtomicInteger()
    val executor = Executors.newSingleThreadExecutor()
    val port = FakePort(
      onRead = { bytes, _ ->
        readStarted.countDown()
        try { assertTrue(portClosed.await(2, TimeUnit.SECONDS)); bytes[0] = 3 }
        finally { readFinished.countDown() }
        1
      },
      onWrite = { _, _ ->
        writeStarted.countDown()
        try { assertTrue(portClosed.await(2, TimeUnit.SECONDS)) }
        finally { writeFinished.countDown() }
      },
      onClose = { portClosed.countDown() },
    )
    val session = UsbSerialSession(port, { callbacks.incrementAndGet() }, { callbacks.incrementAndGet() })
    try {
      session.open()
      session.startReading()
      assertTrue(readStarted.await(2, TimeUnit.SECONDS))
      val write = executor.submit { assertThrows(IOException::class.java) { session.write(byteArrayOf(1)) } }
      assertTrue(writeStarted.await(2, TimeUnit.SECONDS))

      session.close()
      assertEquals(0, portClosed.count)
      assertEquals(0, readFinished.count)
      assertEquals(0, writeFinished.count)
      write.get(2, TimeUnit.SECONDS)
      assertEquals(0, callbacks.get())
      assertThrows(IOException::class.java) { session.write(byteArrayOf(2)) }

      session.close()
      assertEquals(1, port.closes.get())
    } finally {
      session.close()
      executor.shutdownNow()
    }
  }

  private class FakePort(
    private val onOpen: () -> Unit = {},
    private val onRead: (ByteArray, Int) -> Int = { _, _ -> 0 },
    private val onWrite: (ByteArray, Int) -> Unit = { _, _ -> },
    private val onClose: () -> Unit = {},
    private val beforeAdmission: () -> Unit = {},
  ) : UsbSerialPortIo {
    val closes = AtomicInteger()

    override fun open() = onOpen()
    override fun read(bytes: ByteArray, timeoutMs: Int) = onRead(bytes, timeoutMs)
    override fun write(bytes: ByteArray, timeoutMs: Int) = onWrite(bytes, timeoutMs)
    override fun writeGuarded(bytes: ByteArray, beginIo: () -> Int) {
      beforeAdmission()
      write(bytes, beginIo())
    }
    override fun close() {
      closes.incrementAndGet()
      onClose()
    }
  }
}
