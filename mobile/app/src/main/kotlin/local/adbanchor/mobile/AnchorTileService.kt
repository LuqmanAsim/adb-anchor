package local.adbanchor.mobile

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlinx.coroutines.runBlocking

/**
 * Quick Settings tile: shows the link/state summary and, when a wireless-capable phone is
 * selected, toggles its Wi-Fi ADB; otherwise tapping opens the companion.
 */
class AnchorTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    updateTile()
  }

  override fun onTileAdded() {
    super.onTileAdded()
    updateTile()
  }

  override fun onClick() {
    unlockAndRun { handleClick() }
  }

  private fun updateTile() {
    try {
      val tile = qsTile ?: return
      val link = LinkStore(this).activeLink()
      val status = AnchorStatusCache.load(this)
      tile.label = "ADB Anchor"
      val subtitle = when {
        link == null -> "Not linked · tap to open"
        status.updatedAt <= 0L -> "Linked · tap to open"
        else -> {
          val mac = status.macName.ifBlank { link.macName }.ifBlank { "Mac" }
          val online = if (status.online) "$mac online" else "$mac offline"
          val adb = if (status.adbOk) "ADB OK" else "ADB offline"
          val wifi = if (status.canWireless && status.deviceName.isNotBlank()) {
            " · Wi-Fi ${if (status.wirelessOn) "on" else "off"}"
          } else {
            ""
          }
          "$online · $adb$wifi"
        }
      }
      if (Build.VERSION.SDK_INT >= 29) tile.subtitle = subtitle
      tile.state = if (link != null && status.updatedAt > 0L && status.online) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
      tile.icon = Icon.createWithResource(this, R.drawable.ic_stat_anchor)
      tile.updateTile()
    } catch (_: Exception) {
    }
  }

  private fun handleClick() {
    val link = LinkStore(this).activeLink()
    if (link == null) {
      openApp()
      return
    }
    val status = AnchorStatusCache.load(this)
    if (status.updatedAt <= 0L || status.deviceId.isBlank() || !status.canWireless) {
      openApp()
      return
    }
    val target = !status.wirelessOn
    try {
      if (Build.VERSION.SDK_INT >= 29) qsTile?.subtitle = "Toggling Wi-Fi…"
      qsTile?.updateTile()
    } catch (_: Exception) {
    }
    val appContext = applicationContext
    val deviceId = status.deviceId
    Thread {
      var failed = false
      try {
        runBlocking { AnchorApi().action(link, "wireless", deviceId, target) }
        val fresh = try {
          runBlocking { AnchorApi().state(link) }
        } catch (_: Exception) {
          null
        }
        if (fresh != null) {
          AnchorStatusCache.update(appContext, fresh)
        } else {
          AnchorStatusCache.setWireless(appContext, target)
        }
        AnchorWidget.updateAll(appContext)
      } catch (_: Exception) {
        failed = true
      }
      Handler(Looper.getMainLooper()).post {
        if (failed) openApp()
        updateTile()
      }
    }.start()
  }

  private fun openApp() {
    val intent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        val pending = PendingIntent.getActivity(
          this,
          0,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        startActivityAndCollapse(pending)
      } else {
        @Suppress("DEPRECATION")
        startActivityAndCollapse(intent)
      }
    } catch (_: Exception) {
    }
  }

  companion object {
    fun requestUpdate(context: Context) {
      try {
        TileService.requestListeningState(
          context.applicationContext,
          ComponentName(context.applicationContext, AnchorTileService::class.java),
        )
      } catch (_: Exception) {
      }
    }
  }
}
