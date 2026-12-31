package local.adbanchor.mobile

import android.Manifest
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Wakes the screen with a high-priority full-screen prompt when the Mac asks to unlock. */
object UnlockRequestNotifier {
  const val EXTRA_NONCE = "unlock_nonce"
  const val EXTRA_MAC_NAME = "unlock_mac_name"
  private const val CHANNEL_ID = "unlock_request"
  private const val NOTIFICATION_ID = 6201

  fun showAndLaunch(context: Context, nonce: String, macName: String) {
    if (nonce.isBlank()) return
    val app = context.applicationContext
    ensureChannel(app)
    val intent = Intent(app, UnlockActivity::class.java).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      putExtra(EXTRA_NONCE, nonce)
      putExtra(EXTRA_MAC_NAME, macName)
    }
    val pending = PendingIntent.getActivity(
      app,
      6202,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    if (canPost(app)) {
      val from = macName.ifBlank { "your Mac" }
      val notification = NotificationCompat.Builder(app, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_stat_anchor)
        .setColor(0xFF3B82F6.toInt())
        .setContentTitle("Unlock requested from $from")
        .setContentText("Tap to unlock this phone.")
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setAutoCancel(true)
        .setContentIntent(pending)
        .setFullScreenIntent(pending, true)
        .build()
      try {
        NotificationManagerCompat.from(app).notify(NOTIFICATION_ID, notification)
      } catch (_: SecurityException) {
      }
    }
    try {
      app.startActivity(intent)
    } catch (_: Exception) {
    }
  }

  fun cancel(context: Context) {
    try {
      NotificationManagerCompat.from(context.applicationContext).cancel(NOTIFICATION_ID)
    } catch (_: Exception) {
    }
  }

  private fun canPost(context: Context): Boolean =
    Build.VERSION.SDK_INT < 33 ||
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

  private fun ensureChannel(app: Context) {
    val manager = app.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Unlock phone",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Prompts shown when ADB Anchor on your Mac asks to unlock this phone."
      lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }
}

/** Shows "Unlock requested from <Mac>" over the lock screen and asks Android to dismiss the keyguard. */
class UnlockActivity : ComponentActivity() {
  private var nonce = ""
  private var settled = false
  private lateinit var titleView: TextView
  private lateinit var statusView: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    showOverLockScreen()
    UnlockRequestNotifier.cancel(this)
    buildUi()
    handleIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIntent(intent)
  }

  private fun showOverLockScreen() {
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
          WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
      )
    }
  }

  private fun buildUi() {
    val pad = (28 * resources.displayMetrics.density).toInt()
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setPadding(pad, pad, pad, pad)
      setBackgroundColor(Color.rgb(15, 23, 42))
    }
    titleView = TextView(this).apply {
      setTextColor(Color.WHITE)
      textSize = 23f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
    }
    statusView = TextView(this).apply {
      setTextColor(Color.rgb(203, 213, 225))
      textSize = 15f
      gravity = Gravity.CENTER
      setPadding(0, (14 * resources.displayMetrics.density).toInt(), 0, (26 * resources.displayMetrics.density).toInt())
    }
    val cancel = Button(this).apply {
      text = "Cancel"
      setOnClickListener { complete(false) }
    }
    root.addView(titleView)
    root.addView(statusView)
    root.addView(cancel)
    setContentView(root)
  }

  private fun handleIntent(intent: Intent?) {
    val incoming = intent?.getStringExtra(UnlockRequestNotifier.EXTRA_NONCE).orEmpty()
    val macName = intent?.getStringExtra(UnlockRequestNotifier.EXTRA_MAC_NAME).orEmpty()
    if (incoming.isBlank()) {
      finish()
      return
    }
    nonce = incoming
    settled = false
    titleView.text = "Unlock requested from ${macName.ifBlank { "your Mac" }}"
    statusView.text = "Your PIN stays on this phone."
    val keyguard = getSystemService(KeyguardManager::class.java)
    if (keyguard == null) {
      statusView.text = "Android couldn't ask for your PIN on this device."
      return
    }
    if (!keyguard.isDeviceSecure) {
      complete(true)
      return
    }
    statusView.text = "Use your PIN, pattern, or fingerprint to unlock."
    keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
      override fun onDismissSucceeded() {
        complete(true)
      }

      override fun onDismissCancelled() {
        complete(false)
      }

      override fun onDismissError() {
        if (!settled && !isFinishing) statusView.text = "Couldn't unlock. Tap Cancel or unlock with your PIN."
      }
    })
  }

  private fun complete(ok: Boolean) {
    if (settled) return
    settled = true
    if (!ok) statusView.text = "Cancelled."
    postResult(ok, nonce)
    finish()
  }

  private fun postResult(ok: Boolean, requestNonce: String) {
    val link = LinkStore(applicationContext).activeLink() ?: return
    CoroutineScope(Dispatchers.IO).launch {
      try {
        AnchorApi().rawAction(
          link,
          JSONObject()
            .put("type", "unlock-result")
            .put("ok", ok)
            .put("nonce", requestNonce),
        )
      } catch (_: Exception) {
      }
    }
  }
}
