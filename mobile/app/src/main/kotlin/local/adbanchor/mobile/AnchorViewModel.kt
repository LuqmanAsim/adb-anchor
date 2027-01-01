package local.adbanchor.mobile

import android.app.Application
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

data class Notice(val id: Long, val text: String, val kind: String)

class AnchorViewModel(app: Application) : AndroidViewModel(app) {
  private val appContext = app.applicationContext
  private val store = LinkStore(appContext)
  private val alertStore = AlertStore(appContext)
  private val quietHoursStore = QuietHoursStore(appContext)
  private val themeStore = ThemeStore(appContext)
  private val api = AnchorApi()
  private val refreshMutex = Mutex()
  private var pollJob: Job? = null
  @Volatile private var foreground = false
  private var lastDiscoveryAt = 0L
  private var rediscovering = false

  var links by mutableStateOf<List<Link>>(emptyList())
    private set
  var activeLinkId by mutableStateOf<String?>(null)
    private set
  val link: Link?
    get() = links.firstOrNull { it.id == activeLinkId } ?: links.firstOrNull()
  var state by mutableStateOf<AnchorState?>(null)
    private set
  var alertHistory by mutableStateOf<List<StoredAlert>>(emptyList())
    private set
  var quietHours by mutableStateOf(QuietHoursConfig())
    private set
  var linking by mutableStateOf(false)
    private set
  var autoLinking by mutableStateOf(false)
    private set
  var linkError by mutableStateOf<String?>(null)
    private set
  var reachable by mutableStateOf(true)
    private set
  var notices by mutableStateOf<List<Notice>>(emptyList())
    private set
  var themeMode by mutableStateOf(themeStore.load())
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
    alertHistory = alertStore.load()
    quietHours = quietHoursStore.load()
    links = store.load()
    val savedActive = store.activeId()
    activeLinkId = savedActive?.takeIf { id -> links.any { it.id == id } } ?: links.firstOrNull()?.id
    if (activeLinkId != savedActive) store.setActive(activeLinkId)
    if (link != null) AnchorService.start(appContext)
    viewModelScope.launch {
      AnchorRealtime.states.collect { pushed ->
        if (link != null) {
          state = pushed
          reachable = true
          failCount = 0
          lastErrorMessage = null
          clockOffsetMs = pushed.serverTime?.let { it - System.currentTimeMillis() } ?: 0L
        }
      }
    }
    viewModelScope.launch {
      AnchorRealtime.revoked.collect { rev ->
        if (link != null) forget(rev.message, rev.linkId)
      }
    }
    viewModelScope.launch {
      AnchorRealtime.alerts.collect {
        alertHistory = alertStore.load()
        if (link != null) refreshOnce()
      }
    }
    viewModelScope.launch {
      AnchorRealtime.clipboards.collect { clipboard ->
        if (link != null) state = state?.copy(clipboard = clipboard)
      }
    }
  }

  /** Switch the home screen and background stream to another linked Mac. */
  fun selectMac(id: String) {
    if (id == activeLinkId || links.none { it.id == id }) return
    activeLinkId = id
    store.setActive(id)
    state = null
    reachable = true
    linkError = null
    failCount = 0
    lastErrorMessage = null
    latencyMs = null
    pingMs = null
    clockOffsetMs = 0L
    pendingWifi = null
    actionBusy = null
    lastDiscoveryAt = 0L
    AnchorService.reconnect(appContext)
    viewModelScope.launch { refreshOnce() }
  }

  private fun phoneName(): String =
    "${Build.MANUFACTURER} ${Build.MODEL}".trim().replaceFirstChar { it.uppercase() }.ifBlank { "Android phone" }

  private fun toast(text: String, kind: String = "ok") {
    notices = (notices + Notice(++noticeSeq, text, kind)).takeLast(MAX_NOTICES)
  }

  fun dismissNotice(id: Long) {
    if (notices.any { it.id == id }) notices = notices.filterNot { it.id == id }
  }

  /** Kept as an alias for callers that dismiss a toast by id. */
  fun consumeNotice(id: Long) = dismissNotice(id)

  /** Let UI actions surface the same queued toast style as ViewModel actions. */
  fun showToast(text: String, kind: String = "ok") = toast(text, kind)

  fun dismissAlert(id: Long) {
    if (alertHistory.none { it.id == id }) return
    alertStore.remove(id)
    alertHistory = alertStore.load()
  }

  fun updateThemeMode(mode: ThemeMode) {
    if (themeMode == mode) return
    themeStore.save(mode)
    themeMode = mode
  }

  /** MainActivity tells us when the screen is visible: poll every 2 s there, every 15 s in the background. */
  fun setForeground(on: Boolean) {
    val wasRunning = pollJob?.isActive == true
    foreground = on
    if (!wasRunning) startPolling() else if (on) refreshNow()
  }

  private fun startPolling() {
    if (pollJob?.isActive == true) return
    pollJob = viewModelScope.launch {
      while (isActive) {
        if (link != null) {
          refreshOnce()
          delay(if (foreground) 2000L else 15000L)
        } else {
          delay(2000L)
        }
      }
    }
  }

  fun clearLinkError() {
    if (linkError != null) linkError = null
  }

  private fun save(l: Link) {
    val existing = links.firstOrNull { it.id == l.id }
      ?: links.firstOrNull { it.host == l.host && it.port == l.port }
    val saved = if (existing != null) l.copy(id = existing.id) else l
    val next = if (existing != null) {
      links.map { if (it.id == existing.id) saved else it }
    } else {
      links + saved
    }
    links = next
    activeLinkId = saved.id
    store.save(next, saved.id)
    state = null
    failCount = 0
    reachable = true
    linkError = null
    lastErrorMessage = null
    latencyMs = null
    pingMs = null
    clockOffsetMs = 0L
    lastDiscoveryAt = 0L
    AnchorService.start(appContext)
  }

  private fun forget(message: String?, onlyId: String? = null) {
    val currentLinks = links
    val previousActiveId = activeLinkId
    val targetId = onlyId ?: link?.id
    val remaining = if (targetId == null) currentLinks else currentLinks.filterNot { it.id == targetId }
    if (onlyId != null && remaining.size == currentLinks.size) return
    val nextActiveId = when {
      remaining.isEmpty() -> null
      previousActiveId != null && previousActiveId != targetId && remaining.any { it.id == previousActiveId } -> previousActiveId
      else -> remaining.first().id
    }
    val activeChanged = nextActiveId != previousActiveId
    links = remaining
    activeLinkId = nextActiveId
    store.save(remaining, nextActiveId)
    if (activeChanged) {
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
      lastDiscoveryAt = 0L
      if (nextActiveId == null) {
        linkError = message
        AnchorService.stop(appContext)
      } else {
        linkError = null
        if (!message.isNullOrBlank()) toast(message, "error")
        AnchorService.reconnect(appContext)
      }
    } else {
      if (nextActiveId == null) {
        linkError = message
        AnchorService.stop(appContext)
      } else if (!message.isNullOrBlank()) {
        toast(message, "error")
      }
    }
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

  /** Link from the QR code shown in ADB Anchor on the Mac. */
  fun linkWithQr(host: String, port: Int, code: String, name: String) {
    if (linking) return
    val cleanHost = host.trim()
    val cleanCode = code.trim()
    if (cleanHost.isBlank() || port !in 1..65535) {
      linkError = "That QR code doesn't contain a valid Mac address."
      return
    }
    if (!Regex("^\\d{6}$").matches(cleanCode)) {
      linkError = "That QR code doesn't contain a valid 6-digit code."
      return
    }
    linkError = null
    linking = true
    viewModelScope.launch {
      try {
        val l = api.link(cleanHost, port, cleanCode, phoneName())
        val named = if (l.macName.isBlank() && name.isNotBlank()) l.copy(macName = name.trim()) else l
        save(named)
        refreshOnce()
      } catch (e: Exception) {
        linkError = describe(e)
      } finally {
        linking = false
      }
    }
  }

  fun updateQuietHours(config: QuietHoursConfig) {
    val safe = config.copy(
      startMinutes = config.startMinutes.coerceIn(0, 1439),
      endMinutes = config.endMinutes.coerceIn(0, 1439),
    )
    quietHoursStore.save(safe)
    quietHours = safe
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
            if (previous != null && previous.host == l.host && previous.port == l.port && previous.token != l.token) {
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
      if (s.mac.name.isNotBlank() && s.mac.name != l.macName) {
        val updated = l.copy(macName = s.mac.name)
        val next = links.map { if (it.id == l.id) updated else it }
        links = next
        store.save(next, activeLinkId)
      }
    } catch (e: ApiException) {
      pingMs = null
      if (e.status == 401) {
        forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.", l.id)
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
            forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.", previous.id)
            return false
          }
          continue
        } catch (_: Exception) {
          continue
        }
        val updated = if (links.any { it.id == previous.id }) {
          links.map { if (it.id == previous.id) candidate else it }
        } else {
          links + candidate
        }
        links = updated
        store.save(updated, activeLinkId)
        AnchorService.reconnect(appContext)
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
    level: Int? = null,
    ruleId: String? = null,
    enabled: Boolean? = null,
    announce: Boolean = true,
  ) {
    val l = link ?: return
    if (actionBusy != null) return
    actionBusy = key
    viewModelScope.launch {
      try {
        val msg = api.action(l, type, entityId, on, level, ruleId, enabled)
        if (announce && !msg.isNullOrBlank()) toast(msg)
        refreshOnce()
      } catch (e: ApiException) {
        if (e.status == 401) {
          forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.", l.id)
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
  fun selectDevice(id: String) {
    if (id != state?.selectedId) runAction("select", "select", id, announce = false)
  }

  /** Flip an automation rule on the Mac from the phone's Rules card. */
  fun toggleRule(rule: AutomationRule) {
    runAction("rule:${rule.id}", "rule-toggle", ruleId = rule.id, enabled = !rule.enabled, announce = false)
  }

  /** Send text to the Mac's clipboard history (from the share sheet or the Clipboard card). */
  fun sendClipboard(text: String) {
    val l = link ?: return
    val value = text.trim()
    if (value.isEmpty()) {
      toast("There's no text to send.", "error")
      return
    }
    viewModelScope.launch {
      try {
        api.setClipboard(l, value)
        toast("Sent to your Mac clipboard.", "ok")
        refreshOnce()
      } catch (e: ApiException) {
        if (e.status == 401) {
          forget("This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.", l.id)
        } else {
          toast(e.message ?: "That didn't work.", "error")
        }
      } catch (_: Exception) {
        toast("Can't reach your Mac right now. Check that you're on the same Wi-Fi.", "error")
      }
    }
  }

  fun unlink(linkId: String? = null) {
    val target = if (linkId == null) link else links.firstOrNull { it.id == linkId }
    if (target == null) return
    val removingActive = target.id == link?.id
    actionBusy = if (removingActive) "unlink" else "unlink:${target.id}"
    if (removingActive) pendingWifi = null
    viewModelScope.launch {
      try {
        api.action(target, "unlink")
      } catch (_: Exception) {
        // Even if the Mac can't be reached, forget it on this phone.
      } finally {
        actionBusy = null
        if (removingActive) {
          forget(null, target.id)
        } else {
          val remaining = store.remove(target.id)
          links = remaining
          activeLinkId = store.activeId() ?: remaining.firstOrNull()?.id
          toast("Removed ${target.macName.ifBlank { target.host }}.", "ok")
        }
      }
    }
  }

  override fun onCleared() {
    super.onCleared()
  }

  companion object {
    private const val MAX_NOTICES = 3
  }
}
