package expo.modules.boardpilotusb

import com.facebook.react.bridge.JavaScriptContextHolder
import java.nio.ByteBuffer
import java.util.UUID

internal data class UsbSerialDataPacket(
  val sessionId: String, val sequence: Int, val ackToken: String, val deviceId: Int, val byteLength: Int,
) {
  fun metadata(): Map<String, Any> = mapOf(
    "sessionId" to sessionId, "sequence" to sequence, "ackToken" to ackToken,
    "deviceId" to deviceId, "byteLength" to byteLength,
  )
}
internal data class UsbSerialStatePacket(
  val sessionId: String, val stateSequence: Int, val state: String, val deviceId: Int, val reason: String?,
)
internal data class UsbDeliveryStatus(
  val capacity: Int, val outstandingChunks: Int, val quarantinedChunks: Int, val retainedByteArrayBudget: Int,
)

// Only this window owns delivery payloads. Neither a queued event nor a promise
// result receives a reference. Pull copies into JS storage before releasing the lock.
internal class UsbSerialDeliveryWindow {
  private class Credit(val packet: UsbSerialDataPacket, val bytes: ByteArray) {
    var announced = false
    var pulled = false
  }
  private val lock = Any()
  private val credits = mutableMapOf<String, Credit>()

  fun reserve(sessionId: String, deviceId: Int, sequence: Int, source: ByteBuffer): String? = synchronized(lock) {
    val size = source.remaining()
    require(size in 1..UsbSerialSession.READ_BUFFER_BYTES)
    if (credits.size >= CAPACITY) return null
    val token = UUID.randomUUID().toString()
    val packet = UsbSerialDataPacket(sessionId, sequence, token, deviceId, size)
    credits[token] = Credit(packet, ByteArray(size).also { source.get(it) })
    token
  }

  fun beginSend(token: String): UsbSerialDataPacket? = synchronized(lock) {
    val credit = credits[token] ?: return null
    if (credit.announced) return null
    credit.announced = true
    credit.packet
  }

  private fun matching(sessionId: String, sequence: Int, token: String) = credits[token]?.takeIf {
    it.announced && it.packet.sessionId == sessionId && it.packet.sequence == sequence
  }

  fun pull(sessionId: String, sequence: Int, token: String, target: ByteBuffer): Int = synchronized(lock) {
    val credit = matching(sessionId, sequence, token) ?: return 0
    if (credit.pulled || target.remaining() != credit.bytes.size) return 0
    target.put(credit.bytes)
    credit.pulled = true
    credit.bytes.size
  }

  fun acknowledge(sessionId: String, sequence: Int, token: String): Boolean = synchronized(lock) {
    if (matching(sessionId, sequence, token)?.pulled != true) return false
    credits.remove(token)
    true
  }

  fun cancelSession(sessionId: String) = synchronized(lock) {
    credits.values.removeAll { it.packet.sessionId == sessionId }
  }

  fun status(sessionId: String? = null): UsbDeliveryStatus = synchronized(lock) {
    val count = credits.values.count { sessionId == null || it.packet.sessionId == sessionId }
    UsbDeliveryStatus(CAPACITY, count, 0, CAPACITY * UsbSerialSession.READ_BUFFER_BYTES)
  }

  companion object {
    private const val CAPACITY = 4
    val process = UsbSerialDeliveryWindow()
  }
}

internal fun JavaScriptContextHolder.isDestroyed() = synchronized(this) { get() == 0L }
