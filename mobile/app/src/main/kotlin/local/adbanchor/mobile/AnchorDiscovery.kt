package local.adbanchor.mobile

import android.os.SystemClock
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException

data class DiscoveredMac(val name: String, val host: String, val port: Int, val version: String)

/**
 * Finds ADB Anchor on the same Wi-Fi with a tiny UDP broadcast probe. The Mac answers with its
 * name and phone-listener port, so the phone can follow it when its IP address changes.
 */
object AnchorDiscovery {
  const val PORT = 47825
  private const val PROBE_INTERVAL_MS = 650L

  fun discover(targetName: String?, timeoutMs: Long = 2400L): List<DiscoveredMac> {
    val socket = DatagramSocket(null)
    try {
      socket.reuseAddress = true
      socket.bind(InetSocketAddress("0.0.0.0", 0))
      socket.broadcast = true
      socket.soTimeout = 180
      val payload = JSONObject()
        .put("app", "adb-anchor")
        .put("type", "discover")
        .put("v", 1)
        .toString()
        .toByteArray(Charsets.UTF_8)
      val targets = probeTargets()
      val found = LinkedHashMap<String, DiscoveredMac>()
      val started = SystemClock.elapsedRealtime()
      var nextSend = 0L
      while (true) {
        val now = SystemClock.elapsedRealtime()
        if (now - started >= timeoutMs) break
        if (now >= nextSend) {
          for (target in targets) {
            try {
              socket.send(DatagramPacket(payload, payload.size, target, PORT))
            } catch (_: Exception) {
              // Some interfaces reject broadcasts; the others still get a chance.
            }
          }
          nextSend = now + PROBE_INTERVAL_MS
        }
        try {
          val buffer = ByteArray(2048)
          val packet = DatagramPacket(buffer, buffer.size)
          socket.receive(packet)
          val offers = parseOffer(packet) ?: continue
          for (offer in offers) found["${offer.name}|${offer.host}:${offer.port}"] = offer
          if (!targetName.isNullOrBlank() && offers.any { it.name.equals(targetName, ignoreCase = true) }) break
        } catch (_: SocketTimeoutException) {
          // Keep listening until the deadline.
        } catch (_: Exception) {
          // Ignore malformed packets and keep looking.
        }
      }
      return found.values.toList()
    } catch (_: Exception) {
      return emptyList()
    } finally {
      try { socket.close() } catch (_: Exception) {}
    }
  }

  private fun parseOffer(packet: DatagramPacket): List<DiscoveredMac>? {
    val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
    val json = try { JSONObject(text) } catch (_: Exception) { return null }
    if (json.optString("app") != "adb-anchor" || json.optString("type") != "offer") return null
    val port = json.optInt("mobilePort", json.optInt("port", 0))
    if (port !in 1..65535) return null
    val name = json.optString("name", "").trim()
    val version = json.optString("version", "")
    val announced = json.optString("host", "").trim()
    val source = packet.address?.hostAddress?.substringBefore('%') ?: ""
    val hosts = LinkedHashSet<String>()
    if (announced.isNotBlank()) hosts.add(announced)
    if (source.isNotBlank()) hosts.add(source)
    if (hosts.isEmpty()) return null
    return hosts.map { DiscoveredMac(name, it, port, version) }
  }

  private fun probeTargets(): List<InetAddress> {
    val out = LinkedHashSet<InetAddress>()
    fun add(host: String) {
      try { out.add(InetAddress.getByName(host)) } catch (_: Exception) {}
    }
    add("255.255.255.255")
    // The Android emulator reaches its host Mac through 10.0.2.2.
    add("10.0.2.2")
    try {
      val interfaces = NetworkInterface.getNetworkInterfaces()
      while (interfaces != null && interfaces.hasMoreElements()) {
        val nif = interfaces.nextElement()
        if (!nif.isUp || nif.isLoopback) continue
        for (address in nif.interfaceAddresses) {
          val broadcast = address.broadcast ?: continue
          out.add(broadcast)
        }
      }
    } catch (_: Exception) {
      // Fall back to the limited broadcast address.
    }
    return out.toList()
  }
}
