package local.adbanchor.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import local.adbanchor.mobile.ui.AnchorApp

class MainActivity : ComponentActivity() {
  private val vm: AnchorViewModel by viewModels()
  private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
  private var askedNotifications = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    handleLinkIntent(intent)
    handleShareIntent(intent)
    setContent { AnchorApp(vm) }
  }

  override fun onStart() {
    super.onStart()
    vm.setForeground(true)
    askForNotificationsOnce()
  }

  override fun onStop() {
    vm.setForeground(false)
    super.onStop()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleLinkIntent(intent)
    handleShareIntent(intent)
  }

  /** Android 13+ needs permission before connection drop/heal banners can be posted. */
  private fun askForNotificationsOnce() {
    if (askedNotifications || Build.VERSION.SDK_INT < 33) return
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
    askedNotifications = true
    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
  }

  /** When ADB Anchor on the Mac installs this app, it launches it with host, port and a one-time code. */
  private fun handleLinkIntent(intent: Intent?) {
    val host = intent?.getStringExtra("host")
    val code = intent?.getStringExtra("code")
    if (!host.isNullOrBlank() && !code.isNullOrBlank()) {
      val port = intent.getIntExtra("port", 47824)
      intent.removeExtra("host")
      intent.removeExtra("port")
      intent.removeExtra("code")
      vm.autoLink(host, port, code)
    }
  }

  /** Text shared to ADB Anchor from any app ("Share → ADB Anchor") goes straight to the Mac clipboard. */
  private fun handleShareIntent(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND) return
    val type = intent.type ?: ""
    if (!type.startsWith("text/")) return
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
    intent.action = null
    intent.removeExtra(Intent.EXTRA_TEXT)
    if (!text.isNullOrBlank()) vm.sendClipboard(text)
  }
}
