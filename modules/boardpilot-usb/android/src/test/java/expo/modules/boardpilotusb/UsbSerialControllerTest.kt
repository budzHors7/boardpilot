package expo.modules.boardpilotusb

import com.facebook.react.bridge.JavaScriptContextHolder
import expo.modules.kotlin.objects.ObjectDefinitionBuilder
import expo.modules.kotlin.types.ConverterContext
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.*
import org.junit.Test
import org.mockito.Mockito.mock

class UsbSerialControllerTest {
  private val raw = UsbDeviceIdentity(11, "/dev/bus/usb/001/011", 0x2e8a, 1)

  @Test fun aConnectionNeverReadsUntilItsConsumerAndRuntimeExplicitlyActivateIt() {
    val reads = AtomicInteger()
    val received = CountDownLatch(1)
    val runtime = JavaScriptContextHolder(1L)
    val controller = UsbSerialController({}, { received.countDown(); true }, {}, {})
    controller.updateDevices(listOf(raw), notify = false)
    val port = Port(onRead = { bytes, _ ->
      if (reads.incrementAndGet() == 1) { bytes[0] = 42; 1 } else { Thread.sleep(50); 0 }
    })
    try {
      val id = controller.connect(controller.devices().single(), port).get(2, TimeUnit.SECONDS)
      assertFalse("zero listeners cannot activate a reader", controller.activateSession(id))
      controller.setPacketRuntime(runtime)
      assertFalse("the runtime alone has no application consumer", controller.activateSession(id))
      controller.setDataObserved(true)
      assertFalse("observing does not itself read or consume the first packet", received.await(100, TimeUnit.MILLISECONDS))
      assertEquals(0, reads.get())
      assertEquals(0, controller.deliveryStatus().outstandingChunks)
      assertFalse(controller.activateSession("stale"))
      assertTrue(controller.activateSession(id))
      assertTrue(controller.activateSession(id))
      assertTrue(received.await(2, TimeUnit.SECONDS))
      controller.setDataObserved(false)
      assertTrue(port.closing.await(2, TimeUnit.SECONDS))
      assertFalse(controller.activateSession(id))
    } finally { runtime.clear(); controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun terminalBeforeActivationCannotStartAClosedOrReplacementSession() {
    val h = Harness(raw)
    val runtime = JavaScriptContextHolder(1L)
    h.controller.setPacketRuntime(runtime)
    h.controller.setDataObserved(true)
    val reads = AtomicInteger()
    val firstPort = Port(onRead = { _, _ -> reads.incrementAndGet(); 0 })
    try {
      val id = h.controller.connect(h.device(), firstPort).get(2, TimeUnit.SECONDS)
      h.controller.updateDevices(emptyList(), detached = raw)
      assertTrue(h.changed.await(2, TimeUnit.SECONDS))
      assertFalse(h.controller.activateSession(id))
      h.controller.updateDevices(listOf(raw), attached = raw)
      val next = h.controller.connect(h.device(), Port()).get(2, TimeUnit.SECONDS)
      assertFalse(h.controller.activateSession(id))
      assertTrue(h.controller.activateSession(next))
      assertEquals(0, reads.get())
    } finally { runtime.clear(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun aRetainedInvokerOwnsOnlyMetadataAndCannotStrandCreditsAfterDestroy() {
    val window = UsbSerialDeliveryWindow()
    val supervisor = UsbTransportSupervisor()
    val runtime = JavaScriptContextHolder(1L)
    val nextRuntime = JavaScriptContextHolder(2L)
    val sent = CountDownLatch(4)
    val oldSendsReturned = CountDownLatch(1)
    val retained = mutableListOf<UsbSerialDataPacket>()
    val old = UsbSerialController({}, { retained.add(it); sent.countDown(); true }, { oldSendsReturned.countDown() }, {}, window, supervisor)
    val nextPacket = java.util.concurrent.LinkedBlockingQueue<UsbSerialDataPacket>()
    val nextSendReturned = CountDownLatch(1)
    val next = UsbSerialController({}, { nextPacket.add(it); true }, { nextSendReturned.countDown() }, {}, window, supervisor)
    fun streamingPort(chunkCount: Int): Port {
      val reads = AtomicInteger()
      return Port(onRead = { bytes, _ ->
        if (reads.incrementAndGet() <= chunkCount) { bytes[0] = 11; 1 } else { Thread.sleep(100); 0 }
      })
    }
    try {
      old.updateDevices(listOf(raw), notify = false)
      old.setPacketRuntime(runtime)
      old.setDataObserved(true)
      val oldId = old.connect(old.devices().single(), streamingPort(4)).get(2, TimeUnit.SECONDS)
      assertTrue(old.activateSession(oldId))
      assertTrue(sent.await(2, TimeUnit.SECONDS))
      // Device callbacks use the same ordered event executor, after the native send frames return.
      old.updateDevices(listOf(raw))
      assertTrue(oldSendsReturned.await(2, TimeUnit.SECONDS))
      old.destroy().get(2, TimeUnit.SECONDS)
      assertEquals("destroy must release all native chunks even while queued callbacks survive", 0, next.deliveryStatus().outstandingChunks)
      assertEquals(4, retained.size)
      runtime.clear()
      assertEquals(0, next.deliveryStatus().outstandingChunks)
      next.updateDevices(listOf(raw), notify = false)
      next.setPacketRuntime(nextRuntime)
      next.setDataObserved(true)
      val id = next.connect(next.devices().single(), streamingPort(1)).get(2, TimeUnit.SECONDS)
      assertTrue(next.activateSession(id))
      val event = requireNotNull(nextPacket.poll(2, TimeUnit.SECONDS))
      next.updateDevices(listOf(raw))
      assertTrue(nextSendReturned.await(2, TimeUnit.SECONDS))
      assertEquals(id, event.sessionId)
      val target = ByteBuffer.allocate(1)
      val stale = retained.first()
      assertEquals(0, old.pull(runtime, oldId, stale.sequence, stale.ackToken, target))
      assertEquals(0, next.pull(nextRuntime, oldId, stale.sequence, stale.ackToken, target))
      assertEquals(0, next.pull(runtime, id, event.sequence, event.ackToken, target))
      assertEquals(1, next.pull(nextRuntime, id, event.sequence, event.ackToken, target))
      assertEquals(11, target.get(0).toInt())
      assertTrue(next.acknowledge(id, event.sequence, event.ackToken))
      assertEquals(0, next.deliveryStatus().outstandingChunks)
    } finally { runtime.clear(); old.destroy(); next.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun admittedNoticeCannotScanAReplacementAfterDetachUntilRelease() {
    val admitted = CountDownLatch(1)
    val dispatch = CountDownLatch(1)
    val closing = CountDownLatch(1)
    val release = CountDownLatch(1)
    val scans = java.util.concurrent.LinkedBlockingQueue<String>()
    val replacement = raw.copy(deviceId = 22)
    lateinit var controller: UsbSerialController
    controller = UsbSerialController(
      onState = { if (it.state == "disconnected") scans.add("terminal") },
      onData = { true },
      onDevicesChanged = { token ->
        admitted.countDown()
        dispatch.await()
        val scan = controller.scanForNotice(token)
        scans.add(scan?.single()?.get("deviceId")?.toString() ?: "ignored")
      },
      onUnregister = {},
    )
    try {
      controller.updateDevices(listOf(raw), notify = false)
      controller.connect(controller.devices().single(), Port(onClose = {
        closing.countDown()
        release.await()
      })).get(2, TimeUnit.SECONDS)
      controller.updateDevices(listOf(raw))
      assertTrue(admitted.await(2, TimeUnit.SECONDS))
      controller.updateDevices(listOf(replacement), detached = raw,
        descriptors = mapOf(replacement.deviceName to mapOf("deviceId" to 22)))
      assertTrue(closing.await(2, TimeUnit.SECONDS))
      dispatch.countDown()
      assertEquals("ignored", scans.poll(2, TimeUnit.SECONDS))
      release.countDown()
      assertEquals("terminal", scans.poll(2, TimeUnit.SECONDS))
      assertEquals("22", scans.poll(2, TimeUnit.SECONDS))
    } finally { dispatch.countDown(); release.countDown(); controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun aNoticeChecksTheProcessSlotAgainAndReissuesAfterAnotherOwnerReleases() {
    val supervisor = UsbTransportSupervisor()
    val owner = Harness(raw, supervisor)
    val notices = java.util.concurrent.LinkedBlockingQueue<String>()
    val waiting = UsbSerialController({}, { true }, { notices.add(it) }, {}, supervisor = supervisor)
    try {
      waiting.updateDevices(listOf(raw), descriptors = mapOf(raw.deviceName to mapOf("deviceId" to 11)))
      val stale = requireNotNull(notices.poll(2, TimeUnit.SECONDS))
      val id = owner.controller.connect(owner.device(), Port()).get(2, TimeUnit.SECONDS)
      assertNull(waiting.scanForNotice(stale))
      owner.controller.disconnect(id).get(2, TimeUnit.SECONDS)
      val fresh = requireNotNull(notices.poll(2, TimeUnit.SECONDS))
      assertNotEquals(stale, fresh)
      assertNull(waiting.scanForNotice(stale))
      assertEquals(11, waiting.scanForNotice(fresh)?.single()?.get("deviceId"))
      waiting.destroy()
      assertNull(waiting.scanForNotice(fresh))
    } finally { owner.controller.destroy(); waiting.destroy() }
  }

  @Test fun lastListenerRemovalRevokesPullEvenBeforeTheExpoAsyncQueueRuns() {
    val runtime = JavaScriptContextHolder(1L)
    val packets = java.util.concurrent.LinkedBlockingQueue<UsbSerialDataPacket>()
    val controller = UsbSerialController({}, { packets.add(it) }, {}, {})
    val context = mock(ConverterContext::class.java)
    val hooks = ObjectDefinitionBuilder().apply {
      observeSerialData(start = {
        controller.setPacketRuntime(runtime)
        controller.setDataObserved(true)
      }, stop = { controller.setDataObserved(false) })
    }.buildObject().syncFunctions
    fun listenerChange(action: String, event: String) {
      // SDK 58 EventEmitter calls this hook inline, then queues the regular observer.
      hooks["__expo_on${action}ListeningToEvent"]?.callUserImplementation(arrayOf(event), context)
    }
    val reads = AtomicInteger()
    try {
      controller.updateDevices(listOf(raw), notify = false)
      val id = controller.connect(controller.devices().single(), Port(onRead = { bytes, _ ->
        if (reads.incrementAndGet() == 1) { bytes[0] = 42; 1 } else { Thread.sleep(50); 0 }
      })).get(2, TimeUnit.SECONDS)
      listenerChange("Start", "onSerialData")
      assertTrue(controller.activateSession(id))
      val packet = requireNotNull(packets.poll(2, TimeUnit.SECONDS))
      listenerChange("Stop", "onUsbDevicesChanged")
      assertTrue(controller.activateSession(id))
      listenerChange("Stop", "onSerialData")
      assertEquals(0, controller.pull(runtime, id, packet.sequence, packet.ackToken, ByteBuffer.allocate(1)))
    } finally { controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun listenerLossRuntimeRetirementAndDestroyInvalidateAlreadyAnnouncedPulls() {
    for (reason in listOf("listener", "runtime", "cleared", "destroy")) {
      val runtime = JavaScriptContextHolder(1L)
      val packets = java.util.concurrent.LinkedBlockingQueue<UsbSerialDataPacket>()
      val controller = UsbSerialController({}, { packets.add(it) }, {}, {})
      val reads = AtomicInteger()
      try {
        controller.updateDevices(listOf(raw), notify = false)
        controller.setPacketRuntime(runtime)
        controller.setDataObserved(true)
        val id = controller.connect(controller.devices().single(), Port(onRead = { bytes, _ ->
          if (reads.incrementAndGet() == 1) { bytes[0] = 42; 1 } else { Thread.sleep(50); 0 }
        })).get(2, TimeUnit.SECONDS)
        assertTrue(controller.activateSession(id))
        val packet = requireNotNull(packets.poll(2, TimeUnit.SECONDS))
        when (reason) {
          "listener" -> controller.setDataObserved(false)
          "runtime" -> controller.setPacketRuntime(JavaScriptContextHolder(2L))
          "cleared" -> runtime.clear()
          "destroy" -> controller.destroy()
        }
        val target = ByteBuffer.allocate(1)
        assertEquals(reason, 0, controller.pull(runtime, id, packet.sequence, packet.ackToken, target))
        assertEquals(0, target.position())
      } finally { controller.destroy().get(2, TimeUnit.SECONDS) }
      assertEquals(0, controller.deliveryStatus().outstandingChunks)
    }
  }

  @Test fun successorCoalescesDeviceChangesUntilTheDestroyedOwnerPhysicallyReleases() {
    val supervisor = UsbTransportSupervisor()
    val first = Harness(raw, supervisor)
    val second = Harness(raw, supervisor)
    val releasing = CountDownLatch(1)
    val allowRelease = CountDownLatch(1)
    try {
      first.controller.connect(first.device(), Port(onClose = { releasing.countDown(); allowRelease.await() })).get(2, TimeUnit.SECONDS)
      val closing = first.controller.destroy()
      assertTrue(releasing.await(2, TimeUnit.SECONDS))
      failure(closing)
      second.controller.updateDevices(emptyList(), detached = raw)
      second.controller.updateDevices(listOf(raw), attached = raw)
      second.controller.updateDevices(listOf(raw))
      assertFalse("new module must keep device events behind the old handle", second.changed.await(150, TimeUnit.MILLISECONDS))
      failure(second.controller.connect(second.device(), Port()))
      allowRelease.countDown()
      assertTrue(second.changed.await(2, TimeUnit.SECONDS))
      second.controller.connect(second.device(), Port()).get(2, TimeUnit.SECONDS)
      assertTrue(second.connected.await(2, TimeUnit.SECONDS))
      assertEquals(listOf("devices", "connecting", "connected"), second.events.toList())
    } finally {
      allowRelease.countDown()
      first.controller.destroy()
      second.controller.destroy().get(2, TimeUnit.SECONDS)
    }
  }

  @Test fun deviceEventQueuedBeforeDetachStillFollowsTheTerminalStateAfterCleanup() {
    val publishingConnected = CountDownLatch(1)
    val releaseEventQueue = CountDownLatch(1)
    val finished = CountDownLatch(2)
    val events = Collections.synchronizedList(mutableListOf<String>())
    val controller = UsbSerialController(
      onState = {
        events.add(it.state)
        if (it.state == "connected") { publishingConnected.countDown(); releaseEventQueue.await() }
        if (it.state == "disconnected") finished.countDown()
      },
      onData = { true }, onDevicesChanged = { events.add("devices"); finished.countDown() }, onUnregister = {},
    )
    try {
      controller.updateDevices(listOf(raw), notify = false)
      val id = controller.connect(controller.devices().single(), Port()).get(2, TimeUnit.SECONDS)
      assertTrue(publishingConnected.await(2, TimeUnit.SECONDS))
      controller.updateDevices(listOf(raw))
      controller.updateDevices(emptyList(), detached = raw)
      controller.disconnect(id).get(2, TimeUnit.SECONDS)
      // Force the controller to reconcile physical release while its event queue is still stalled.
      controller.updateDevices(listOf(raw), attached = raw)
      val next = controller.connect(controller.devices().single(), Port()).get(2, TimeUnit.SECONDS)
      assertNotEquals(id, next)
      releaseEventQueue.countDown()
      assertTrue(finished.await(2, TimeUnit.SECONDS))
      assertEquals(listOf("connecting", "connected", "disconnected", "devices"), events.toList().take(4))
    } finally { releaseEventQueue.countDown(); controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun finalOwnershipReleaseAndCloseWatchdogHaveOneArbitrationPoint() {
    val h = Harness(raw)
    val publishing = CountDownLatch(1)
    val release = CountDownLatch(1)
    val id = h.controller.connect(h.device(), Port()).get(2, TimeUnit.SECONDS)
    val activeField = h.controller.javaClass.getDeclaredField("active").apply { isAccessible = true }
    val active = requireNotNull(activeField.get(h.controller))
    val session = active.javaClass.getDeclaredField("session").apply { isAccessible = true }.get(active) as UsbSerialSession
    val observed = org.mockito.Mockito.spy(session.termination)
    org.mockito.Mockito.doAnswer { call -> publishing.countDown(); release.await(); call.callRealMethod() }.`when`(observed).complete(Unit)
    session.javaClass.getDeclaredField("termination").apply { isAccessible = true }.set(session, observed)
    try {
      val close = h.controller.disconnect(id)
      assertTrue(publishing.await(2, TimeUnit.SECONDS))
      Thread.sleep(1200)
      release.countDown()
      close.get(2, TimeUnit.SECONDS)
      assertFalse(h.events.contains("error"))
    } finally { release.countDown(); runCatching { h.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun detachCleanupIntentSurvivesAStalledResetThatThenFails() {
    val resetting = CountDownLatch(1)
    val release = CountDownLatch(1)
    val attempts = AtomicInteger()
    val h = Harness(raw)
    val port = Port(onClose = {
      if (attempts.incrementAndGet() == 1) { resetting.countDown(); release.await(); throw IOException("reset failed after detach") }
    })
    try {
      val id = h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
      val close = h.controller.disconnect(id)
      assertTrue(resetting.await(2, TimeUnit.SECONDS))
      h.controller.updateDevices(emptyList(), detached = raw)
      release.countDown()
      close.get(2, TimeUnit.SECONDS)
      assertTrue(h.changed.await(2, TimeUnit.SECONDS))
      assertEquals(2, attempts.get())
    } finally { release.countDown(); runCatching { h.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun retryAfterARejectedCleanupReturnsAFreshObservableAttempt() {
    val allow = java.util.concurrent.atomic.AtomicBoolean(false)
    val h = Harness(raw)
    try {
      val id = h.controller.connect(h.device(), Port(onClose = { if (!allow.get()) throw IOException("reset failed") })).get(2, TimeUnit.SECONDS)
      val first = h.controller.disconnect(id)
      failure(first)
      allow.set(true)
      val retry = h.controller.disconnect(id)
      assertNotSame(first, retry)
      retry.get(2, TimeUnit.SECONDS)
    } finally { allow.set(true); runCatching { h.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun destructionRetainsDetachSupervisionUntilTheHandleIsReleased() {
    val resetting = CountDownLatch(1)
    val release = CountDownLatch(1)
    val attempts = AtomicInteger()
    val h = Harness(raw)
    try {
      h.controller.connect(h.device(), Port(onClose = {
        if (attempts.incrementAndGet() == 1) { resetting.countDown(); release.await(); throw IOException("destroyed reset failed") }
      })).get(2, TimeUnit.SECONDS)
      val destroyed = h.controller.destroy()
      assertTrue(resetting.await(2, TimeUnit.SECONDS))
      assertEquals("detach supervision must outlive a pending handle", 0, h.unregistered.get())
      h.controller.updateDevices(emptyList(), detached = raw)
      release.countDown()
      destroyed.get(2, TimeUnit.SECONDS)
      val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
      while (h.unregistered.get() == 0 && System.nanoTime() < deadline) Thread.sleep(5)
      assertEquals(1, h.unregistered.get())
    } finally { release.countDown(); runCatching { h.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun aSecondModuleCanObserveAndRetryTheDestroyedOwnerWithoutTakingItsSlot() {
    val supervisor = UsbTransportSupervisor()
    val first = Harness(raw, supervisor)
    val second = Harness(raw, supervisor)
    val reset = CountDownLatch(1)
    val release = CountDownLatch(1)
    val attempts = AtomicInteger()
    val port = Port(onClose = {
      if (attempts.incrementAndGet() == 1) {
        reset.countDown()
        release.await()
        throw IOException("first reset failed")
      }
    })
    try {
      val oldSession = first.controller.connect(first.device(), port).get(2, TimeUnit.SECONDS)
      val destroyed = first.controller.destroy()
      assertTrue(reset.await(2, TimeUnit.SECONDS))
      val rejectedPort = Port()
      failure(second.controller.connect(second.device(), rejectedPort))
      assertEquals(0, rejectedPort.opens.get())
      failure(destroyed)
      val quarantined = second.controller.cleanupStatus()
      assertEquals(oldSession, quarantined.sessionId)
      assertEquals("quarantined", quarantined.state)
      assertTrue(quarantined.destroyRequested)
      assertTrue(quarantined.nativeCallActive)
      assertEquals(0, first.unregistered.get())

      val retry = second.controller.disconnect(oldSession)
      assertNotSame(destroyed, retry)
      assertTrue(second.controller.cleanupStatus().retryPending)
      release.countDown()
      retry.get(2, TimeUnit.SECONDS)
      assertTrue(first.unregisterDone.await(2, TimeUnit.SECONDS))
      assertEquals("released", second.controller.cleanupStatus().state)
      assertEquals(2, second.controller.cleanupStatus().attempts)
      val newSession = second.controller.connect(second.device(), Port()).get(2, TimeUnit.SECONDS)
      assertNotEquals(oldSession, newSession)
      failure(second.controller.disconnect(oldSession))
      failure(second.controller.write(byteArrayOf(1), oldSession))
      assertEquals(1, second.controller.write(byteArrayOf(1), newSession).get(2, TimeUnit.SECONDS))
    } finally {
      release.countDown()
      runCatching { first.controller.destroy().get(2, TimeUnit.SECONDS) }
      second.controller.destroy().get(2, TimeUnit.SECONDS)
    }
  }

  @Test fun aStalledDataConsumerHasABoundedReceiveQueueAndCannotHoldCleanup() {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val fifthRead = CountDownLatch(1)
    val reads = AtomicInteger()
    val controller = UsbSerialController(
      onState = {},
      onData = { entered.countDown(); release.await(); true },
      onDevicesChanged = {}, onUnregister = {},
    )
    controller.updateDevices(listOf(raw), notify = false)
    val port = Port(onRead = { bytes, _ ->
      val count = reads.incrementAndGet()
      if (count > 1) entered.await()
      if (count == 5) fifthRead.countDown()
      if (count <= 8) { bytes[0] = 1; 1 } else { Thread.sleep(100); 0 }
    })
    try {
      controller.setPacketRuntime(JavaScriptContextHolder(1L))
      controller.setDataObserved(true)
      val id = controller.connect(controller.devices().single(), port).get(2, TimeUnit.SECONDS)
      assertTrue(controller.activateSession(id))
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      assertTrue(fifthRead.await(2, TimeUnit.SECONDS))
      assertFalse("backpressure must not close an attached USB port", port.closing.await(200, TimeUnit.MILLISECONDS))
      assertEquals(5, reads.get())
      controller.disconnect(id).get(2, TimeUnit.SECONDS)
      assertEquals(0, controller.deliveryStatus().outstandingChunks)
    } finally { release.countDown(); controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun aFullDeliveryWindowPausesReadingAndResumesInOrderWithoutClosing() {
    val packets = java.util.concurrent.LinkedBlockingQueue<UsbSerialDataPacket>()
    val fifthRead = CountDownLatch(1)
    val reads = AtomicInteger()
    val runtime = JavaScriptContextHolder(1L)
    val controller = UsbSerialController(
      onState = {},
      onData = { packets.add(it); true },
      onDevicesChanged = {}, onUnregister = {},
    )
    controller.updateDevices(listOf(raw), notify = false)
    val port = Port(onRead = { bytes, _ ->
      val read = reads.incrementAndGet()
      if (read == 5) fifthRead.countDown()
      if (read <= 5) { bytes[0] = read.toByte(); 1 } else { Thread.sleep(100); 0 }
    })
    try {
      controller.setPacketRuntime(runtime)
      controller.setDataObserved(true)
      val id = controller.connect(controller.devices().single(), port).get(2, TimeUnit.SECONDS)
      assertTrue(controller.activateSession(id))
      val initial = (1..4).map { checkNotNull(packets.poll(2, TimeUnit.SECONDS)) }
      assertTrue(fifthRead.await(2, TimeUnit.SECONDS))
      assertFalse("a full delivery window must not close the port", port.closing.await(200, TimeUnit.MILLISECONDS))
      assertEquals(5, reads.get())
      assertEquals(4, controller.deliveryStatus(id).outstandingChunks)
      assertEquals(listOf(1, 2, 3, 4), initial.map { it.sequence })
      val first = initial.first()
      assertEquals(1, controller.pull(runtime, id, first.sequence, first.ackToken, ByteBuffer.allocate(1)))
      assertTrue(controller.acknowledge(id, first.sequence, first.ackToken))
      val next = checkNotNull(packets.poll(2, TimeUnit.SECONDS))
      val target = ByteBuffer.allocate(1)
      assertEquals(5, next.sequence)
      assertEquals(1, controller.pull(runtime, id, next.sequence, next.ackToken, target))
      assertEquals(5, target.get(0).toInt())
      controller.disconnect(id).get(2, TimeUnit.SECONDS)
    } finally { controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun lateAttachForTheAlreadyDiscoveredDevicePreservesPermissionAndConnection() {
    val h = Harness(raw)
    val current = h.device()
    var outcome: UsbPermissionOutcome? = null
    val replied = CountDownLatch(1)
    h.controller.permission.begin("late", current, listOf(current)) { outcome = it; replied.countDown() }
    val port = Port()
    try {
      h.controller.connect(current, port).get(2, TimeUnit.SECONDS)
      h.controller.updateDevices(listOf(raw), attached = raw)
      assertEquals(current, h.device())
      assertEquals(null, outcome)
      assertEquals(0, port.closes.get())
      h.controller.permission.result("late", raw, true, h.controller.devices())
      assertTrue(replied.await(2, TimeUnit.SECONDS))
      assertEquals(UsbPermissionStatus.GRANTED, outcome?.status)
    } finally { h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun staleAttachExtraCannotOverwriteTheAuthoritativeSnapshot() {
    val h = Harness(raw)
    val newer = raw.copy(productId = 42)
    h.controller.updateDevices(listOf(newer), notify = false)
    val current = h.device()
    h.controller.updateDevices(listOf(newer), attached = raw)
    assertEquals(current, h.device())
    h.controller.updateDevices(emptyList(), attached = raw)
    assertTrue(h.controller.devices().isEmpty())
    h.controller.destroy().get(2, TimeUnit.SECONDS)
  }

  @Test fun blockedDisconnectedEventCannotDelayResourceCompletionOrOtherDeadlines() {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val first = UsbSerialController(
      onState = { if (it.state == "disconnected") { entered.countDown(); release.await() } },
      onData = { true }, onDevicesChanged = {}, onUnregister = {},
    )
    first.updateDevices(listOf(raw), notify = false)
    val otherGate = CountDownLatch(1)
    val other = Harness(raw)
    try {
      val firstId = first.connect(first.devices().single(), Port()).get(2, TimeUnit.SECONDS)
      val disconnected = first.disconnect(firstId)
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      assertTrue("resource future must settle before events", disconnected.isDone)
      val otherId = other.controller.connect(other.device(), Port(onClose = { otherGate.await() })).get(2, TimeUnit.SECONDS)
      failure(other.controller.disconnect(otherId))
      assertFalse(other.events.contains("disconnected"))
    } finally { release.countDown(); otherGate.countDown(); first.destroy().get(2, TimeUnit.SECONDS); runCatching { other.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun blockedCloseTimeoutEventCannotHoldItsFutureOrTheNextWatchdog() {
    val entered = CountDownLatch(1)
    val releaseEvent = CountDownLatch(1)
    val closeGate = CountDownLatch(1)
    val first = UsbSerialController(
      onState = { if (it.reason == "close-timeout") { entered.countDown(); releaseEvent.await() } },
      onData = { true }, onDevicesChanged = {}, onUnregister = {},
    )
    first.updateDevices(listOf(raw), notify = false)
    val otherGate = CountDownLatch(1)
    val other = Harness(raw)
    try {
      val firstId = first.connect(first.devices().single(), Port(onClose = { closeGate.await() })).get(2, TimeUnit.SECONDS)
      val timeout = first.disconnect(firstId)
      assertTrue(entered.await(2, TimeUnit.SECONDS))
      assertTrue("timeout result must settle before event consumers", timeout.isDone)
      val otherId = other.controller.connect(other.device(), Port(onClose = { otherGate.await() })).get(2, TimeUnit.SECONDS)
      failure(other.controller.disconnect(otherId))
    } finally { releaseEvent.countDown(); closeGate.countDown(); otherGate.countDown(); runCatching { first.destroy().get(2, TimeUnit.SECONDS) }; runCatching { other.controller.destroy().get(2, TimeUnit.SECONDS) } }
  }

  @Test fun failedFirmwareResetKeepsTheConnectionQuarantined() {
    val h = Harness(raw)
    val id = h.controller.connect(h.device(), Port(onClose = { throw IOException("DTR reset failed") })).get(2, TimeUnit.SECONDS)
    failure(h.controller.disconnect(id))
    failure(h.controller.connect(h.device(), Port()))
    runCatching { h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun writeDuringOpenIsRejectedWithoutAbortingTheConnection() {
    val gate = CountDownLatch(1)
    val port = Port(onOpen = { gate.await() })
    val h = Harness(raw)
    try {
      val connected = h.controller.connect(h.device(), port)
      assertTrue(port.opening.await(2, TimeUnit.SECONDS))
      val openingId = requireNotNull(h.controller.cleanupStatus().sessionId)
      failure(h.controller.write(byteArrayOf(1), openingId))
      assertEquals(0, port.closes.get())
      gate.countDown()
      val id = connected.get(2, TimeUnit.SECONDS)
      assertEquals(1, h.controller.write(byteArrayOf(2), id).get(2, TimeUnit.SECONDS))
      assertEquals(listOf("connecting", "connected"), h.events.toList())
    } finally { gate.countDown(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun burstAdmissionIsBoundedAndBusyCallsDoNotCloseAHealthyWriter() {
    val gate = CountDownLatch(1)
    val port = Port(onWrite = { gate.await() })
    val h = Harness(raw)
    try {
      val id = h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
      val first = h.controller.write(ByteArray(4096), id)
      assertTrue(port.writing.await(2, TimeUnit.SECONDS))
      val burst = (1..32).map { h.controller.write(ByteArray(4096), id) }
      assertTrue("at most four payloads may be pending", burst.count { !it.isDone } <= 3)
      assertEquals(0, port.closes.get())
      gate.countDown()
      assertEquals(4096, first.get(2, TimeUnit.SECONDS))
      burst.forEach { runCatching { it.get(2, TimeUnit.SECONDS) } }
      assertEquals(1, h.controller.write(byteArrayOf(3), id).get(2, TimeUnit.SECONDS))
      assertEquals(0, port.closes.get())
    } finally { gate.countDown(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun detachCoalescesAttachNotificationsUntilCleanupAndStateFinish() {
    val closeGate = CountDownLatch(1)
    val port = Port(onClose = { closeGate.await() })
    val h = Harness(raw)
    try {
      h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
      h.controller.updateDevices(emptyList(), detached = raw)
      assertTrue(port.closing.await(2, TimeUnit.SECONDS))
      h.controller.updateDevices(listOf(raw), attached = raw)
      h.controller.updateDevices(listOf(raw))
      assertEquals(listOf("connecting", "connected"), h.events.toList())
      failure(h.controller.connect(h.device(), Port()))
      closeGate.countDown()
      assertTrue(h.changed.await(2, TimeUnit.SECONDS))
      assertEquals(listOf("connecting", "connected", "disconnected", "devices"), h.events.toList())
    } finally { closeGate.countDown(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun addressReuseInvalidatesTheOldIdentityBeforeOpenSideEffects() {
    val h = Harness(raw)
    val old = h.device()
    val port = Port()
    h.controller.updateDevices(emptyList(), detached = raw)
    h.controller.updateDevices(listOf(raw), attached = raw)
    assertNotEquals(old, h.device())
    failure(h.controller.connect(old, port))
    assertEquals(0, port.opens.get())
    h.controller.destroy().get(2, TimeUnit.SECONDS)
  }

  @Test fun observedDetachInvalidatesPermissionWhenTheAddressTupleIsReused() {
    val h = Harness(raw)
    val old = h.device()
    var outcome: UsbPermissionOutcome? = null
    val replied = CountDownLatch(1)
    h.controller.permission.begin("old", old, listOf(old)) { outcome = it; replied.countDown() }
    h.controller.updateDevices(emptyList(), detached = raw)
    h.controller.updateDevices(listOf(raw), attached = raw)
    h.controller.permission.result("old", old, true, h.controller.devices())
    assertTrue(replied.await(2, TimeUnit.SECONDS))
    assertEquals(UsbPermissionStatus.DETACHED, outcome?.status)
    assertNotEquals(old, outcome?.current)
    h.controller.destroy().get(2, TimeUnit.SECONDS)
  }

  @Test fun detachDuringOpenCannotPublishConnectedOrAcceptWrites() {
    val port = Port(onOpen = { closed -> closed.await() })
    val h = Harness(raw)
    val connected = h.controller.connect(h.device(), port)
    assertTrue(port.opening.await(2, TimeUnit.SECONDS))
    val openingId = requireNotNull(h.controller.cleanupStatus().sessionId)
    h.controller.updateDevices(emptyList(), detached = raw)
    failure(connected)
    assertTrue(h.changed.await(2, TimeUnit.SECONDS))
    failure(h.controller.write(byteArrayOf(1), openingId))
    assertFalse(h.events.contains("connected"))
    assertEquals(1, port.closes.get())
    h.controller.destroy().get(2, TimeUnit.SECONDS)
  }

  @Test fun actualPortWriteFailureClosesBeforePublishingError() {
    val port = Port(onWrite = { throw IOException("port failure") })
    val h = Harness(raw)
    val id = h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
    failure(h.controller.write(byteArrayOf(1), id))
    assertTrue(h.error.await(2, TimeUnit.SECONDS))
    assertEquals(1, port.closes.get())
    assertEquals(listOf("connecting", "connected", "error"), h.events.toList())
    h.controller.destroy().get(2, TimeUnit.SECONDS)
  }

  @Test fun destroyCancelsPermissionUnregistersOnceAndSuppressesLateEvents() {
    val port = Port()
    val h = Harness(raw)
    var result: UsbPermissionOutcome? = null
    val replied = CountDownLatch(1)
    h.controller.permission.begin("pending", h.device(), listOf(h.device())) { result = it; replied.countDown() }
    h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
    assertTrue(h.connected.await(2, TimeUnit.SECONDS))
    h.controller.destroy().get(2, TimeUnit.SECONDS)
    h.controller.destroy().get(2, TimeUnit.SECONDS)
    h.controller.updateDevices(listOf(raw), attached = raw)
    assertTrue(replied.await(2, TimeUnit.SECONDS))
    assertEquals(UsbPermissionStatus.DETACHED, result?.status)
    assertTrue(h.unregisterDone.await(2, TimeUnit.SECONDS))
    assertEquals(1, h.unregistered.get())
    assertEquals(1, port.closes.get())
    assertEquals(listOf("connecting", "connected"), h.events.toList())
  }

  @Test fun closeDeadlineKeepsTheSlotAndDeviceEventsQuarantinedUntilActualTermination() {
    val gate = CountDownLatch(1)
    val h = Harness(raw)
    val port = Port(onClose = { gate.await() })
    try {
      val id = h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
      failure(h.controller.disconnect(id))
      h.controller.updateDevices(listOf(raw), attached = raw)
      failure(h.controller.connect(h.device(), Port()))
      assertFalse(h.events.contains("devices"))
      assertFalse(h.events.contains("disconnected"))
      gate.countDown()
      assertTrue(h.changed.await(2, TimeUnit.SECONDS))
      assertEquals(listOf("connecting", "connected", "error", "disconnected", "devices"), h.events.toList())
    } finally { gate.countDown(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  @Test fun anUncooperativeWriteStillHasAnOperationAndCloseDeadline() {
    val gate = CountDownLatch(1)
    val h = Harness(raw)
    val port = Port(onWrite = {
      while (gate.count > 0) { try { gate.await() } catch (_: InterruptedException) { } }
    })
    try {
      val id = h.controller.connect(h.device(), port).get(2, TimeUnit.SECONDS)
      failure(h.controller.write(byteArrayOf(1), id))
      assertTrue(port.closing.await(300, TimeUnit.MILLISECONDS))
      failure(h.controller.disconnect(id))
      failure(h.controller.connect(h.device(), Port()))
      assertEquals(1, port.closes.get())
    } finally {
      gate.countDown()
      assertTrue(h.finished.await(2, TimeUnit.SECONDS))
      h.controller.destroy().get(2, TimeUnit.SECONDS)
    }
  }

  @Test fun anUncooperativeOpenCannotHoldConnectForever() {
    val gate = CountDownLatch(1)
    val h = Harness(raw)
    val port = Port(onOpen = {
      while (gate.count > 0) { try { gate.await() } catch (_: InterruptedException) { } }
    })
    try {
      val connect = h.controller.connect(h.device(), port)
      assertThrows(ExecutionException::class.java) { connect.get(3, TimeUnit.SECONDS) }
      assertTrue(port.closing.await(300, TimeUnit.MILLISECONDS))
      failure(h.controller.connect(h.device(), Port()))
      assertFalse(h.events.contains("connected"))
    } finally { gate.countDown(); h.controller.destroy().get(2, TimeUnit.SECONDS) }
  }

  private fun failure(future: UsbOperation<*>) =
    assertThrows(ExecutionException::class.java) { future.get(2, TimeUnit.SECONDS) }

  private class Harness(raw: UsbDeviceIdentity, supervisor: UsbTransportSupervisor = UsbTransportSupervisor()) {
    val events = Collections.synchronizedList(mutableListOf<String>())
    val changed = CountDownLatch(1)
    val connected = CountDownLatch(1)
    val error = CountDownLatch(1)
    val finished = CountDownLatch(1)
    val unregistered = AtomicInteger()
    val unregisterDone = CountDownLatch(1)
    val controller = UsbSerialController(
      onState = { packet ->
        events.add(packet.state)
        if (packet.state == "connected") connected.countDown()
        if (packet.state == "error") error.countDown()
        if (packet.state == "disconnected" || (packet.state == "error" && packet.reason != "close-timeout")) finished.countDown()
      },
      onData = { true },
      onDevicesChanged = { events.add("devices"); changed.countDown() },
      onUnregister = { unregistered.incrementAndGet(); unregisterDone.countDown() },
      supervisor = supervisor,
    ).apply { updateDevices(listOf(raw), notify = false) }
    fun device() = controller.devices().single()
  }

  private class Port(
    private val onOpen: (CountDownLatch) -> Unit = {},
    private val onWrite: () -> Unit = {},
    private val onClose: () -> Unit = {},
    private val onRead: ((ByteArray, Int) -> Int)? = null,
  ) : UsbSerialPortIo {
    val opens = AtomicInteger()
    val closes = AtomicInteger()
    val opening = CountDownLatch(1)
    val writing = CountDownLatch(1)
    val closing = CountDownLatch(1)
    private val closed = CountDownLatch(1)
    override fun open() { opens.incrementAndGet(); opening.countDown(); onOpen(closed) }
    override fun write(bytes: ByteArray, timeoutMs: Int) { writing.countDown(); onWrite() }
    override fun read(bytes: ByteArray, timeoutMs: Int): Int {
      onRead?.let { return it(bytes, timeoutMs) }
      closed.await(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      return 0
    }
    override fun close() { closes.incrementAndGet(); closing.countDown(); onClose(); closed.countDown() }
  }
}

class UsbSerialDeliveryWindowTest {
  private val window = UsbSerialDeliveryWindow()
  private fun reserve(sequence: Int, bytes: ByteArray = ByteArray(4096)) =
    window.reserve("current", 11, sequence, ByteBuffer.wrap(bytes))

  @Test fun eventCannotCarryAByteArrayOrReleaseCreditBeforeAPull() {
    val token = requireNotNull(reserve(1, byteArrayOf(42)))
    assertEquals(0, window.pull("current", 1, token, ByteBuffer.allocate(1)))
    val event = requireNotNull(window.beginSend(token))
    assertEquals(mapOf("sessionId" to "current", "deviceId" to 11, "sequence" to 1,
      "ackToken" to token, "byteLength" to 1), event.metadata())
    assertFalse(window.acknowledge("current", 1, token))
  }

  @Test fun fourUnacknowledgedCopiesKeepAllCreditsEvenAfterPullReturns() {
    val retained = (1..4).map { sequence ->
      val token = requireNotNull(reserve(sequence))
      val event = requireNotNull(window.beginSend(token))
      assertEquals(4096, window.pull("current", sequence, token, ByteBuffer.allocateDirect(4096)))
      event.metadata()
    }
    assertEquals(4, window.status().outstandingChunks)
    assertEquals(16384, window.status().retainedByteArrayBudget)
    assertNull(reserve(5))
    assertTrue(window.acknowledge("current", 1, retained.first()["ackToken"] as String))
    assertNotNull(reserve(5))
    assertNull(reserve(6))
  }

  @Test fun pullCopiesOnlyTheBorrowedReadRangeOnceIntoTheMatchingDestination() {
    val scratch = byteArrayOf(9, 0, -1, 42, 9)
    val token = requireNotNull(window.reserve("current", 11, 1, ByteBuffer.wrap(scratch, 1, 3)))
    scratch.fill(0)
    requireNotNull(window.beginSend(token))
    val target = ByteBuffer.allocateDirect(3)
    assertEquals(0, window.pull("old", 1, token, target))
    assertEquals(0, window.pull("current", 2, token, target))
    assertEquals(0, window.pull("current", 1, "guessed", target))
    assertEquals(0, window.pull("current", 1, token, ByteBuffer.allocate(2)))
    assertEquals(3, window.pull("current", 1, token, target))
    assertArrayEquals(byteArrayOf(0, -1, 42), ByteArray(3).also { target.flip(); target.get(it) })
    assertEquals(0, window.pull("current", 1, token, ByteBuffer.allocate(3)))
    assertFalse(window.acknowledge("old", 1, token))
    assertFalse(window.acknowledge("current", 2, token))
    assertFalse(window.acknowledge("current", 1, "guessed"))
    assertTrue(window.acknowledge("current", 1, token))
    assertFalse(window.acknowledge("current", 1, token))
    assertEquals(0, window.status().outstandingChunks)
  }

  @Test fun closingDropsUnsentAnnouncedAndPulledChunksWithoutWaitingForAnInvoker() {
    val tokens = (1..3).map { requireNotNull(reserve(it)) }
    requireNotNull(window.beginSend(tokens[1]))
    requireNotNull(window.beginSend(tokens[2]))
    assertEquals(4096, window.pull("current", 3, tokens[2], ByteBuffer.allocate(4096)))
    val other = requireNotNull(window.reserve("other", 11, 1, ByteBuffer.wrap(byteArrayOf(1))))
    window.cancelSession("current")
    assertNull(window.beginSend(tokens[0]))
    assertEquals(0, window.pull("current", 2, tokens[1], ByteBuffer.allocate(4096)))
    assertFalse(window.acknowledge("current", 3, tokens[2]))
    assertEquals(1, window.status().outstandingChunks)
    assertNotNull(window.beginSend(other))
  }

  @Test fun invalidLengthsNeverEnterTheWindow() {
    assertThrows(IllegalArgumentException::class.java) { reserve(1, ByteArray(0)) }
    assertThrows(IllegalArgumentException::class.java) { reserve(1, ByteArray(4097)) }
    assertEquals(0, window.status().outstandingChunks)
  }
}
