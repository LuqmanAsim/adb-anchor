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

    val silentChannel = NotificationChannel(
      SILENT_CHANNEL_ID,
      "Quiet hours alerts",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Connection alerts during quiet hours: saved to Alerts without sound or a heads-up."
      setSound(null, null)
      enableVibration(false)
      enableLights(false)
      setShowBadge(false)
    }
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(silentChannel)

    val clipboardChannel = NotificationChannel(
      CLIPBOARD_CHANNEL_ID,
      "Clipboard",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Text copied on your Mac, ready to copy onto this phone."
      enableVibration(true)
    }
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(clipboardChannel)
  }

  fun canNotify(): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  fun alert(alert: PhoneAlert, macName: String = "", quiet: Boolean = false) {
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
    val builder = NotificationCompat.Builder(context, if (quiet) SILENT_CHANNEL_ID else CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_anchor)
      .setColor(0xFF3B82F6.toInt())
      .setContentTitle(title)
      .setContentText(alert.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
      .setPriority(if (quiet) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setAutoCancel(true)
      .setContentIntent(pending)
    if (quiet) {
      builder.setSilent(true)
      builder.setOnlyAlertOnce(true)
    }
    val notification = builder.build()
    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_BASE + Math.floorMod(alert.id, 1000L).toInt(), notification)
    } catch (_: SecurityException) {
      // Permission can be revoked between the check and the call.
    }
  }

  /** Text copied on the Mac: a banner whose Copy action is the only way it reaches this phone's clipboard. */
  fun clipboardCopied(clip: AnchorClip, macName: String = "") {
    if (!canNotify()) return
    val preview = clip.text.replace(Regex("\\s+"), " ").trim()
    val open = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      context,
      4300,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val copy = Intent(context, ClipboardCopyReceiver::class.java)
      .setAction(ClipboardCopyReceiver.ACTION_COPY)
      .putExtra(ClipboardCopyReceiver.EXTRA_TEXT, clip.text)
    val copyPending = PendingIntent.getBroadcast(
      context,
      4301,
      copy,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val title = if (macName.isBlank()) "Copied on Mac" else "Copied on $macName"
    val notification = NotificationCompat.Builder(context, CLIPBOARD_CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_anchor)
      .setColor(0xFF3B82F6.toInt())
      .setContentTitle(title)
      .setContentText(preview.ifBlank { "Tap Copy to use it here." })
      .setStyle(NotificationCompat.BigTextStyle().bigText(preview.ifBlank { "Tap Copy to use it here." }))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setAutoCancel(true)
      .setContentIntent(openPending)
      .addAction(0, "Copy", copyPending)
      .build()
    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_CLIP, notification)
    } catch (_: SecurityException) {
      // Permission can be revoked between the check and the call.
    }
  }

  companion object {
    const val CHANNEL_ID = "connection_alerts"
    const val SILENT_CHANNEL_ID = "connection_alerts_quiet"
    const val CLIPBOARD_CHANNEL_ID = "clipboard_alerts"
    private const val NOTIFICATION_BASE = 4100
    private const val NOTIFICATION_CLIP = 4300
  }
}
