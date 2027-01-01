package local.adbanchor.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.AutomationRule

private fun actionLabel(action: String): String = when (action) {
  "wireless-on" -> "turn on wireless"
  "reconnect" -> "reconnect"
  "notify" -> "notify"
  "ring-phone" -> "ring phone"
  "screenshot" -> "take screenshot"
  else -> action.replace('-', ' ')
}

private fun triggerLabel(trigger: String): String = when (trigger) {
  "usb-connected" -> "USB plugged in"
  "device-dropped" -> "phone dropped"
  "device-healed" -> "phone healed"
  "network-changed" -> "network changed"
  else -> trigger.replace('-', ' ')
}

private fun ruleDetail(rule: AutomationRule): String {
  val trigger = triggerLabel(rule.whenLabel)
  val actions = rule.then.joinToString(", ") { actionLabel(it) }
  return "When $trigger → $actions"
}

/** Compact automation rules from the Mac, with switches that persist through /m/action rule-toggle. */
@Composable
fun RulesCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val rules = vm.state?.rules ?: emptyList()
  if (rules.isEmpty()) return
  GlassCard {
    SectionHeader("Automation") {
      Text(
        text = "${rules.count { it.enabled }} of ${rules.size} on",
        color = c.muted,
        style = AnchorType.label,
        fontWeight = FontWeight.Normal,
      )
    }
    Spacer(Modifier.height(AnchorSpacing.sm))
    Column(verticalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
      for (rule in rules) {
        val shape = RoundedCornerShape(12.dp)
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.glassStrong)
            .border(1.dp, c.hairline, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(Modifier.weight(1f)) {
            Text(
              text = rule.name,
              color = c.ink,
              style = AnchorType.bodyStrong,
              maxLines = 1,
            )
            Spacer(Modifier.height(2.dp))
            Text(
              text = ruleDetail(rule),
              color = c.inkSoft,
              style = AnchorType.label,
              fontWeight = FontWeight.Normal,
              lineHeight = AnchorType.label.lineHeight,
            )
          }
          Spacer(Modifier.width(10.dp))
          AnchorSwitch(
            checked = rule.enabled,
            enabled = vm.actionBusy == null,
            onChange = { vm.toggleRule(rule) },
          )
        }
      }
    }
  }
}
