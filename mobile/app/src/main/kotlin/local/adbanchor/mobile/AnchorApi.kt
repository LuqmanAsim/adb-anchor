package local.adbanchor.mobile

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** One Mac the phone is linked to. */
data class Link(
  val id: String,
  val host: String,
  val port: Int,
  val token: String,
  val macName: String,
) {
  val address: String get() = "$host:$port"
}

data class Battery(val level: Int, val charging: Boolean, val statusText: String)

data class Wired(val state: String?) {
  val connected: Boolean get() = state == "device"
  val unauthorized: Boolean get() = state == "unauthorized"
}

data class Wifi(val enabled: Boolean, val connected: Boolean)

data class Device(
  val id: String,
  val kind: String,
  val name: String,
  val brand: String,
  val model: String,
  val android: String,
  val ip: String?,
  val online: Boolean,
  val status: String,
  val busy: String?,
  val wired: Wired?,
  val wifi: Wifi,
  val canWireless: Boolean,
  val wirelessOn: Boolean,
  val saved: Boolean,
  val battery: Battery?,
)

data class LogRow(val t: Long, val level: String, val text: String)

/** One connection event the Mac wants the phone to alert about. */
data class PhoneAlert(val id: Long, val ts: Long, val kind: String, val title: String, val body: String)

/** Connection health the phone mirrors from /api/snapshot's stats. */
data class Stats(
  val drops24h: Int,
  val drops7d: Int,
  val uptimePct7d: Double,
  val lastDrop: Long?,
  val lastHeal: Long?,
  val series7d: List<Int>,
)

data class DropRow(val ts: Long, val entity: String, val name: String)

/** One shared clipboard item. Text clips carry [text]; image clips carry [file] plus size. */
data class AnchorClip(
  val id: String,
  val kind: String,
  val source: String,
  val text: String,
  val file: String,
  val w: Int,
  val h: Int,
  val at: Long,
) {
  val isImage: Boolean get() = kind == "image"
}

data class ClipboardState(
  val enabled: Boolean,
  val current: AnchorClip?,
  val history: List<AnchorClip>,
)

/** Media volume and screen brightness (0–100) the Mac last set on this phone. */
data class DeviceControls(val volume: Int?, val brightness: Int?)

/** One automation rule mirrored from the Mac. */
data class AutomationRule(
  val id: String,
  val name: String,
  val whenLabel: String,
  val then: List<String>,
  val enabled: Boolean,
)

fun parseClip(o: JSONObject?): AnchorClip? {
  if (o == null) return null
  val id = o.str("id")
  if (id.isBlank()) return null
  return AnchorClip(
    id = id,
    kind = o.str("kind").ifBlank { "text" },
    source = o.str("source").ifBlank { "mac" },
    text = o.str("text"),
    file = o.str("file"),
    w = o.optInt("w", 0),
    h = o.optInt("h", 0),
    at = o.optLong("at", 0),
  )
}

fun parseClipboard(o: JSONObject?): ClipboardState? {
  if (o == null) return null
  val list = mutableListOf<AnchorClip>()
  val arr = o.optJSONArray("history")
  if (arr != null) {
    for (i in 0 until arr.length()) {
      parseClip(arr.optJSONObject(i))?.let { list.add(it) }
    }
  }
  return ClipboardState(
    enabled = o.optBoolean("enabled", true),
    current = parseClip(o.optJSONObject("current")),
    history = list,
  )
}

/** The Mac itself — the main thing the phone app is about. */
data class MacDetails(
  val name: String,
  val host: String,
  val port: Int,
  val model: String,
  val chip: String,
  val osVersion: String,
  val adbOk: Boolean,
  val adbFound: Boolean,
  val adbVersion: String,
  val adbError: String,
  val anchorVersion: String,
  val startedAt: Long,
  val uptimeSec: Long,
  /** -1 when an older Mac helper doesn't report it. */
  val linkedPhones: Int,
  val linkListening: Boolean,
  val keepRunning: Boolean,
  val launchAtLogin: Boolean,
  val notify: Boolean,
)

data class AnchorState(
  val mac: MacDetails,
  val devices: List<Device>,
  val selectedId: String?,
  val logs: List<LogRow>,
  /** Null when talking to an older Mac helper that doesn't send an alert feed. */
  val alerts: List<PhoneAlert>?,
  /** Null when talking to an older Mac helper that doesn't send stats. */
  val stats: Stats?,
  val recentDrops: List<DropRow>,
  val clipboard: ClipboardState?,
  val controls: DeviceControls?,
  val rules: List<AutomationRule> = emptyList(),
  val serverTime: Long?,
)

class ApiException(val status: Int, message: String, val retry: Int = 0) : IOException(message)

/** Turns "192.168.1.13:47824", "192.168.1.13" or "http://192.168.1.13:47824/" into host + port. */
fun parseAddress(input: String, defaultPort: Int = 47824): Pair<String, Int>? {
  var s = input.trim()
  s = s.removePrefix("http://").removePrefix("https://")
  s = s.trimEnd('/')
  if (s.isEmpty() || s.contains(' ')) return null
  val colon = s.indexOf(':')
  if (colon < 0) return s to defaultPort
  if (colon != s.lastIndexOf(':')) return null // bare IPv6, not supported
  val host = s.substring(0, colon)
  val port = s.substring(colon + 1).toIntOrNull() ?: return null
  if (host.isBlank() || port !in 1..65535) return null
  return host to port
}

private fun JSONObject.str(key: String): String = if (isNull(key)) "" else optString(key, "")
private fun JSONObject.strOrNull(key: String): String? = if (isNull(key)) null else optString(key, "").takeIf { it.isNotEmpty() }

data class SseEvent(val event: String, val data: String)

/** One open /m/events server-sent-events stream. [readEvent] blocks until a complete event arrives. */
class EventStream internal constructor(
  private val conn: HttpURLConnection,
  private val reader: BufferedReader,
) {
  @Volatile private var closed = false

  /** Returns null at end of stream. Blank keep-alive comments come back as an event with a blank name. */
  fun readEvent(): SseEvent? {
    var event = ""
    val data = StringBuilder()
    var sawEvent = false
    while (true) {
      val line = reader.readLine() ?: return null
      if (line.isEmpty()) {
        if (data.isNotEmpty() || sawEvent) {
          return SseEvent(event.ifBlank { "message" }, data.toString())
        }
        return SseEvent("", "")
      }
      if (line.startsWith(":")) continue
      when {
        line.startsWith("event:") -> { event = line.substring(6).trim(); sawEvent = true }
        line.startsWith("data:") -> {
          if (data.isNotEmpty()) data.append('\n')
          data.append(line.substring(5).trimStart())
        }
      }
    }
  }

  fun close() {
    if (closed) return
    closed = true
    try { reader.close() } catch (_: Exception) {}
    try { conn.disconnect() } catch (_: Exception) {}
  }
}

fun parsePhoneAlert(a: JSONObject): PhoneAlert? {
  val title = a.str("title")
  if (title.isBlank()) return null
  return PhoneAlert(
    id = a.optLong("id", 0),
    ts = a.optLong("ts", 0),
    kind = a.str("kind").ifBlank { "info" },
    title = title,
    body = a.str("body"),
  )
}

class AnchorApi {
  private fun request(url: String, method: String, token: String?, body: JSONObject?): JSONObject {
    val conn = URL(url).openConnection() as HttpURLConnection
    try {
      conn.requestMethod = method
      conn.connectTimeout = 3500
      conn.readTimeout = 7000
      conn.useCaches = false
      conn.setRequestProperty("Accept", "application/json")
      if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
      if (body != null) {
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
      }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
      val json = try {
        JSONObject(text)
      } catch (_: Exception) {
        JSONObject()
      }
      if (code !in 200..299) {
        val msg = json.str("error").ifBlank {
          if (code == 401) "This phone is no longer linked to that Mac." else "The Mac answered with an error ($code)."
        }
        throw ApiException(code, msg, json.optInt("retry", 0))
      }
      return json
    } finally {
      conn.disconnect()
    }
  }

  suspend fun link(host: String, port: Int, code: String, phoneName: String): Link = withContext(Dispatchers.IO) {
    val body = JSONObject().put("code", code).put("name", phoneName).put("deviceName", phoneName)
    val r = request("http://$host:$port/m/link", "POST", null, body)
    val token = r.str("token")
    if (token.isBlank()) throw ApiException(500, "The Mac didn't send back a link. Try again.")
    Link(
      id = UUID.randomUUID().toString(),
      host = host,
      port = port,
      token = token,
      macName = r.optJSONObject("mac")?.str("name") ?: "",
    )
  }

  suspend fun state(link: Link): AnchorState = withContext(Dispatchers.IO) {
    parseState(request("http://${link.host}:${link.port}/m/state", "GET", link.token, null))
  }

  /** Opens the Mac's push stream. Blocks only while the HTTP response headers arrive. */
  fun openEvents(link: Link, readTimeoutMs: Int = 30000): EventStream {
    val conn = URL("http://${link.host}:${link.port}/m/events").openConnection() as HttpURLConnection
    try {
      conn.requestMethod = "GET"
      conn.connectTimeout = 3500
      conn.readTimeout = readTimeoutMs
      conn.useCaches = false
      conn.setRequestProperty("Accept", "text/event-stream")
      conn.setRequestProperty("Cache-Control", "no-cache")
      conn.setRequestProperty("Authorization", "Bearer ${link.token}")
      val code = conn.responseCode
      if (code !in 200..299) {
        val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
        val msg = json.str("error").ifBlank {
          if (code == 401) "This phone is no longer linked to that Mac." else "The Mac answered with an error ($code)."
        }
        try { conn.disconnect() } catch (_: Exception) {}
        throw ApiException(code, msg, json.optInt("retry", 0))
      }
      return EventStream(conn, conn.inputStream.bufferedReader(Charsets.UTF_8))
    } catch (e: Exception) {
      try { conn.disconnect() } catch (_: Exception) {}
      throw e
    }
  }

  /** Lightweight round-trip to the Mac's LAN listener, used to show link health without touching ADB. */
  suspend fun ping(link: Link) = withContext(Dispatchers.IO) {
    request("http://${link.host}:${link.port}/m/ping", "GET", null, null)
  }

  /** Generic /m/action call for background helpers (like notification forwarding). */
  suspend fun rawAction(link: Link, body: JSONObject): JSONObject = withContext(Dispatchers.IO) {
    request("http://${link.host}:${link.port}/m/action", "POST", link.token, body)
  }

  /** Raw bytes of an image clip from /m/clip/{id} (bearer token required). */
  suspend fun clipBytes(link: Link, id: String): ByteArray = withContext(Dispatchers.IO) {
    val conn = URL("http://${link.host}:${link.port}/m/clip/${java.net.URLEncoder.encode(id, "UTF-8")}").openConnection() as HttpURLConnection
    try {
      conn.requestMethod = "GET"
      conn.connectTimeout = 3500
      conn.readTimeout = 10000
      conn.useCaches = false
      conn.setRequestProperty("Authorization", "Bearer ${link.token}")
      val code = conn.responseCode
      if (code !in 200..299) {
        val msg = if (code == 401) "This phone is no longer linked to that Mac." else "The Mac couldn't send that image ($code)."
        throw ApiException(code, msg)
      }
      conn.inputStream.use { it.readBytes() }
    } finally {
      conn.disconnect()
    }
  }

  suspend fun setClipboard(link: Link, text: String, kind: String = "text"): String? =
    withContext(Dispatchers.IO) {
      val body = JSONObject().put("type", "clipboard-set").put("kind", kind).put("text", text)
      val r = request("http://${link.host}:${link.port}/m/action", "POST", link.token, body)
      if (!r.optBoolean("ok", true)) throw ApiException(200, r.str("error").ifBlank { "That didn't work." })
      r.str("message").takeIf { it.isNotBlank() }
    }

  suspend fun action(
    link: Link,
    type: String,
    entityId: String? = null,
    on: Boolean? = null,
    level: Int? = null,
    ruleId: String? = null,
    enabled: Boolean? = null,
  ): String? =
    withContext(Dispatchers.IO) {
      val body = JSONObject().put("type", type)
      if (entityId != null) body.put("entityId", entityId)
      if (on != null) body.put("on", on)
      if (level != null) body.put("level", level)
      if (ruleId != null) body.put("id", ruleId)
      if (enabled != null) body.put("enabled", enabled)
      val r = request("http://${link.host}:${link.port}/m/action", "POST", link.token, body)
      if (!r.optBoolean("ok", true)) throw ApiException(200, r.str("error").ifBlank { "That didn't work." })
      r.str("message").takeIf { it.isNotBlank() }
    }

  fun parseState(r: JSONObject): AnchorState {
    val macJson = r.optJSONObject("mac") ?: JSONObject()
    val adb = r.optJSONObject("adb") ?: JSONObject()
    val anchor = r.optJSONObject("anchor") ?: JSONObject()
    val settings = r.optJSONObject("settings") ?: JSONObject()
    val adbOk = adb.optBoolean("ok", false)
    val mac = MacDetails(
      name = macJson.str("name"),
      host = macJson.str("host"),
      port = macJson.optInt("port", 47824),
      model = macJson.str("model"),
      chip = macJson.str("chip"),
      osVersion = macJson.str("osVersion"),
      adbOk = adbOk,
      adbFound = adb.optBoolean("found", adbOk),
      adbVersion = adb.str("version"),
      adbError = adb.str("error"),
      anchorVersion = anchor.str("version"),
      startedAt = anchor.optLong("startedAt", 0),
      uptimeSec = anchor.optLong("uptimeSec", 0),
      linkedPhones = if (anchor.has("linkedPhones")) anchor.optInt("linkedPhones", 0) else -1,
      linkListening = anchor.optBoolean("linkListening", true),
      keepRunning = settings.optBoolean("keepRunning", false),
      launchAtLogin = settings.optBoolean("launchAtLogin", false),
      notify = settings.optBoolean("notify", true),
    )
    val devices = mutableListOf<Device>()
    val arr = r.optJSONArray("entities") ?: JSONArray()
    for (i in 0 until arr.length()) {
      val e = arr.optJSONObject(i) ?: continue
      val kind = e.str("kind")
      if (kind == "emulator") continue
      val b = e.optJSONObject("battery")
      val battery = if (b != null && b.has("level")) {
        Battery(b.optInt("level", 0), b.optBoolean("charging", false), b.str("statusText"))
      } else null
      val w = e.optJSONObject("wired")
      val wifi = e.optJSONObject("wifi") ?: JSONObject()
      devices.add(
        Device(
          id = e.str("id"),
          kind = kind,
          name = e.str("name").ifBlank { "Android phone" },
          brand = e.str("brand"),
          model = e.str("model"),
          android = e.str("android"),
          ip = e.strOrNull("ip"),
          online = e.optBoolean("online", false),
          status = e.str("status"),
          busy = e.strOrNull("busy"),
          wired = if (w != null) Wired(w.strOrNull("state")) else null,
          wifi = Wifi(wifi.optBoolean("enabled", false), wifi.optBoolean("connected", false)),
          canWireless = e.optBoolean("canWireless", false),
          wirelessOn = e.optBoolean("wirelessOn", false),
          saved = e.optBoolean("saved", false),
          battery = battery,
        )
      )
    }
    val logs = mutableListOf<LogRow>()
    val larr = r.optJSONArray("logs") ?: JSONArray()
    for (i in 0 until larr.length()) {
      val l = larr.optJSONObject(i) ?: continue
      logs.add(LogRow(l.optLong("t", 0), l.str("level").ifBlank { "info" }, l.str("text")))
    }
    val alerts = if (r.has("alerts") && r.optJSONArray("alerts") != null) {
      val aarr = r.optJSONArray("alerts") ?: JSONArray()
      val out = mutableListOf<PhoneAlert>()
      for (i in 0 until aarr.length()) {
        val a = aarr.optJSONObject(i) ?: continue
        parsePhoneAlert(a)?.let { out.add(it) }
      }
      out
    } else null
    val stats = r.optJSONObject("stats")?.let { st ->
      val series = mutableListOf<Int>()
      val sarr = st.optJSONArray("series7d") ?: JSONArray()
      for (i in 0 until sarr.length()) series.add(sarr.optInt(i, 0))
      Stats(
        drops24h = st.optInt("drops24h", 0),
        drops7d = st.optInt("drops7d", 0),
        uptimePct7d = st.optDouble("uptimePct7d", 100.0).let { if (it.isFinite()) it else 100.0 },
        lastDrop = if (st.isNull("lastDrop")) null else st.optLong("lastDrop").takeIf { it > 0 },
        lastHeal = if (st.isNull("lastHeal")) null else st.optLong("lastHeal").takeIf { it > 0 },
        series7d = series,
      )
    }
    val recentDrops = mutableListOf<DropRow>()
    val darr = r.optJSONArray("recentDrops") ?: JSONArray()
    for (i in 0 until darr.length()) {
      val d = darr.optJSONObject(i) ?: continue
      val ts = d.optLong("ts", 0)
      if (ts <= 0) continue
      recentDrops.add(DropRow(ts, d.str("entity"), d.str("name").ifBlank { "Phone" }))
    }
    val serverTime = if (r.has("serverTime") && !r.isNull("serverTime")) r.optLong("serverTime") else null
    val clipboard = parseClipboard(r.optJSONObject("clipboard"))
    val controls = r.optJSONObject("controls")?.let { ctl ->
      DeviceControls(
        volume = if (ctl.isNull("volume")) null else ctl.optInt("volume"),
        brightness = if (ctl.isNull("brightness")) null else ctl.optInt("brightness"),
      )
    }
    val rules = mutableListOf<AutomationRule>()
    val rulesArr = r.optJSONArray("rules")
    if (rulesArr != null) {
      for (i in 0 until rulesArr.length()) {
        val a = rulesArr.optJSONObject(i) ?: continue
        val id = a.str("id")
        if (id.isBlank()) continue
        val then = mutableListOf<String>()
        val tarr = a.optJSONArray("then")
        if (tarr != null) for (j in 0 until tarr.length()) then.add(tarr.optString(j, ""))
        rules.add(
          AutomationRule(
            id = id,
            name = a.str("name").ifBlank { id },
            whenLabel = a.str("when"),
            then = then.filter { it.isNotBlank() },
            enabled = a.optBoolean("enabled", false),
          )
        )
      }
    }
    return AnchorState(
      mac = mac,
      devices = devices,
      selectedId = r.strOrNull("selectedId"),
      logs = logs,
      alerts = alerts,
      stats = stats,
      recentDrops = recentDrops,
      clipboard = clipboard,
      controls = controls,
      rules = rules,
      serverTime = serverTime,
    )
  }
}
