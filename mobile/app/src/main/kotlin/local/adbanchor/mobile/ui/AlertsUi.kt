package local.adbanchor.mobile.ui

import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.StoredAlert
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun clockLabel(minutes: Int): String {
  val safe = minutes.coerceIn(0, 1439)
  return String.format(Locale.US, "%02d:%02d", safe / 60, safe % 60)
}

private fun alertTimeLabel(ts: Long): String {
  if (ts <= 0L) return "Unknown time"
  return try {
    Instant.ofEpochMilli(ts).atZone(ZoneId.systemDefault())
      .format(DateTimeFormatter.ofPattern("MMM d · HH:mm", Locale.getDefault()))
  } catch (_: Exception) {
    ""
  }
}

@Composable
fun QuietHoursCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val q = vm.quietHours

  fun pickTime(initial: Int, onPicked: (Int) -> Unit) {
    val safe = initial.coerceIn(0, 1439)
    TimePickerDialog(
      context,
      { _, hour, minute -> onPicked(hour * 60 + minute) },
      safe / 60,
      safe % 60,
      true,
    ).show()
  }

  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = PaddingValues(18.dp),
  ) {
    SectionHeader("Quiet hours") {
      AnchorSwitch(
        checked = q.enabled,
        enabled = true,
        onChange = { vm.updateQuietHours(q.copy(enabled = it)) },
      )
    }
    Spacer(Modifier.height(8.dp))
    Text(
      text = if (q.enabled) {
        "Alerts between ${clockLabel(q.startMinutes)} and ${clockLabel(q.endMinutes)} are saved to Alerts silently — no sound or heads-up."
      } else {
        "Silence alert sounds during a schedule you choose. Alerts still arrive and stay in history."
      },
      color = c.inkSoft,
      fontSize = 13.sp,
      lineHeight = 18.sp,
    )
    Spacer(Modifier.height(14.dp))
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      QuietTimeTile(
        label = "Starts",
        value = clockLabel(q.startMinutes),
        modifier = Modifier.weight(1f),
        tint = c.blueSoft,
        onClick = {
          pickTime(q.startMinutes) { minutes ->
            vm.updateQuietHours(q.copy(startMinutes = minutes))
          }
        },
      )
      QuietTimeTile(
        label = "Ends",
        value = clockLabel(q.endMinutes),
        modifier = Modifier.weight(1f),
        tint = c.violetSoft,
        onClick = {
          pickTime(q.endMinutes) { minutes ->
            vm.updateQuietHours(q.copy(endMinutes = minutes))
          }
        },
      )
    }
    if (q.enabled && q.startMinutes == q.endMinutes) {
      Spacer(Modifier.height(10.dp))
      Text(
        "Start and end are the same, so quiet hours won't silence anything. Pick two different times.",
        color = c.muted,
        fontSize = 12.sp,
        lineHeight = 17.sp,
      )
    }
  }
}

@Composable
private fun QuietTimeTile(
  label: String,
  value: String,
  modifier: Modifier,
  tint: Color,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(20.dp)
  Column(
    modifier
      .clip(shape)
      .background(tint)
      .border(1.dp, c.border, shape)
      .clickable(role = Role.Button, onClick = onClick)
      .padding(horizontal = 14.dp, vertical = 12.dp),
  ) {
    Text(label, color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(2.dp))
    Text(value, color = c.ink, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
  }
}

@Composable
fun AlertsHistoryCard(vm: AnchorViewModel, onOpen: () -> Unit) {
  val c = LocalAnchorColors.current
  val count = vm.alertHistory.size
  GlassCard(
    shape = RoundedCornerShape(22.dp),
    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
    modifier = Modifier.clickable(role = Role.Button, onClick = onOpen),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(
        Modifier.size(36.dp).clip(CircleShape).background(c.glassStrong),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(Glyph.Alert, c.ink, size = 16.dp)
      }
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(
            text = "Alerts",
            color = c.ink,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
          )
          if (count > 0) {
            Text("$count / ${local.adbanchor.mobile.AlertStore.MAX_ALERTS}", color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
          }
        }
        Text(
          text = if (count == 0) "No alerts saved yet" else "Last 100 alerts saved on this phone",
          color = c.inkSoft,
          fontSize = 12.sp,
          lineHeight = 16.sp,
        )
      }
      Spacer(Modifier.width(8.dp))
      GlyphIcon(Glyph.ArrowUpRight, c.muted, size = 15.dp)
    }
  }
}

@Composable
fun AlertsScreen(vm: AnchorViewModel, onClose: () -> Unit) {
  val c = LocalAnchorColors.current
  val alerts = vm.alertHistory
  BackHandler(onBack = onClose)
  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .navigationBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 20.dp),
  ) {
    Spacer(Modifier.height(12.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      AnchorTextAction(text = "Back", color = c.ink, onClick = onClose)
      Spacer(Modifier.weight(1f))
      Text(
        text = "${alerts.size} of ${local.adbanchor.mobile.AlertStore.MAX_ALERTS}",
        color = c.muted,
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
      )
    }
    Spacer(Modifier.height(12.dp))
    Text(
      text = "Alerts",
      color = c.ink,
      fontSize = 31.sp,
      lineHeight = 35.sp,
      fontWeight = FontWeight.Bold,
      letterSpacing = (-0.9).sp,
    )
    Spacer(Modifier.height(4.dp))
    Text(
      text = "Newest first. Quiet-hours alerts are recorded here without sound or a heads-up.",
      color = c.inkSoft,
      fontSize = 13.sp,
      lineHeight = 18.sp,
    )
    Spacer(Modifier.height(18.dp))

    if (alerts.isEmpty()) {
      GlassCard(
        shape = RoundedCornerShape(24.dp),
        contentPadding = PaddingValues(18.dp),
      ) {
        Text("No alerts yet", color = c.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(5.dp))
        Text(
          "Phone drops, heals and alerts from your Mac will show up here.",
          color = c.inkSoft,
          fontSize = 13.sp,
          lineHeight = 18.sp,
        )
      }
    } else {
      alerts.forEachIndexed { index, alert ->
        if (index > 0) Spacer(Modifier.height(10.dp))
        AlertRecordCard(alert)
      }
    }
    Spacer(Modifier.height(26.dp))
  }
}

@Composable
private fun AlertRecordCard(alert: StoredAlert) {
  val c = LocalAnchorColors.current
  val isHeal = alert.kind == "heal"
  val tint = when (alert.kind) {
    "heal" -> c.violetSoft
    "test" -> c.blueSoft
    else -> c.pinkSoft
  }
  GlassCard(
    shape = RoundedCornerShape(24.dp),
    contentPadding = PaddingValues(16.dp),
  ) {
    Row(verticalAlignment = Alignment.Top) {
      Box(
        Modifier.size(34.dp).clip(CircleShape).background(tint),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(if (isHeal) Glyph.Check else Glyph.Alert, c.ink, size = 15.dp)
      }
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(
            text = if (alert.macName.isBlank()) alert.title else "${alert.macName} · ${alert.title}",
            color = c.ink,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
          )
          if (alert.quiet) {
            Spacer(Modifier.width(6.dp))
            Box(
              Modifier
                .clip(RoundedCornerShape(50))
                .background(c.glassStrong)
                .padding(horizontal = 7.dp, vertical = 3.dp),
            ) {
              Text("Quiet", color = c.inkSoft, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
            }
          }
        }
        if (alert.body.isNotBlank()) {
          Spacer(Modifier.height(3.dp))
          Text(alert.body, color = c.inkSoft, fontSize = 13.sp, lineHeight = 18.sp)
        }
        Spacer(Modifier.height(6.dp))
        Text(
          text = alertTimeLabel(alert.ts),
          color = c.muted,
          fontSize = 11.5.sp,
          fontWeight = FontWeight.Medium,
        )
      }
    }
  }
}
