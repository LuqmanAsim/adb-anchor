package local.adbanchor.mobile.ui

import android.app.TimePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import local.adbanchor.mobile.AlertStore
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

  GlassCard {
    SectionHeader("Quiet hours") {
      AnchorSwitch(
        checked = q.enabled,
        enabled = true,
        onChange = { vm.updateQuietHours(q.copy(enabled = it)) },
      )
    }
    Spacer(Modifier.height(AnchorSpacing.sm))
    Text(
      text = if (q.enabled) {
        "Alerts between ${clockLabel(q.startMinutes)} and ${clockLabel(q.endMinutes)} are saved to Alerts silently — no sound or heads-up."
      } else {
        "Silence alert sounds during a schedule you choose. Alerts still arrive and stay in history."
      },
      color = c.inkSoft,
      style = AnchorType.body,
    )
    Spacer(Modifier.height(AnchorSpacing.md))
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm),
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
      Spacer(Modifier.height(AnchorSpacing.sm))
      Text(
        "Start and end are the same, so quiet hours won't silence anything. Pick two different times.",
        color = c.muted,
        style = AnchorType.caption,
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
  val shape = RoundedCornerShape(12.dp)
  Column(
    modifier
      .clip(shape)
      .background(tint)
      .border(1.dp, c.border, shape)
      .clickable(role = Role.Button, onClick = onClick)
      .padding(horizontal = 14.dp, vertical = 10.dp),
  ) {
    Text(label, color = c.inkSoft, style = AnchorType.label)
    Spacer(Modifier.height(2.dp))
    Text(value, color = c.ink, style = AnchorType.headline)
  }
}

/** Inline alert history for the Alerts tab, with per-alert dismiss. */
@Composable
fun AlertsHistoryCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val alerts = vm.alertHistory
  GlassCard {
    SectionHeader("Alert history") {
      Text(
        text = "${alerts.size} / ${AlertStore.MAX_ALERTS}",
        color = c.muted,
        style = AnchorType.label,
        fontWeight = FontWeight.Normal,
      )
    }
    Spacer(Modifier.height(AnchorSpacing.xs))
    Text(
      text = "Newest first. Quiet-hours alerts are recorded here without sound or a heads-up.",
      color = c.muted,
      style = AnchorType.caption,
    )
    Spacer(Modifier.height(AnchorSpacing.sm))
    if (alerts.isEmpty()) {
      Text(
        text = "No alerts yet. Phone drops, heals and alerts from your Mac will show up here.",
        color = c.inkSoft,
        style = AnchorType.body,
      )
    } else {
      alerts.forEachIndexed { index, alert ->
        if (index > 0) {
          Hairline()
        }
        key(alert.id) {
          AlertRecordRow(alert = alert, onDismiss = { vm.dismissAlert(alert.id) })
        }
      }
    }
  }
}

@Composable
private fun AlertRecordRow(alert: StoredAlert, onDismiss: () -> Unit) {
  val c = LocalAnchorColors.current
  val isHeal = alert.kind == "heal"
  val isTest = alert.kind == "test"
  val tint = when {
    isHeal -> c.violetSoft
    isTest -> c.blueSoft
    else -> c.pinkSoft
  }
  val glyphTint = when {
    isHeal -> c.violet
    isTest -> c.primary
    else -> c.danger
  }
  SwipeActionRow(
    onAction = onDismiss,
    actionLabel = "Dismiss",
    glyph = Glyph.Close,
    tint = c.danger,
    backgroundColor = c.surface2,
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = AnchorSpacing.xs),
      verticalAlignment = Alignment.Top,
    ) {
      Box(
        Modifier
          .padding(top = AnchorSpacing.xs)
          .size(36.dp)
          .clip(RoundedCornerShape(10.dp))
          .background(tint),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(if (isHeal) Glyph.Check else Glyph.Alert, glyphTint, size = 17.dp)
      }
      Spacer(Modifier.width(10.dp))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(
            text = if (alert.macName.isBlank()) alert.title else "${alert.macName} · ${alert.title}",
            color = c.ink,
            style = AnchorType.bodyStrong,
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
                .border(1.dp, c.border, RoundedCornerShape(50))
                .padding(horizontal = 7.dp, vertical = 2.dp),
            ) {
              Text("Quiet", color = c.inkSoft, style = AnchorType.caption, fontWeight = FontWeight.SemiBold)
            }
          }
        }
        if (alert.body.isNotBlank()) {
          Spacer(Modifier.height(2.dp))
          Text(alert.body, color = c.inkSoft, style = AnchorType.body)
        }
        Spacer(Modifier.height(4.dp))
        Text(
          text = alertTimeLabel(alert.ts),
          color = c.muted,
          style = AnchorType.caption,
        )
      }
      Spacer(Modifier.width(AnchorSpacing.xs))
      Box(
        modifier = Modifier
          .size(48.dp)
          .clip(RoundedCornerShape(12.dp))
          .clickable(role = Role.Button, onClick = onDismiss)
          .semantics { contentDescription = "Dismiss alert ${alert.title}" },
        contentAlignment = Alignment.Center,
      ) {
        Box(
          Modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(c.glass),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Close, c.muted, size = 15.dp)
        }
      }
    }
  }
}
