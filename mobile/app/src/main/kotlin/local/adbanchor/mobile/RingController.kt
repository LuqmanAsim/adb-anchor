package local.adbanchor.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** Shows the "Find my phone" alarm: high-importance notification, looping alarm tone and vibration for up to 30 s. */
object RingController {
  private const val CHANNEL_ID = "ring_alarm"
  private const val NOTIFICATION_ID = 6101
  private const val RING_MS = 30_000L
  private val VIBRATE_PATTERN = longArrayOf(0, 800, 800)

  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var fallbackTone: Ringtone? = null
  private var stopTask: Runnable? = null

  fun ring(context: Context, label: String, ruleName: String) {
    val app = context.applicationContext
    stopSound(app)
    stopVibration(app)
    handler.removeCallbacksAndMessages(null)
    ensureChannel(app)
    postNotification(app, label, ruleName)
    startSound(app)
    startVibration(app)
    val task = Runnable { stop(app) }
    stopTask = task
    handler.postDelayed(task, RING_MS)
  }

  fun stop(context: Context) {
    val app = context.applicationContext
    stopTask?.let { handler.removeCallbacks(it) }
    stopTask = null
    stopSound(app)
    stopVibration(app)
    try {
      NotificationManagerCompat.from(app).cancel(NOTIFICATION_ID)
    } catch (_: Exception) {
    }
  }

  private fun ensureChannel(app: Context) {
    val manager = app.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val alarmUri = alarmUri()
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Ring my phone",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Loud alarm when your Mac rings this phone."
      enableVibration(true)
      vibrationPattern = VIBRATE_PATTERN
      lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
      if (alarmUri != null) {
        setSound(
          alarmUri,
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
      }
    }
    manager.createNotificationChannel(channel)
  }

  private fun alarmUri(): android.net.Uri? =
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

  private fun postNotification(app: Context, label: String, ruleName: String) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return
    val open = Intent(app, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
    }
    val openPending = PendingIntent.getActivity(
      app,
      6102,
      open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val stop = Intent(app, RingStopReceiver::class.java).setAction(RingStopReceiver.ACTION_STOP)
    val stopPending = PendingIntent.getBroadcast(
      app,
      6103,
      stop,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val name = label.ifBlank { "Phone" }
    val builder = NotificationCompat.Builder(app, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_anchor)
      .setColor(0xFF3B82F6.toInt())
      .setContentTitle("$name is ringing")
      .setContentText(if (ruleName.isNotBlank()) "From “$ruleName” on your Mac" else "From ADB Anchor on your Mac")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(openPending)
      .addAction(0, "Stop", stopPending)
    val manager = app.getSystemService(NotificationManager::class.java)
    val canFullScreen = Build.VERSION.SDK_INT < 34 || manager?.canUseFullScreenIntent() == true
    if (canFullScreen) builder.setFullScreenIntent(openPending, true)
    try {
      NotificationManagerCompat.from(app).notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
    }
  }

  private fun startSound(app: Context) {
    val uri = alarmUri() ?: return
    try {
      val mp = MediaPlayer()
      mp.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build(),
      )
      mp.setDataSource(app, uri)
      mp.isLooping = true
      mp.prepare()
      mp.start()
      player = mp
      return
    } catch (_: Exception) {
      try { player?.release() } catch (_: Exception) {}
      player = null
    }
    try {
      val tone = RingtoneManager.getRingtone(app, uri)
      if (Build.VERSION.SDK_INT >= 28) {
        tone.isLooping = true
        tone.audioAttributes = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
      }
      tone.play()
      fallbackTone = tone
    } catch (_: Exception) {
      fallbackTone = null
    }
  }

  private fun stopSound(app: Context) {
    try { player?.stop() } catch (_: Exception) {}
    try { player?.release() } catch (_: Exception) {}
    player = null
    try { fallbackTone?.stop() } catch (_: Exception) {}
    fallbackTone = null
  }

  private fun vibrator(app: Context): Vibrator? =
    if (Build.VERSION.SDK_INT >= 31) {
      app.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      app.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

  private fun startVibration(app: Context) {
    val v = vibrator(app) ?: return
    try {
      v.vibrate(VibrationEffect.createWaveform(VIBRATE_PATTERN, 0))
    } catch (_: Exception) {
    }
  }

  private fun stopVibration(app: Context) {
    try { vibrator(app)?.cancel() } catch (_: Exception) {}
  }
}

/** Receives the Stop button on the ring notification. */
class RingStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action == ACTION_STOP) RingController.stop(context)
  }

  companion object {
    const val ACTION_STOP = "local.adbanchor.mobile.RING_STOP"
  }
}
