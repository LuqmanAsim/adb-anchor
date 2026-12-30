package local.adbanchor.mobile.ui

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationManagerCompat
import local.adbanchor.mobile.AnchorViewModel

private fun openNotificationListenerSettings(context: Context) {
  val attempted = try {
    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
  } catch (_: Exception) {
    false
  }
  if (!attempted) {
    try { context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
  }
}

/** Explains and opens notification access so the companion can forward notifications to the Mac. */
@Composable
fun NotificationsCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val enabled = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)

  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = PaddingValues(18.dp),
  ) {
    SectionHeader("Phone notifications") {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier
            .size(8.dp)
            .clip(CircleShape)
            .background(if (enabled) c.accent else c.hairline),
        )
        Spacer(Modifier.width(6.dp))
        Text(
          text = if (enabled) "On" else "Off",
          color = if (enabled) c.accent else c.muted,
          fontSize = 12.sp,
          fontWeight = FontWeight.SemiBold,
        )
      }
    }
    Spacer(Modifier.height(10.dp))
    Text(
      text = if (enabled) {
        "New notifications appear on your Mac with the app name. Only the last 50 are kept in memory — nothing is written to disk. Turn access off here to stop forwarding."
      } else {
        "Let ADB Anchor show your phone’s notifications on the Mac and reply from there. Grant notification access below — only the last 50 notifications are kept, in memory, and nothing is saved to disk."
      },
      color = c.inkSoft,
      fontSize = 13.sp,
      lineHeight = 19.sp,
    )
    Spacer(Modifier.height(14.dp))
    AnchorButton(
      text = if (enabled) "Change notification access" else "Open notification access",
      modifier = Modifier.fillMaxWidth(),
      primary = !enabled,
      onClick = {
        openNotificationListenerSettings(context)
        vm.refreshNow()
      },
    )
  }
}