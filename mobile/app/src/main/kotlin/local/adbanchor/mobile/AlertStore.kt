package local.adbanchor.mobile

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/** A quiet-hours window stored on this phone. Times are minutes since local midnight. */
data class QuietHoursConfig(
  val enabled: Boolean = false,
  val startMinutes: Int = 22 * 60,
  val endMinutes: Int = 7 * 60,
) {
  fun isQuietAt(minuteOfDay: Int): Boolean {
    if (!enabled || startMinutes == endMinutes) return false
    val minute = minuteOfDay.coerceIn(0, 1439)
    return if (startMinutes < endMinutes) {
      minute >= startMinutes && minute < endMinutes
    } else {
      minute >= startMinutes || minute < endMinutes
    }
  }
}

/** Persists the quiet-hours schedule. */
class QuietHoursStore(context: Context) {
  private val prefs = context.getSharedPreferences("anchor_settings", Context.MODE_PRIVATE)

  fun load(): QuietHoursConfig = QuietHoursConfig(
    enabled = prefs.getBoolean(KEY_ENABLED, false),
    startMinutes = prefs.getInt(KEY_START, 22 * 60).coerceIn(0, 1439),
    endMinutes = prefs.getInt(KEY_END, 7 * 60).coerceIn(0, 1439),
  )

  fun save(config: QuietHoursConfig) {
    prefs.edit()
      .putBoolean(KEY_ENABLED, config.enabled)
      .putInt(KEY_START, config.startMinutes.coerceIn(0, 1439))
      .putInt(KEY_END, config.endMinutes.coerceIn(0, 1439))
      .apply()
  }

  fun isQuiet(nowMs: Long = System.currentTimeMillis()): Boolean {
    val config = load()
    if (!config.enabled) return false
    val calendar = Calendar.getInstance().apply { timeInMillis = nowMs }
    val minute = calendar.get(Calendar.HOUR_OF_DAY) * 60 + calendar.get(Calendar.MINUTE)
    return config.isQuietAt(minute)
  }

  companion object {
    private const val KEY_ENABLED = "quiet_enabled"
    private const val KEY_START = "quiet_start"
    private const val KEY_END = "quiet_end"
  }
}

/** One alert as kept in the on-phone history. */
data class StoredAlert(
  val id: Long,
  val ts: Long,
  val kind: String,
  val title: String,
  val body: String,
  val macName: String,
  val quiet: Boolean,
)

/** Keeps the most recent 100 alerts on this phone, newest first. */
class AlertStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences("anchor_alerts", Context.MODE_PRIVATE)

  fun load(): List<StoredAlert> = synchronized(lock) { loadLocked() }

  fun record(alert: PhoneAlert, macName: String, quiet: Boolean) {
    synchronized(lock) {
      val item = StoredAlert(
        id = alert.id,
        ts = alert.ts,
        kind = alert.kind,
        title = alert.title,
        body = alert.body,
        macName = macName,
        quiet = quiet,
      )
      val current = loadLocked()
      val next = buildList {
        add(item)
        for (old in current) {
          if (old.id == item.id && old.ts == item.ts && old.macName == item.macName) continue
          add(old)
        }
      }.take(MAX_ALERTS)
      saveLocked(next)
    }
  }

  fun remove(id: Long) {
    synchronized(lock) {
      val current = loadLocked()
      val next = current.filterNot { it.id == id }
      if (next.size != current.size) saveLocked(next)
    }
  }

  fun clear() {
    synchronized(lock) {
      prefs.edit().remove(KEY_ALERTS).apply()
    }
  }

  private fun loadLocked(): List<StoredAlert> {
    val raw = prefs.getString(KEY_ALERTS, null) ?: return emptyList()
    return try {
      val array = JSONArray(raw)
      val out = mutableListOf<StoredAlert>()
      for (i in 0 until array.length()) {
        val o = array.optJSONObject(i) ?: continue
        out.add(
          StoredAlert(
            id = o.optLong("id", 0L),
            ts = o.optLong("ts", 0L),
            kind = o.optString("kind", ""),
            title = o.optString("title", ""),
            body = o.optString("body", ""),
            macName = o.optString("macName", ""),
            quiet = o.optBoolean("quiet", false),
          )
        )
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun saveLocked(alerts: List<StoredAlert>) {
    val array = JSONArray()
    for (a in alerts.take(MAX_ALERTS)) {
      array.put(
        JSONObject()
          .put("id", a.id)
          .put("ts", a.ts)
          .put("kind", a.kind)
          .put("title", a.title)
          .put("body", a.body)
          .put("macName", a.macName)
          .put("quiet", a.quiet)
      )
    }
    prefs.edit().putString(KEY_ALERTS, array.toString()).apply()
  }

  companion object {
    const val MAX_ALERTS = 100
    private const val KEY_ALERTS = "history"
    private val lock = Any()
  }
}
