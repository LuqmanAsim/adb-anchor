package local.adbanchor.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

data class Revocation(val linkId: String?, val message: String)

/** In-process events from the background service to the visible UI. */
object AnchorRealtime {
  val states = MutableSharedFlow<AnchorState>(extraBufferCapacity = 8)
  val alerts = MutableSharedFlow<PhoneAlert>(extraBufferCapacity = 8)
  val revoked = MutableSharedFlow<Revocation>(extraBufferCapacity = 1)
  val clipboards = MutableSharedFlow<ClipboardState>(extraBufferCapacity = 8)
  @Volatile var streamConnected = false
}

/**
 * Keeps the push stream to the Mac open while the app is in the background or swiped away.
 * Owns alert notifications so the phone hears about drops and heals even without the UI.
 */
class AnchorService : Service() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val api = AnchorApi()
  private val notifier by lazy { ConnectionNotifier(this) }
  private val store by lazy { LinkStore(this) }
  private val alertStore by lazy { AlertStore(this) }
  private val quietStore by lazy { QuietHoursStore(this) }

  private var sseJob: Job? = null
  private var fallbackJob: Job? = null
  private var activeStream: EventStream? = null
  private var generation = 0
  private var sseConnected = false
  private var sseDownSince = 0L
  private var currentLink: Link? = null
  private var currentMacName = ""
  private var alertServerStartedAt = -1L
  private val seenAlertIds = mutableSetOf<Long>()
  private var localAlertSeq = 0L
  private val localOnline = mutableMapOf<String, Boolean>()
  private val localNames = mutableMapOf<String, String>()
  private var localPrimed = false
  private var lastSeenClipId: String? = null
  private var clipboardPrimed = false
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var networkWasLost = false
  private var stopping = false

  override fun onCreate() {
    super.onCreate()
    ensureChannel()
    registerNetworkCallback()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_DISCONNECT) {
      scope.launch { disconnect() }
      return START_NOT_STICKY
    }
    stopping = false
    val link = store.activeLink()
    if (link == null) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    if (!startForegroundCompat(buildNotification(link))) return START_NOT_STICKY
    val shouldRestart = intent?.action == ACTION_RECONNECT ||
      !sameTarget(currentLink, link) ||
      sseJob?.isActive != true
    if (shouldRestart) restartLoops(link)
    return START_STICKY
  }


  private fun ensureChannel() {
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Background connection",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Keeps ADB Anchor connected to your Mac so alerts arrive instantly."
      setShowBadge(false)
      enableLights(false)
      enableVibration(false)
      setSound(null, null)
    }
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
  }

  private fun buildNotification(link: Link): Notification {
    val open = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      this,
      0,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val disconnect = Intent(this, AnchorService::class.java).setAction(ACTION_DISCONNECT)
    val disconnectPending = PendingIntent.getService(
      this,
      1,
      disconnect,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val mac = link.macName.ifBlank { "your Mac" }
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_anchor)
      .setColor(0xFF3B82F6.toInt())
      .setContentTitle("ADB Anchor — watching $mac")
      .setContentText("Alerts stay on even when the app is closed.")
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setContentIntent(openPending)
      .addAction(0, "Disconnect", disconnectPending)
      .build()
  }

  private fun startForegroundCompat(notification: Notification): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      true
    } catch (_: Exception) {
      stopSelf()
      false
    }
  }

  private fun sameTarget(a: Link?, b: Link?): Boolean =
    a != null && b != null &&
      a.id == b.id && a.host == b.host && a.port == b.port && a.token == b.token

  private fun sameServer(a: Link?, b: Link?): Boolean =
    a != null && b != null && a.id == b.id && a.token == b.token

  private fun restartLoops(link: Link) {
    val previous = currentLink
    if (previous == null || !sameServer(previous, link)) {
      alertServerStartedAt = -1L
      seenAlertIds.clear()
      localAlertSeq = 0L
      localOnline.clear()
      localNames.clear()
      localPrimed = false
      lastSeenClipId = null
      clipboardPrimed = false
    }
    stopLoops()
    currentLink = link
    if (link.macName.isNotBlank()) currentMacName = link.macName
    val gen = ++generation
    sseDownSince = SystemClock.elapsedRealtime()
    sseJob = scope.launch { sseLoop(gen, link) }
    fallbackJob = scope.launch { fallbackLoop(gen, link) }
  }

  private fun stopLoops() {
    generation++
    activeStream?.close()
    activeStream = null
    sseJob?.cancel()
    sseJob = null
    fallbackJob?.cancel()
    fallbackJob = null
    sseConnected = false
    sseDownSince = 0L
    AnchorRealtime.streamConnected = false
  }

  private suspend fun sseLoop(gen: Int, startLink: Link) {
    var backoff = 1000L
    while (scope.isActive && gen == generation) {
      val link = store.activeLink()
      if (link == null || !sameTarget(link, startLink)) break
      var stream: EventStream? = null
      try {
        // Seed the alert history before reading the stream so old alerts don't notify.
        try {
          val initial = withContext(Dispatchers.IO) { api.state(link) }
          if (gen != generation) break
          applyState(initial, allowAlerts = alertServerStartedAt != -1L)
        } catch (e: ApiException) {
          if (e.status == 401) {
            revoked()
            break
          }
        } catch (_: Exception) {
        }

        val opened = withContext(Dispatchers.IO) { api.openEvents(link) }
        stream = opened
        if (gen != generation) break
        activeStream = opened
        sseConnected = true
        sseDownSince = 0L
        AnchorRealtime.streamConnected = true
        backoff = 1000L

        // Catch anything that arrived between the seed and the stream opening.
        try {
          val current = withContext(Dispatchers.IO) { api.state(link) }
          if (gen == generation) applyState(current, allowAlerts = true)
        } catch (e: ApiException) {
          if (e.status == 401) {
            revoked()
            break
          }
        } catch (_: Exception) {
        }

        while (scope.isActive && gen == generation) {
          val event = withContext(Dispatchers.IO) { opened.readEvent() } ?: break
          if (gen != generation) break
          if (event.event.isNotBlank()) handleEvent(event, link)
        }
      } catch (e: CancellationException) {
        throw e
      } catch (e: ApiException) {
        if (e.status == 401) {
          revoked()
          break
        }
      } catch (_: Exception) {
        // Network blip or read timeout: reconnect below.
      } finally {
        if (activeStream === stream) activeStream = null
        stream?.close()
      }
      if (gen != generation) break
      sseConnected = false
      AnchorRealtime.streamConnected = false
      if (sseDownSince == 0L) sseDownSince = SystemClock.elapsedRealtime()
      delay(backoff)
      backoff = (backoff * 2).coerceAtMost(15000L)
    }
  }

  private fun handleEvent(event: SseEvent, link: Link) {
    try {
      when (event.event) {
        "alert" -> {
          val alert = parsePhoneAlert(JSONObject(event.data)) ?: return
          if (seenAlertIds.add(alert.id)) {
            deliverAlert(alert, currentMacName.ifBlank { link.macName })
          }
        }
        "state" -> {
          val state = api.parseState(JSONObject(event.data))
          applyState(state, allowAlerts = true)
        }
        "clipboard" -> {
          val obj = JSONObject(event.data)
          val current = parseClip(obj.optJSONObject("current"))
          val history = mutableListOf<AnchorClip>()
          val arr = obj.optJSONArray("history")
          if (arr != null) {
            for (i in 0 until arr.length()) parseClip(arr.optJSONObject(i))?.let { history.add(it) }
          }
          noteClipboard(ClipboardState(enabled = true, current = current, history = history))
        }
        "ring" -> {
          val obj = JSONObject(event.data)
          RingController.ring(
            applicationContext,
            obj.optString("label", "Phone"),
            obj.optString("rule", ""),
          )
        }
        "unlock-request" -> {
          val obj = JSONObject(event.data)
          val nonce = obj.optString("nonce", "")
          val macName = obj.optString("macName", "").ifBlank {
            currentMacName.ifBlank { link.macName }
          }
          if (nonce.isNotBlank()) UnlockRequestNotifier.showAndLaunch(applicationContext, nonce, macName)
        }
        "reply-request" -> {
          val obj = JSONObject(event.data)
          val requestId = obj.optString("requestId", "")
          val key = obj.optString("key", "")
          val index = obj.optInt("index", 0)
          val text = obj.optString("text", "")
          val result = PhoneReplyActions.send(applicationContext, key, index, text)
          val reply = JSONObject()
            .put("type", "notify-reply-result")
            .put("requestId", requestId)
            .put("ok", result.first)
          if (!result.first) reply.put("error", result.second ?: "Android didn't accept the reply.")
          scope.launch {
            try { api.rawAction(link, reply) } catch (_: Exception) {}
          }
        }
        "link-revoked" -> revoked(link.id)
      }
    } catch (_: Exception) {
      // Ignore malformed push payloads; reconnects and the fallback poll still cover state.
    }
  }

  private fun applyState(state: AnchorState, allowAlerts: Boolean) {
    if (state.mac.name.isNotBlank()) currentMacName = state.mac.name
    val alerts = state.alerts
    if (alerts != null) {
      val started = state.mac.startedAt
      if (alertServerStartedAt != started) {
        alertServerStartedAt = started
        seenAlertIds.clear()
        seenAlertIds.addAll(alerts.map { it.id })
      } else if (allowAlerts) {
        for (alert in alerts.sortedBy { it.id }) {
          if (seenAlertIds.add(alert.id)) {
            deliverAlert(alert, currentMacName)
          }
        }
      }
    } else if (allowAlerts) {
      handleLegacyAlerts(state)
    }
    state.clipboard?.let { noteClipboard(it) }
    AnchorStatusCache.update(this, state)
    AnchorWidget.updateAll(this)
    AnchorTileService.requestUpdate(this)
    AnchorRealtime.states.tryEmit(state)
  }

  /** Announces a new Mac copy once per clip id and hands it to the UI. */
  private fun noteClipboard(clipboard: ClipboardState) {
    val current = clipboard.current
    if (!clipboardPrimed) {
      clipboardPrimed = true
      lastSeenClipId = current?.id
      AnchorRealtime.clipboards.tryEmit(clipboard)
      return
    }
    if (current != null && current.id != lastSeenClipId) {
      lastSeenClipId = current.id
      if (!clipboard.enabled) {
        AnchorRealtime.clipboards.tryEmit(clipboard)
        return
      }
      if (current.source == "mac" && current.kind == "text") {
        notifier.clipboardCopied(current, currentMacName)
      }
    }
    AnchorRealtime.clipboards.tryEmit(clipboard)
  }

  /** Older Mac helpers without an alert feed: watch the device list ourselves. */
  private fun handleLegacyAlerts(state: AnchorState) {
    val current = state.devices.associateBy { it.id }
    if (!localPrimed) {
      localPrimed = true
      localOnline.clear()
      localNames.clear()
      for ((id, device) in current) {
        localOnline[id] = device.online
        localNames[id] = device.name
      }
      return
    }
    for (id in (localOnline.keys + current.keys).toSet()) {
      val device = current[id]
      val previous = localOnline[id]
      val name = device?.name ?: localNames[id] ?: "Your phone"
      if (device == null) {
        if (previous == true) {
          localAlert("drop", "Phone dropped", "$name is no longer connected.")
          localOnline[id] = false
        }
      } else {
        if (previous == true && !device.online) {
          localAlert("drop", "Phone dropped", "$name dropped off ADB.")
        } else if (previous == false && device.online) {
          localAlert("heal", "Phone healed", "$name is back online.")
        }
        localOnline[id] = device.online
        localNames[id] = device.name
      }
    }
  }

  private fun localAlert(kind: String, title: String, body: String) {
    val alert = PhoneAlert(id = -(++localAlertSeq), ts = System.currentTimeMillis(), kind = kind, title = title, body = body)
    deliverAlert(alert, currentMacName)
  }

  /** Records every new alert locally, then posts it loudly or silently during quiet hours. */
  private fun deliverAlert(alert: PhoneAlert, macName: String) {
    val quiet = quietStore.isQuiet()
    alertStore.record(alert, macName, quiet)
    notifier.alert(alert, macName, quiet)
    AnchorRealtime.alerts.tryEmit(alert)
  }

  private suspend fun fallbackLoop(gen: Int, link: Link) {
    var lastPeriodic = SystemClock.elapsedRealtime()
    while (scope.isActive && gen == generation) {
      delay(5000L)
      if (gen != generation) break
      val now = SystemClock.elapsedRealtime()
      val periodicDue = now - lastPeriodic >= 15 * 60 * 1000L
      val fallbackDue = !sseConnected && sseDownSince > 0 && now - sseDownSince >= 30000L
      if (periodicDue || fallbackDue) {
        if (periodicDue) lastPeriodic = now
        try {
          val state = withContext(Dispatchers.IO) { api.state(link) }
          if (gen == generation) applyState(state, allowAlerts = true)
        } catch (e: ApiException) {
          if (e.status == 401) {
            revoked()
            break
          }
        } catch (_: Exception) {
        }
        if (fallbackDue) delay(15000L)
      }
    }
  }

  private fun registerNetworkCallback() {
    try {
      val cm = getSystemService(ConnectivityManager::class.java) ?: return
      val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) {
          networkWasLost = true
          scope.launch { activeStream?.close() }
        }

        override fun onAvailable(network: Network) {
          if (!networkWasLost) return
          networkWasLost = false
          scope.launch {
            val link = currentLink ?: return@launch
            restartLoops(link)
          }
        }
      }
      cm.registerDefaultNetworkCallback(callback)
      networkCallback = callback
    } catch (_: Exception) {
    }
  }

  private suspend fun disconnect() {
    val link = store.activeLink()
    if (link != null) {
      try {
        withContext(Dispatchers.IO) { api.action(link, "unlink") }
      } catch (_: Exception) {
        // Even if the Mac can't be reached, forget it on this phone.
      }
      store.remove(link.id)
    }
    val mac = link?.macName?.takeIf { it.isNotBlank() } ?: "your Mac"
    AnchorRealtime.revoked.tryEmit(
      Revocation(link?.id, "Disconnected from $mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
    )
    stopEverything()
  }

  private fun revoked(id: String? = null) {
    if (stopping) return
    val targetId = id ?: store.activeLink()?.id
    if (targetId != null) store.remove(targetId)
    AnchorRealtime.revoked.tryEmit(
      Revocation(targetId, "This phone was unlinked from your Mac. Enter the code shown in ADB Anchor on your Mac to link it again.")
    )
    stopEverything()
  }

  private fun stopEverything() {
    stopping = true
    stopLoops()
    currentLink = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    stopLoops()
    networkCallback?.let { callback ->
      try {
        getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(callback)
      } catch (_: Exception) {
      }
    }
    networkCallback = null
    scope.cancel()
    super.onDestroy()
  }

  companion object {
    const val ACTION_DISCONNECT = "local.adbanchor.mobile.action.DISCONNECT"
    const val ACTION_RECONNECT = "local.adbanchor.mobile.action.RECONNECT"
    private const val CHANNEL_ID = "anchor_service"
    private const val NOTIFICATION_ID = 4200

    fun start(context: Context) {
      val intent = Intent(context, AnchorService::class.java)
      if (Build.VERSION.SDK_INT >= 26) {
        ContextCompat.startForegroundService(context, intent)
      } else {
        context.startService(intent)
      }
    }

    fun reconnect(context: Context) {
      val intent = Intent(context, AnchorService::class.java).setAction(ACTION_RECONNECT)
      if (Build.VERSION.SDK_INT >= 26) {
        ContextCompat.startForegroundService(context, intent)
      } else {
        context.startService(intent)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, AnchorService::class.java))
    }
  }
}
