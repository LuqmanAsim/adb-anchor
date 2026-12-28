package local.adbanchor.mobile

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import local.adbanchor.mobile.ui.AnchorApp

class MainActivity : ComponentActivity() {
  private val vm: AnchorViewModel by viewModels()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    handleLinkIntent(intent)
    setContent { AnchorApp(vm) }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleLinkIntent(intent)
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
}
