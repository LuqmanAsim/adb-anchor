package local.adbanchor.mobile

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import kotlinx.coroutines.runBlocking

/** The last known `/m/state` summary shared by the widget and the Quick Settings tile. */
data class CachedAnchorStatus(
  val linked: Boolean = false,
  val macName: String = "",
  val online: Boolean = false,
  val adbOk: Boolean = false,
  val drops24h: Int = 0,
  val deviceId: String = "",
  val deviceName: String = "",
  val canWireless: Boolean = false,
  val wirelessOn: Boolean = false,
  val updatedAt: Long = 0L,
)

/** Persists the small status summary so widgets/tiles can show last-known state without waking the service. */
object AnchorStatusCache {
  private const val PREFS = "anchor_status"

  fun load(context: Context): CachedAnchorStatus {
    val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return CachedAnchorStatus(
      linked = prefs.getBoolean("linked", false),
      macName = prefs.getString("macName", "") ?: "",
      online = prefs.getBoolean("online", false),
      adbOk = prefs.getBoolean("adbOk", false),
      drops24h = prefs.getInt("drops24h", 0),
      deviceId = prefs.getString("deviceId", "") ?: "",
      deviceName = prefs.getString("deviceName", "") ?: "",
      canWireless = prefs.getBoolean("canWireless", false),
      wirelessOn = prefs.getBoolean("wirelessOn", false),
      updatedAt = prefs.getLong("updatedAt", 0L),
    )
  }

  fun update(context: Context, state: AnchorState): CachedAnchorStatus {
    val device = state.devices.firstOrNull { it.id == state.selectedId } ?: state.devices.firstOrNull()
    val next = CachedAnchorStatus(
      linked = true,
      macName = state.mac.name,
      online = true,
      adbOk = state.mac.adbOk,
      drops24h = state.stats?.drops24h ?: 0,
      deviceId = device?.id.orEmpty(),
      deviceName = device?.name.orEmpty(),
      canWireless = device?.canWireless == true,
      wirelessOn = device?.wirelessOn == true,
      updatedAt = System.currentTimeMillis(),
    )
    save(context, next)
    return next
  }

  fun setWireless(context: Context, on: Boolean): CachedAnchorStatus {
    val next = load(context).copy(wirelessOn = on, updatedAt = System.currentTimeMillis())
    save(context, next)
    return next
  }

  fun clear(context: Context) {
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }

  private fun save(context: Context, status: CachedAnchorStatus) {
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putBoolean("linked", status.linked)
      .putString("macName", status.macName)
      .putBoolean("online", status.online)
      .putBoolean("adbOk", status.adbOk)
      .putInt("drops24h", status.drops24h)
      .putString("deviceId", status.deviceId)
      .putString("deviceName", status.deviceName)
      .putBoolean("canWireless", status.canWireless)
      .putBoolean("wirelessOn", status.wirelessOn)
      .putLong("updatedAt", status.updatedAt)
      .apply()
  }
}

/** RemoteViews home-screen widget: Mac online, ADB state, drops today and a Refresh button. */
object AnchorWidget {
  fun updateAll(context: Context) {
    val app = context.applicationContext
    try {
      val manager = AppWidgetManager.getInstance(app)
      val ids = manager.getAppWidgetIds(ComponentName(app, AnchorWidgetProvider::class.java))
      if (ids.isEmpty()) return
      val views = buildViews(app)
      for (id in ids) manager.updateAppWidget(id, views)
    } catch (_: Exception) {
    }
  }

  fun refreshAsync(context: Context, finish: (() -> Unit)? = null) {
    val app = context.applicationContext
    Thread {
      try {
        fetchAndUpdate(app)
      } finally {
        finish?.invoke()
      }
    }.start()
  }

  private fun fetchAndUpdate(context: Context) {
    val link = LinkStore(context).activeLink()
    if (link == null) {
      updateAll(context)
      return
    }
    try {
      val state = runBlocking { AnchorApi().state(link) }
      AnchorStatusCache.update(context, state)
    } catch (_: Exception) {
      // Keep showing the last known state when the Mac can't be reached.
    }
    updateAll(context)
  }

  private fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.widget_anchor)
    val link = LinkStore(context).activeLink()
    val status = AnchorStatusCache.load(context)

    val open = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      context,
      5500,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    views.setOnClickPendingIntent(R.id.widget_root, openPending)

    val refresh = Intent(context, AnchorWidgetProvider::class.java)
      .setAction(AnchorWidgetProvider.ACTION_REFRESH)
    val refreshPending = PendingIntent.getBroadcast(
      context,
      5501,
      refresh,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    views.setOnClickPendingIntent(R.id.widget_refresh, refreshPending)

    val (statusLine, dropsLine) = when {
      link == null -> "Open ADB Anchor to link a Mac" to "Drops today: —"
      status.updatedAt <= 0L -> "Linked · waiting for state" to "Tap Refresh"
      else -> {
        val mac = status.macName.ifBlank { link.macName }.ifBlank { "Mac" }
        val online = if (status.online) "$mac online" else "$mac offline"
        val adb = if (status.adbOk) "ADB online" else "ADB offline"
        "$online · $adb" to "Drops today: ${status.drops24h}"
      }
    }
    views.setTextViewText(R.id.widget_status, statusLine)
    views.setTextViewText(R.id.widget_drops, dropsLine)
    return views
  }
}

class AnchorWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    AnchorWidget.updateAll(context)
    val pending = goAsync()
    AnchorWidget.refreshAsync(context) {
      try {
        pending.finish()
      } catch (_: Exception) {
      }
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_REFRESH) {
      val pending = goAsync()
      AnchorWidget.refreshAsync(context) {
        try {
          pending.finish()
        } catch (_: Exception) {
        }
      }
    }
  }

  companion object {
    const val ACTION_REFRESH = "local.adbanchor.mobile.action.WIDGET_REFRESH"
  }
}
