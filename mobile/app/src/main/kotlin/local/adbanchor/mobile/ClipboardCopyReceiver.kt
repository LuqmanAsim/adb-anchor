package local.adbanchor.mobile

import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
 * Handles the "Copy" button on the "Copied on Mac" notification. Android 10+ only lets the
 * foreground app write the clipboard, so the clipboard is written here, in direct response to
 * the person tapping that notification action — never silently in the background.
 */
class ClipboardCopyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION_COPY) return
    val text = intent.getStringExtra(EXTRA_TEXT) ?: return
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText("ADB Anchor", text))
    Toast.makeText(context, "Copied to clipboard", Toast.LENGTH_SHORT).show()
  }

  companion object {
    const val ACTION_COPY = "local.adbanchor.mobile.action.COPY_CLIP"
    const val EXTRA_TEXT = "clip_text"
  }
}