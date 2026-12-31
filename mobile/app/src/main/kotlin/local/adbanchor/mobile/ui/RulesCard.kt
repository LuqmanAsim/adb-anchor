package local.adbanchor.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.ui.unit.sp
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

/** Automation rules from the Mac, with switches that persist through /m/action rule-toggle. */
@Composable
fun RulesCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val rules = vm.state?.rules ?: emptyList()
  if (rules.isEmpty()) return
  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = PaddingValues(18.dp),
  ) {
    SectionHeader("Automation rules") {
      Text("${rules.count { it.enabled }} of ${rules.size} on", color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
    Spacer(Modifier.height(10.dp))
    Text(
      text = "Rules live on your Mac. Flip one here and it stays that way.",
      color = c.inkSoft,
      fontSize = 13.sp,
      lineHeight = 19.sp,
    )
    Spacer(Modifier.height(12.dp))
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      for (rule in rules) {
        val busy = vm.actionBusy == "rule:${rule.id}"
        val shape = RoundedCornerShape(18.dp)
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.glassStrong)
            .border(1.dp, c.hairline, shape)
            .padding(horizontal = 13.dp, vertical = 11.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(Modifier.weight(1f)) {
            Text(
              text = rule.name,
              color = c.ink,
              fontSize = 14.sp,
              fontWeight = FontWeight.SemiBold,
              lineHeight = 19.sp,
            )
            Spacer(Modifier.height(2.dp))
            Text(
              text = ruleDetail(rule),
              color = c.inkSoft,
              fontSize = 12.sp,
              lineHeight = 16.sp,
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
