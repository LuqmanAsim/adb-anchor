package local.adbanchor.mobile

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

data class Notice(val id: Long, val text: String, val kind: String)

class AnchorViewModel(app: Application) : AndroidViewModel(app) {
  private val prefs = app.getSharedPreferences("anchor_link", Context.MODE_PRIVATE)
  private val api = AnchorApi()
  private val notifier = ConnectionNotifier(app)
  private val refreshMutex = Mutex()
  private var pollJob: Job? = null
  private var sseJob: Job? = null
  private var activeStream: EventStream? = null
  private var sseGeneration = 0
  private var sseConnected = false
  private var sseDownSince = 0L
  private var lastSseAt = 0L
  @Volatile private var foreground = false
  private var localAlertSeq = 0L
  private var lastDiscoveryAt = 0L
  private var rediscovering = false
  private var alertServerStartedAt = -1L
  private val seenAlertIds = mutableSetOf<Long>()
  private val localOnline = mutableMapOf<String, Boolean>()
  private val localNames = mutableMapOf<String, String>()
  private var localPrimed = false

  var link by mutableStateOf<Link?>(null)
    private set
  var state by mutableStateOf<AnchorState?>(null)
    private set
  var linking by mutableStateOf(false)
    private set
  var autoLinking by mutableStateOf(false)
    private set
  var linkError by mutableStateOf<String?>(null)
    private set
  var reachable by mutableStateOf(true)
    private set
  var notice by mutableStateOf<Notice?>(null)
    private set
  var pendingWifi by mutableStateOf<Boolean?>(null)
    private set
  var actionBusy by mutableStateOf<String?>(null)
    private set
  var latencyMs by mutableStateOf<Int?>(null)
    private set
  /** Round-trip time of the dedicated /m/ping health check. */
  var pingMs by mutableStateOf<Int?>(null)
    private set
  var clockOffsetMs by mutableStateOf(0L)
    private set
  var refreshing by mutableStateOf(false)
    private set

  /** Current time on the Mac's clock, so "2m ago" stays right even if the phone clock differs. */
  fun serverNow(): Long = System.currentTimeMillis() + clockOffsetMs

  private var noticeSeq = 0L
  private var failCount = 0
  private var lastErrorMessage: String? = null

  init {
    val host = prefs.getString("host", null)
    val token = prefs.getString("token", null)
    if (!host.isNullOrBlank() && !token.isNullOrBlank()) {
      link = Link(host, token = token, port = prefs.getInt("port", 47824), macName = prefs.getString("macName", "") ?: "")
    }
  }

  private fun phoneName(): String =
    "${Build.MANUFACTURER} ${Build.MODEL}".trim().replaceFirstChar { it.uppercase() }.ifBlank { "Android phone" }

  private fun toast(text: String, kind: String = "ok") {
    notice = Notice(++noticeSeq, text, kind)
  }

  fun consumeNotice(id: Long) {
    if (notice?.id == id) notice = null
  }

  /** MainActivity tells us when the screen is visible: poll every 2 s there, every 15 s in the background. */
  fun setForeground(on: Boolean) {
    val wasRunning = pollJob?.isActive == true
    foreground = on
    if (!wasRunning) startPolling() else if (on) refreshNow()
  }

  private fun startPolling() {
    if (pollJob?.isActive == true) return
    if (link != null && sseJob?.isActive != true) restartSse()
    pollJob = viewModelScope.launch {
      var needInitial = true
      while (isActive) {
        if (link != null) {
          if (sseJob?.isActive != true) restartSse()
          val fallback = fallbackPolling()
          if (needInitial || fallback) refreshOnce()
          needInitial = false
          delay(
            when {
              fallback -> if (foreground) 2000L else 15000L
              sseConnected -> 15000L
              else -> 5000L
            }
          )
        } else {
          needInitial = true
          delay(2000L)
        }
      }
    }
  }

  /** Old polling takes over whenever the push stream has been down for more than 30 seconds. */
  private fun fallbackPolling(): Boolean {
    if (sseConnected) return false
    val since = sseDownSince
    return since > 0 && SystemClock.elapsedRealtime() - since >= 30000L
  }

  private fun sameTarget(a: Link?, b: Link?): Boolean =
    a != null && b != null && a.host == b.host && a.port == b.port && a.token == b.token

  private fun stopSse() {
    sseGeneration++
    activeStream?.close()
    activeStream = null
    sseJob?.cancel()
    sseJob = null
    sseConnected = false
    sseDownSince = 0L
  }

  private fun restartSse() {
    stopSse()
    val initial = link ?: return
    val gen = ++sseGeneration
    sseDownSince = SystemClock.elapsedRealtime()
    sseJob = viewModelScope.launch {
      var backoff = 1000L
      while (isActive && gen == sseGeneration) {
        val current = link
        if (current == null || !sameTarget(current, initial)) break
        var stream: EventStream? = null
        try {
          val opened = withContext(Dispatchers.IO) { api.openEvents(current) }
          stream = opened
          if (gen != sseGeneration || !sameTarget(link, current)) break
          activeStream = opened
          sseConnected = true
          sseDownSince = 0L
          backoff = 1000L
          lastSseAt = SystemClock.elapsedRealtime()
          launch { refreshOnce() }
          while (isActive && gen == sseGeneration) {
            val event = withContext(Dispatchers.IO) { opened.readEvent() } ?: break
            if (gen != sseGeneration || !sameTarget(link, current)) break
            lastSseAt = SystemClock.elapsedRealtime()
            if (event.event.isNotBlank()) handleSseEvent(event)
          }
        } catch (e: CancellationException) {
          throw e
        } catch (e: ApiException) {
          if (e.status == 401) {
            forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
            break
          }
        } catch (_: Exception) {
          // Network blip or read timeout: reconnect below.
        } finally {
          if (activeStream === stream) activeStream = null
          stream?.close()
        }
        if (gen != sseGeneration || !sameTarget(link, current)) break
        sseConnected = false
        if (sseDownSince == 0L) sseDownSince = SystemClock.elapsedRealtime()
        delay(backoff)
        backoff = (backoff * 2).coerceAtMost(15000L)
      }
    }
  }

  private fun handleSseEvent(event: SseEvent) {
    try {
      when (event.event) {
        "alert" -> {
          val alert = parsePhoneAlert(JSONObject(event.data)) ?: return
          if (seenAlertIds.add(alert.id)) notifier.alert(alert)
          viewModelScope.launch { refreshOnce() }
        }
        "state" -> {
          val s = api.parseState(JSONObject(event.data))
          state = s
          reachable = true
          failCount = 0
          lastErrorMessage = null
          clockOffsetMs = s.serverTime?.let { it - System.currentTimeMillis() } ?: 0L
          handleConnectionAlerts(s)
        }
        "link-revoked" -> {
          forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
        }
      }
    } catch (_: Exception) {
      // Ignore malformed push payloads; polling still covers state.
    }
  }

  private fun resetAlertTracking() {
    alertServerStartedAt = -1L
    lastDiscoveryAt = 0L
    seenAlertIds.clear()
    localOnline.clear()
    localNames.clear()
    localPrimed = false
  }

  private fun localAlert(kind: String, title: String, body: String) {
    notifier.alert(PhoneAlert(id = -(++localAlertSeq), ts = System.currentTimeMillis(), kind = kind, title = title, body = body))
  }

  /** Turns new Mac-side connection events into Android notifications. Older Mac helpers fall back to local flips. */
  private fun handleConnectionAlerts(s: AnchorState) {
    val alerts = s.alerts
    if (alerts != null) {
      val started = s.mac.startedAt
      if (alertServerStartedAt != started) {
        alertServerStartedAt = started
        seenAlertIds.clear()
        seenAlertIds.addAll(alerts.map { it.id })
      } else {
        for (a in alerts.sortedBy { it.id }) {
          if (seenAlertIds.add(a.id)) notifier.alert(a)
        }
        val currentIds = alerts.mapTo(mutableSetOf()) { it.id }
        seenAlertIds.retainAll(currentIds)
      }
      return
    }

    // Older Mac without an alert feed: watch the device list ourselves.
    val current = s.devices.associateBy { it.id }
    if (!localPrimed) {
      localPrimed = true
      localOnline.clear()
      localNames.clear()
      for ((id, d) in current) {
        localOnline[id] = d.online
        localNames[id] = d.name
      }
      return
    }
    for (id in (localOnline.keys + current.keys).toSet()) {
      val d = current[id]
      val prev = localOnline[id]
      val name = d?.name ?: localNames[id] ?: "Your phone"
      if (d == null) {
        if (prev == true) {
          localAlert("drop", "Phone dropped", "$name is no longer connected.")
          localOnline[id] = false
        }
      } else {
        if (prev == true && !d.online) {
          localAlert("drop", "Phone dropped", "$name dropped off ADB.")
        } else if (prev == false && d.online) {
          localAlert("heal", "Phone healed", "$name is back online.")
        }
        localOnline[id] = d.online
        localNames[id] = d.name
      }
    }
  }

  fun clearLinkError() {
    if (linkError != null) linkError = null
  }

  private fun save(l: Link) {
    prefs.edit()
      .putString("host", l.host)
      .putInt("port", l.port)
      .putString("token", l.token)
      .putString("macName", l.macName)
      .apply()
    link = l
    state = null
    failCount = 0
    reachable = true
    linkError = null
    lastErrorMessage = null
    latencyMs = null
    pingMs = null
    clockOffsetMs = 0L
    resetAlertTracking()
    restartSse()
  }

  private fun forget(message: String?) {
    prefs.edit().clear().apply()
    stopSse()
    link = null
    state = null
    failCount = 0
    reachable = true
    pendingWifi = null
    actionBusy = null
    refreshing = false
    latencyMs = null
    pingMs = null
    clockOffsetMs = 0L
    lastErrorMessage = null
    linkError = message
    resetAlertTracking()
  }

  private fun describe(e: Exception): String = when (e) {
    is ApiException -> e.message ?: "Something went wrong."
    else -> "Can't reach that Mac. Check the address, that both devices are on the same Wi-Fi, and that ADB Anchor is open on the Mac."
  }

  /** Link manually from the address + code the person typed on the link screen. */
  fun linkWithCode(address: String, code: String) {
    if (linking) return
    val parsed = parseAddress(address)
    if (parsed == null) {
      linkError = "Enter the Mac address shown in ADB Anchor, like 192.168.1.13:47824."
      return
    }
    if (!Regex("^\\d{6}$").matches(code.trim())) {
      linkError = "Enter the 6-digit code shown in ADB Anchor on your Mac."
      return
    }
    linkError = null
    linking = true
    viewModelScope.launch {
      try {
        val l = api.link(parsed.first, parsed.second, code.trim(), phoneName())
        save(l)
        refreshOnce()
      } catch (e: Exception) {
        linkError = describe(e)
      } finally {
        linking = false
      }
    }
  }

  /** Called when the Mac installed the app and passed the address + one-time code along. */
  fun autoLink(host: String, port: Int, code: String) {
    autoLinking = true
    viewModelScope.launch {
      val previous = link
      var lastError: Exception? = null
      try {
        for (attempt in 0 until 3) {
          try {
            val l = api.link(host, port, code.trim(), phoneName())
            save(l)
            if (previous != null && (previous.host != l.host || previous.port != l.port || previous.token != l.token)) {
              try { api.action(previous, "unlink") } catch (_: Exception) {}
            }
            refreshOnce()
            lastError = null
            break
          } catch (e: ApiException) {
            lastError = e
            // A wrong code or too many tries won't get better by retrying; a network hiccup might.
            if (e.status in 400..499) break
          } catch (e: Exception) {
            lastError = e
          }
          if (attempt < 2) delay(1500)
        }
        if (lastError != null) {
          // If an older link still works, fall through to it; otherwise show why linking failed.
          if (link == null) linkError = describe(lastError)
        }
      } finally {
        autoLinking = false
      }
    }
  }

  suspend fun refreshOnce() = refreshMutex.withLock {
    val l = link ?: return@withLock
    try {
      val started = SystemClock.elapsedRealtime()
      val s = api.state(l)
      latencyMs = (SystemClock.elapsedRealtime() - started).toInt().coerceAtLeast(0)
      state = s
      reachable = true
      failCount = 0
      lastErrorMessage = null
      clockOffsetMs = s.serverTime?.let { it - System.currentTimeMillis() } ?: 0L
      pingMs = try {
        val p0 = SystemClock.elapsedRealtime()
        api.ping(l)
        (SystemClock.elapsedRealtime() - p0).toInt().coerceAtLeast(0)
      } catch (_: Exception) {
        null
      }
      handleConnectionAlerts(s)
      if (s.mac.name.isNotBlank() && s.mac.name != l.macName) {
        prefs.edit().putString("macName", s.mac.name).apply()
        link = l.copy(macName = s.mac.name)
      }
    } catch (e: ApiException) {
      pingMs = null
      if (e.status == 401) {
        forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
      } else {
        errorOnce(e.message ?: "The Mac couldn't do that.")
      }
    } catch (e: Exception) {
      pingMs = null
      failCount += 1
      if (failCount >= 2) {
        reachable = false
        latencyMs = null
        if (tryRediscover(l)) return@withLock
      }
    }
  }

  /**
   * When the saved address stops answering, ask the LAN where the Mac went. A matching name plus
   * the existing link token must both check out before the phone switches to the new address.
   */
  private suspend fun tryRediscover(previous: Link): Boolean {
    if (rediscovering) return false
    val nowMs = SystemClock.elapsedRealtime()
    if (nowMs - lastDiscoveryAt < 8000L) return false
    lastDiscoveryAt = nowMs
    rediscovering = true
    try {
      val offers = withContext(Dispatchers.IO) {
        AnchorDiscovery.discover(previous.macName.takeIf { it.isNotBlank() })
      }
      if (offers.isEmpty()) return false
      val wanted = previous.macName
      val ordered = offers.sortedBy { if (wanted.isNotBlank() && it.name.equals(wanted, true)) 0 else 1 }
      for (offer in ordered) {
        if (wanted.isNotBlank() && offer.name.isNotBlank() && !offer.name.equals(wanted, true)) continue
        if (offer.host == previous.host && offer.port == previous.port) continue
        val candidate = previous.copy(
          host = offer.host,
          port = offer.port,
          macName = offer.name.ifBlank { previous.macName },
        )
        val started = SystemClock.elapsedRealtime()
        val nextState = try {
          api.state(candidate)
        } catch (e: ApiException) {
          if (e.status == 401) {
            forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
            return false
          }
          continue
        } catch (_: Exception) {
          continue
        }
        prefs.edit()
          .putString("host", candidate.host)
          .putInt("port", candidate.port)
          .putString("macName", candidate.macName)
          .apply()
        link = candidate
        restartSse()
        latencyMs = (SystemClock.elapsedRealtime() - started).toInt().coerceAtLeast(0)
        state = nextState
        reachable = true
        failCount = 0
        lastErrorMessage = null
        clockOffsetMs = nextState.serverTime?.let { it - System.currentTimeMillis() } ?: 0L
        pingMs = try {
          val p0 = SystemClock.elapsedRealtime()
          api.ping(candidate)
          (SystemClock.elapsedRealtime() - p0).toInt().coerceAtLeast(0)
        } catch (_: Exception) {
          null
        }
        handleConnectionAlerts(nextState)
        toast("Mac moved — reconnected to ${candidate.host}:${candidate.port}.", "ok")
        return true
      }
      return false
    } finally {
      rediscovering = false
    }
  }

  /** The round refresh button: pull the Mac's details right now instead of waiting for the 2-second poll. */
  fun refreshNow() {
    if (refreshing) return
    refreshing = true
    viewModelScope.launch {
      try {
        refreshOnce()
      } finally {
        refreshing = false
      }
    }
  }

  private fun errorOnce(message: String) {
    failCount += 1
    if (lastErrorMessage != message) {
      lastErrorMessage = message
      toast(message, "error")
    }
  }

  private fun runAction(
    key: String,
    type: String,
    entityId: String? = null,
    on: Boolean? = null,
    announce: Boolean = true,
  ) {
    val l = link ?: return
    if (actionBusy != null) return
    actionBusy = key
    viewModelScope.launch {
      try {
        val msg = api.action(l, type, entityId, on)
        if (announce && !msg.isNullOrBlank()) toast(msg)
        refreshOnce()
      } catch (e: ApiException) {
        if (e.status == 401) {
          forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
        } else {
          toast(e.message ?: "That didn't work.", "error")
        }
      } catch (e: Exception) {
        toast("Can't reach your Mac right now. Check that you're on the same Wi-Fi.", "error")
        failCount += 1
        if (failCount >= 2) {
          reachable = false
          latencyMs = null
        }
      } finally {
        pendingWifi = null
        actionBusy = null
      }
    }
  }

  fun toggleWifi(device: Device, on: Boolean) {
    if (actionBusy != null || pendingWifi != null || !device.canWireless) return
    pendingWifi = on
    runAction("wifi", "wireless", device.id, on)
  }

  fun reconnect(device: Device) = runAction("reconnect", "reconnect", device.id)
  fun restartAdb() = runAction("restart", "restart-adb")
  fun selectDevice(id: String) {
    if (id != state?.selectedId) runAction("select", "select", id, announce = false)
  }

  fun unlink() {
    val l = link
    actionBusy = "unlink"
    pendingWifi = null
    viewModelScope.launch {
      try {
        if (l != null) api.action(l, "unlink")
      } catch (_: Exception) {
        // Even if the Mac can't be reached, forget it on this phone.
      } finally {
        actionBusy = null
        forget(null)
      }
    }
  }

  override fun onCleared() {
    stopSse()
    super.onCleared()
  }
}
