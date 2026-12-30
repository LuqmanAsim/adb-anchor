package local.adbanchor.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** Android notifications for phone drops and heals, delivered even while the app is in the background. */
class ConnectionNotifier(private val context: Context) {
  init {
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Connection alerts",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Phone drop and heal alerts from ADB Anchor on your Mac."
      enableVibration(true)
      enableLights(true)
      lightColor = 0xFF3B82F6.toInt()
    }
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
  }

  fun canNotify(): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  fun alert(alert: PhoneAlert, macName: String = "") {
    if (!canNotify()) return
    val open = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pending = PendingIntent.getActivity(
      context,
      0,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val title = if (macName.isBlank()) alert.title else "$macName · ${alert.title}"
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_anchor)
      .setColor(0xFF3B82F6.toInt())
      .setContentTitle(title)
      .setContentText(alert.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setAutoCancel(true)
      .setContentIntent(pending)
      .build()
    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_BASE + Math.floorMod(alert.id, 1000L).toInt(), notification)
    } catch (_: SecurityException) {
      // Permission can be revoked between the check and the call.
    }
  }

  companion object {
    const val CHANNEL_ID = "connection_alerts"
    private const val NOTIFICATION_BASE = 4100
  }
}
