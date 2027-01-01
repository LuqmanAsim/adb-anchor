package local.adbanchor.mobile.ui

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import local.adbanchor.mobile.AnchorState
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Device
import local.adbanchor.mobile.Link
import local.adbanchor.mobile.LogRow
import local.adbanchor.mobile.MacDetails
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun dots(s: String) = s.trimEnd('.', '…') + "…"

private fun onOff(v: Boolean) = if (v) "on" else "off"

private fun formatUptime(sec: Long): String {
  val s = sec.coerceAtLeast(0)
  return when {
    s < 10 -> "Just started"
    s < 60 -> "${s}s"
    s < 3600 -> "${s / 60}m"
    s < 86400 -> "${s / 3600}h ${(s % 3600) / 60}m"
    else -> "${s / 86400}d ${(s % 86400) / 3600}h"
  }
}

private fun formatAdbVersion(raw: String): String {
  val v = raw.replace(Regex("^Android Debug Bridge version\\s*", RegexOption.IGNORE_CASE), "").trim()
  return when {
    v.isEmpty() -> "Android platform-tools"
    v.first().isDigit() -> "ADB $v"
    else -> v
  }
}

private fun connectionLabel(d: Device): String {
  val wiredOk = d.wired?.connected == true
  val wiredUnauth = d.wired?.unauthorized == true
  val wifi = d.wifi.connected
  val ip = d.ip
  return when {
    wifi && wiredOk -> "USB + Wi-Fi" + (ip?.let { " · $it" } ?: "")
    wifi -> "Wi-Fi" + (ip?.let { " · $it" } ?: "")
    wiredOk -> "USB · connected"
    wiredUnauth -> "USB · waiting for Allow"
    !d.busy.isNullOrBlank() -> dots(d.busy)
    d.saved -> "Saved · offline"
    else -> "Not connected"
  }
}

private fun levelLabel(level: String): String = when (level) {
  "ok" -> "Done"
  "warn" -> "Heads-up"
  "error" -> "Problem"
  else -> "Update"
}

@Composable
fun HomeScreen(vm: AnchorViewModel, link: Link) {
  val c = LocalAnchorColors.current
  var confirmUnlink by remember { mutableStateOf(false) }
  var showAlerts by remember { mutableStateOf(false) }
  val context = LocalContext.current
  if (showAlerts) {
    AlertsScreen(vm, onClose = { showAlerts = false })
    return
  }

  val state = vm.state
  val mac = state?.mac
  val macName = mac?.name?.takeIf { it.isNotBlank() }
    ?: link.macName.takeIf { it.isNotBlank() }
    ?: "your Mac"
  val device = state?.let { s -> s.devices.firstOrNull { it.id == s.selectedId } ?: s.devices.firstOrNull() }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    HeaderRow(vm)
    if (vm.links.size > 1) {
      Spacer(Modifier.height(12.dp))
      MacSwitcher(vm)
    }
    Spacer(Modifier.height(22.dp))
    ControlDeck(vm, device)
    Spacer(Modifier.height(16.dp))

    Text("Your Mac overview", color = c.inkSoft, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(5.dp))
    Text(
      text = "Welcome to $macName",
      color = c.ink,
      fontSize = 31.sp,
      lineHeight = 35.sp,
      fontWeight = FontWeight.Bold,
      letterSpacing = (-0.9).sp,
    )
    Spacer(Modifier.height(20.dp))

    HeroStack(vm, link, macName)
    Spacer(Modifier.height(16.dp))
    QuickActions(vm, device)
    Spacer(Modifier.height(16.dp))
    ClipboardCard(vm)
    Spacer(Modifier.height(16.dp))
    NotificationsCard(vm)
    Spacer(Modifier.height(16.dp))
    AlertsHistoryCard(vm) { showAlerts = true }
    Spacer(Modifier.height(16.dp))
    QuietHoursCard(vm)
    if (!state?.rules.isNullOrEmpty()) {
      Spacer(Modifier.height(16.dp))
      RulesCard(vm)
    }
    if (state?.stats != null) {
      Spacer(Modifier.height(16.dp))
      ConnectionHealthCard(vm, state)
    }
    Spacer(Modifier.height(16.dp))

    GlassCard(
      shape = RoundedCornerShape(30.dp),
      contentPadding = androidx.compose.foundation.layout.PaddingValues(18.dp),
    ) {
      when {
        state == null && vm.reachable -> LoadingBlock()
        state == null -> UnreachableBlock(vm)
        else -> {
          if (!vm.reachable) {
            UnreachableNote()
            Spacer(Modifier.height(14.dp))
          }
          MacDetailsSection(vm, state.mac)
          Spacer(Modifier.height(22.dp))
          DevicesSection(vm, state, device, context)
          Spacer(Modifier.height(22.dp))
          ActivityBlock(state.logs)
        }
      }
    }

    Spacer(Modifier.height(14.dp))
    GlassCard(
      shape = RoundedCornerShape(22.dp),
      contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 14.dp),
      modifier = Modifier.clickable(role = Role.Button) { openBatterySettings(context) },
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier.size(36.dp).clip(CircleShape).background(c.glassStrong),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Bolt, c.ink, size = 16.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
          Text(
            text = "Battery optimization",
            color = c.ink,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
          )
          Text(
            text = "Keep alerts arriving when the app is closed",
            color = c.inkSoft,
            fontSize = 12.sp,
            lineHeight = 16.sp,
          )
        }
        GlyphIcon(Glyph.ArrowUpRight, c.muted, size = 15.dp)
      }
    }

    Spacer(Modifier.height(8.dp))
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
      AnchorTextAction(
        text = "Forget this Mac",
        color = c.muted,
        icon = Glyph.Alert,
        enabled = vm.actionBusy != "unlink",
        onClick = { confirmUnlink = true },
      )
    }
    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }

  if (confirmUnlink) {
    UnlinkDialog(
      onDismiss = { confirmUnlink = false },
      onConfirm = {
        confirmUnlink = false
        vm.unlink()
      },
    )
  }
}

private fun openBatterySettings(context: Context) {
  try {
    context.startActivity(
      Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
  } catch (_: Exception) {
    try {
      context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
    }
  }
}

private fun formatPct(value: Double): String {
  val safe = value.coerceIn(0.0, 100.0)
  val text = String.format(Locale.US, "%.1f", safe).removeSuffix(".0")
  return "$text%"
}

private fun relativeTime(ts: Long?, now: Long): String {
  if (ts == null || ts <= 0) return "Never"
  val diff = (now - ts).coerceAtLeast(0)
  return when {
    diff < 60_000 -> "Just now"
    diff < 3_600_000 -> "${diff / 60_000}m ago"
    diff < 86_400_000 -> "${diff / 3_600_000}h ago"
    diff < 7 * 86_400_000L -> "${diff / 86_400_000}d ago"
    else -> {
      val fmt = DateTimeFormatter.ofPattern("MMM d", Locale.getDefault())
      Instant.ofEpochMilli(ts).atZone(ZoneId.systemDefault()).format(fmt)
    }
  }
}

/** The phone's pager card: uptime, drops, link health and the last heal from the Mac's stats. */
@Composable
private fun ConnectionHealthCard(vm: AnchorViewModel, state: AnchorState) {
  val c = LocalAnchorColors.current
  val stats = state.stats ?: return
  val now = vm.serverNow()
  val linkSuffix = vm.pingMs?.let { " · $it ms" } ?: ""
  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = androidx.compose.foundation.layout.PaddingValues(18.dp),
  ) {
    SectionHeader("Connection health") {
      when {
        !vm.reachable -> StatusPill(
          text = "Link down",
          glyph = Glyph.Alert,
          background = c.pink,
          textColor = PinkInk,
        )
        vm.pingMs != null -> StatusPill(
          text = "Link healthy$linkSuffix",
          dot = c.accent,
          background = c.glassStrong,
          borderColor = c.border,
        )
        else -> StatusPill(
          text = if (vm.state != null) "Link checking…" else "Connecting…",
          dot = c.violet,
          background = c.glassStrong,
          borderColor = c.border,
        )
      }
    }
    Spacer(Modifier.height(12.dp))

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      HealthStat("Uptime · 7d", formatPct(stats.uptimePct7d), c.blueSoft, Modifier.weight(1f))
      HealthStat("Drops · 24h", stats.drops24h.toString(), c.pinkSoft, Modifier.weight(1f))
      HealthStat("Drops · 7d", stats.drops7d.toString(), c.violetSoft, Modifier.weight(1f))
    }

    if (stats.series7d.isNotEmpty()) {
      Spacer(Modifier.height(12.dp))
      Text("Drops per day · last 7 days", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
      Spacer(Modifier.height(6.dp))
      DropBars(stats.series7d)
    }

    Spacer(Modifier.height(13.dp))
    Hairline()
    Spacer(Modifier.height(12.dp))

    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(34.dp).clip(CircleShape).background(c.violetSoft), contentAlignment = Alignment.Center) {
        GlyphIcon(Glyph.Check, c.ink, size = 16.dp)
      }
      Spacer(Modifier.width(10.dp))
      Column(Modifier.weight(1f)) {
        Text("Last heal", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(1.dp))
        Text(
          text = if (stats.lastHeal == null) "No heal recorded yet" else relativeTime(stats.lastHeal, now),
          color = c.ink,
          fontSize = 14.sp,
          fontWeight = FontWeight.SemiBold,
        )
      }
      Column(horizontalAlignment = Alignment.End) {
        Text("ADB link", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(1.dp))
        Text(
          text = if (!vm.reachable) "Down" else if (state.mac.adbOk) "Healthy" else "Needs a look",
          color = if (!vm.reachable) c.muted else c.ink,
          fontSize = 14.sp,
          fontWeight = FontWeight.SemiBold,
        )
      }
    }

    Spacer(Modifier.height(12.dp))
    Text("Recent drops", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(6.dp))
    val drops = state.recentDrops.take(3)
    if (drops.isEmpty()) {
      Text(
        text = "No drops recorded. Your connection has been steady.",
        color = c.muted,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
      )
    } else {
      Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        drops.forEach { d ->
          Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(26.dp).clip(CircleShape).background(c.pink), contentAlignment = Alignment.Center) {
              GlyphIcon(Glyph.Alert, PinkInk, size = 12.dp)
            }
            Spacer(Modifier.width(8.dp))
            Text(d.name, color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(relativeTime(d.ts, now), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
          }
        }
      }
    }
  }
}

@Composable
private fun HealthStat(label: String, value: String, tint: Color, modifier: Modifier = Modifier) {
  val c = LocalAnchorColors.current
  Column(
    modifier = modifier
      .clip(RoundedCornerShape(18.dp))
      .background(tint)
      .padding(horizontal = 11.dp, vertical = 11.dp),
  ) {
    Text(label, color = c.inkSoft, fontSize = 10.5.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Spacer(Modifier.height(4.dp))
    Text(value, color = c.ink, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp, maxLines = 1)
  }
}

@Composable
private fun DropBars(series: List<Int>) {
  val c = LocalAnchorColors.current
  val max = (series.maxOrNull() ?: 0).coerceAtLeast(1)
  Row(
    modifier = Modifier.fillMaxWidth().height(32.dp),
    horizontalArrangement = Arrangement.spacedBy(5.dp),
    verticalAlignment = Alignment.Bottom,
  ) {
    series.forEachIndexed { index, n ->
      val barHeight = if (n <= 0) 4.dp else (8f + 24f * n / max).dp
      val today = index == series.lastIndex
      Box(
        Modifier
          .weight(1f)
          .height(barHeight)
          .clip(RoundedCornerShape(4.dp))
          .background(
            when {
              n <= 0 && today -> c.accent.copy(alpha = 0.35f)
              n <= 0 -> c.track
              today -> c.accent
              else -> c.violet.copy(alpha = 0.78f)
            },
          ),
      )
    }
  }
}

@Composable
private fun MacSwitcher(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val activeId = vm.link?.id
  Row(
    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    vm.links.forEach { l ->
      val active = l.id == activeId
      val shape = RoundedCornerShape(50)
      Row(
        modifier = Modifier
          .clip(shape)
          .background(if (active) c.primary else c.glass)
          .border(1.dp, if (active) Color.Transparent else c.border, shape)
          .clickable(role = Role.Button) { vm.selectMac(l.id) }
          .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(if (active) c.onPrimary else c.accent))
        Spacer(Modifier.width(7.dp))
        Text(
          text = l.macName.ifBlank { l.host },
          color = if (active) c.onPrimary else c.ink,
          fontSize = 12.5.sp,
          fontWeight = FontWeight.SemiBold,
          maxLines = 1,
        )
      }
    }
  }
}

@Composable
private fun HeaderRow(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val connected = vm.reachable && vm.state != null
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    BrandMark(32.dp)
    Spacer(Modifier.width(10.dp))
    Text(
      text = "ADB Anchor",
      color = c.ink,
      fontSize = 16.sp,
      fontWeight = FontWeight.Bold,
      letterSpacing = (-0.2).sp,
      modifier = Modifier.weight(1f),
    )
    when {
      !vm.reachable -> StatusPill(
        text = "Can't reach Mac",
        glyph = Glyph.Alert,
        background = c.pink,
        textColor = PinkInk,
      )
      connected -> StatusPill(
        text = "Linked",
        dot = c.accent,
        background = c.glass,
        borderColor = c.border,
      )
      else -> StatusPill(
        text = "Connecting…",
        dot = c.violet,
        background = c.glass,
        borderColor = c.border,
      )
    }
  }
}

@Composable
private fun StatusPill(
  text: String,
  background: Color,
  dot: Color? = null,
  glyph: Glyph? = null,
  textColor: Color? = null,
  borderColor: Color? = null,
) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(50)
  val fg = textColor ?: c.ink
  Row(
    modifier = Modifier
      .clip(shape)
      .background(background)
      .then(if (borderColor != null) Modifier.border(1.dp, borderColor, shape) else Modifier)
      .padding(horizontal = 11.dp, vertical = 7.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (glyph != null) {
      GlyphIcon(glyph, fg, size = 13.dp)
      Spacer(Modifier.width(6.dp))
    } else if (dot != null) {
      Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
      Spacer(Modifier.width(6.dp))
    }
    Text(text, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
  }
}

@Composable
private fun HeroStack(vm: AnchorViewModel, link: Link, macName: String) {
  val c = LocalAnchorColors.current
  val mac = vm.state?.mac
  val reachable = vm.reachable
  val stateKnown = vm.state != null
  val host = mac?.host?.takeIf { it.isNotBlank() } ?: link.host

  val title = when {
    !reachable -> "Mac unreachable"
    !stateKnown -> "Connecting…"
    mac?.adbOk == true -> "ADB online"
    else -> "ADB offline"
  }
  val subtitle = when {
    !reachable && stateKnown -> "Showing the last known details"
    !reachable -> "Check that you're on the same Wi-Fi"
    !stateKnown -> "Reading your Mac…"
    mac?.adbOk == true -> "Healthy and ready for your phones"
    mac?.adbFound == false -> "ADB isn't installed on this Mac"
    else -> "The ADB server needs a little attention"
  }
  val uptime = if (stateKnown && mac != null) formatUptime(mac.uptimeSec) else "—"
  val version = mac?.anchorVersion?.takeIf { it.isNotBlank() }
  val companion = if (version != null) "Mac companion · v$version" else "Mac companion"

  val shape = RoundedCornerShape(28.dp)
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.55f) else c.blue.copy(alpha = 0.22f)
  val backEdge = if (c.dark) 0.38f else 1f
  val frontBase = if (c.dark) {
    listOf(Color(0xFF141826), Color(0xFF151A2B), Color(0xFF1A1424))
  } else {
    listOf(Color(0xFFFFFFFF), Color(0xFFF2F7FF), Color(0xFFFDF2FA))
  }

  Box(Modifier.fillMaxWidth().height(238.dp)) {
    // The two cards peeking out behind the main one give the Zenvest-style stack.
    Box(
      Modifier
        .align(Alignment.TopEnd)
        .fillMaxWidth()
        .padding(start = 38.dp)
        .height(198.dp)
        .clip(shape)
        .background(Brush.linearGradient(listOf(c.pink.copy(alpha = backEdge), c.violet.copy(alpha = if (c.dark) 0.38f else 0.85f))))
        .border(1.dp, c.border, shape),
    )
    Box(
      Modifier
        .align(Alignment.TopEnd)
        .fillMaxWidth()
        .padding(start = 19.dp)
        .height(208.dp)
        .offset(y = 8.dp)
        .clip(shape)
        .background(
          Brush.linearGradient(
            listOf(
              c.sky.copy(alpha = backEdge),
              c.blue.copy(alpha = if (c.dark) 0.40f else 0.95f),
              c.violet.copy(alpha = if (c.dark) 0.40f else 0.90f),
            ),
          ),
        )
        .border(1.dp, c.border, shape),
    )

    Box(
      Modifier
        .align(Alignment.TopStart)
        .fillMaxWidth()
        .padding(top = 22.dp, end = 19.dp)
        .height(216.dp)
        .shadow(20.dp, shape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
        .clip(shape)
        .background(Brush.linearGradient(frontBase))
        .border(1.dp, c.border, shape),
    ) {
      HoloGlow(Modifier.matchParentSize())
      Column(Modifier.fillMaxSize().padding(19.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          BrandMark(30.dp)
          Spacer(Modifier.width(9.dp))
          Column(Modifier.weight(1f)) {
            Text("ADB Anchor", color = c.ink, fontSize = 15.5.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.1).sp)
            Text(companion, color = c.inkSoft, fontSize = 11.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
          }
          Spacer(Modifier.width(6.dp))
          GlyphIcon(Glyph.Chip, c.ink.copy(alpha = 0.72f), size = 18.dp)
          Spacer(Modifier.width(5.dp))
          GlyphIcon(Glyph.Contactless, c.ink.copy(alpha = 0.72f), size = 20.dp)
        }
        Spacer(Modifier.weight(1f))
        Text("ADB server", color = c.inkSoft, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(3.dp))
        Text(
          text = title,
          color = c.ink,
          fontSize = 29.sp,
          lineHeight = 34.sp,
          fontWeight = FontWeight.Bold,
          letterSpacing = (-0.9).sp,
          maxLines = 1,
        )
        Spacer(Modifier.height(4.dp))
        Text(
          text = subtitle,
          color = c.inkSoft,
          fontSize = 12.5.sp,
          lineHeight = 17.sp,
          fontWeight = FontWeight.Medium,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(13.dp))
        Row(verticalAlignment = Alignment.Bottom) {
          Column(Modifier.weight(1f)) {
            Text("Mac address", color = c.inkSoft, fontSize = 11.sp, fontWeight = FontWeight.Medium)
            Spacer(Modifier.height(2.dp))
            Text(
              text = host,
              color = c.ink,
              fontSize = 15.sp,
              fontWeight = FontWeight.SemiBold,
              letterSpacing = (-0.1).sp,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          Spacer(Modifier.width(10.dp))
          Column(horizontalAlignment = Alignment.End) {
            Text("Running for", color = c.inkSoft, fontSize = 11.sp, fontWeight = FontWeight.Medium)
            Spacer(Modifier.height(2.dp))
            Text(uptime, color = c.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.1).sp)
          }
        }
      }
    }
  }
}

/** Pastel pink/sky/violet light that makes the front card feel iridescent. */
@Composable
private fun HoloGlow(modifier: Modifier = Modifier) {
  val c = LocalAnchorColors.current
  Canvas(modifier) {
    val w = size.width
    val h = size.height
    val k = if (c.dark) 0.34f else 0.95f
    fun glow(color: Color, cx: Float, cy: Float, r: Float, alpha: Float) {
      drawCircle(
        brush = Brush.radialGradient(listOf(color.copy(alpha = alpha), Color.Transparent), center = Offset(cx, cy), radius = r),
        radius = r,
        center = Offset(cx, cy),
      )
    }
    glow(c.pink, w * 0.96f, h * 0.62f, w * 0.62f, 0.95f * k)
    glow(c.sky, w * 0.74f, h * 1.04f, w * 0.56f, 0.85f * k)
    glow(c.violet, w * 1.02f, h * 0.02f, w * 0.48f, 0.58f * k)
    glow(c.blue, w * 0.42f, h * 1.15f, w * 0.50f, 0.28f * k)

    val sweep = Path().apply {
      moveTo(w * 0.52f, h * 1.02f)
      cubicTo(w * 0.63f, h * 0.60f, w * 0.80f, h * 0.84f, w * 1.02f, h * 0.34f)
    }
    drawPath(
      path = sweep,
      color = Color.White.copy(alpha = if (c.dark) 0.10f else 0.45f),
      style = Stroke(width = h * 0.09f, cap = StrokeCap.Round),
    )
  }
}

@Composable
private fun QuickActions(vm: AnchorViewModel, device: Device?) {
  val idle = vm.actionBusy == null
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.spacedBy(10.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    GlassPillButton(
      text = "Restart ADB",
      glyph = Glyph.Bolt,
      modifier = Modifier.weight(1f),
      enabled = idle,
      loading = vm.actionBusy == "restart",
      onClick = { vm.restartAdb() },
    )
    GlassPillButton(
      text = "Reconnect",
      glyph = Glyph.Link,
      modifier = Modifier.weight(1f),
      enabled = idle && device != null,
      loading = vm.actionBusy == "reconnect",
      onClick = { if (device != null) vm.reconnect(device) },
    )
    CircleActionButton(
      contentDescription = "Refresh Mac details",
      loading = vm.refreshing,
      enabled = !vm.refreshing,
      onClick = { vm.refreshNow() },
    )
  }
}

@Composable
private fun MacDetailsSection(vm: AnchorViewModel, mac: MacDetails) {
  val c = LocalAnchorColors.current
  SectionHeader("Mac details") {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(7.dp).clip(CircleShape).background(if (vm.reachable) c.accent else c.muted))
      Spacer(Modifier.width(6.dp))
      Text(if (vm.reachable) "Live" else "Last known", color = c.inkSoft, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
  }
  Spacer(Modifier.height(12.dp))

  val adbValue = when {
    mac.adbOk -> "Healthy"
    !mac.adbFound -> "Not installed"
    else -> "Needs attention"
  }
  val adbSub = if (mac.adbOk) {
    formatAdbVersion(mac.adbVersion)
  } else {
    mac.adbError.ifBlank { if (!mac.adbFound) "Install Android platform-tools" else "Check ADB on your Mac" }
  }

  val hostValue = mac.host.ifBlank { "Not on Wi-Fi" }
  val hostSub = if (mac.linkListening) "Phone link port ${mac.port}" else "Phone link is off"

  val phonesValue = when (mac.linkedPhones) {
    -1 -> "Linked"
    1 -> "1 phone linked"
    else -> "${mac.linkedPhones} phones linked"
  }
  val latency = vm.latencyMs?.let { " · $it ms" } ?: ""
  val phonesSub = if (mac.linkListening) "Direct over Wi-Fi$latency" else "Phone link listener is off"

  val osValue = if (mac.osVersion.isNotBlank()) "macOS ${mac.osVersion}" else mac.model.ifBlank { "Mac" }
  val hardware = listOf(mac.model, mac.chip).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "Mac hardware details unavailable" }

  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      InfoTile("ADB server", adbValue, adbSub, Glyph.Bolt, c.blueSoft, Modifier.weight(1f).fillMaxHeight())
      InfoTile("Mac address", hostValue, hostSub, Glyph.Wifi, c.skySoft, Modifier.weight(1f).fillMaxHeight())
    }
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      InfoTile("Phone link", phonesValue, phonesSub, Glyph.Phone, c.violetSoft, Modifier.weight(1f).fillMaxHeight())
      InfoTile("This Mac", osValue, hardware, Glyph.Mac, c.pinkSoft, Modifier.weight(1f).fillMaxHeight())
    }
  }
  Spacer(Modifier.height(12.dp))
  Text(
    text = "Keep running ${onOff(mac.keepRunning)} · Launch at login ${onOff(mac.launchAtLogin)} · Alerts ${onOff(mac.notify)}",
    color = c.muted,
    fontSize = 11.5.sp,
    lineHeight = 16.sp,
  )
}

@Composable
private fun DevicesSection(vm: AnchorViewModel, state: AnchorState, device: Device?, context: Context) {
  val c = LocalAnchorColors.current
  SectionHeader("Devices") {
    Box(
      Modifier.clip(RoundedCornerShape(50)).background(c.track).padding(horizontal = 9.dp, vertical = 4.dp),
    ) {
      Text("${state.devices.size}", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
    }
  }
  Spacer(Modifier.height(10.dp))
  if (state.devices.isEmpty()) {
    EmptyDevices()
  } else {
    val selectedId = state.selectedId ?: device?.id
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      state.devices.forEach { d ->
        DeviceRow(
          device = d,
          selected = d.id == selectedId,
          enabled = vm.actionBusy == null,
          onClick = { vm.selectDevice(d.id) },
        )
      }
    }
    if (device != null) {
      Spacer(Modifier.height(12.dp))
      WifiPanel(device, vm, context)
    }
  }
}

@Composable
private fun DeviceRow(device: Device, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(20.dp)
  Row(
    modifier = Modifier
      .fillMaxWidth()
      .clip(shape)
      .background(if (selected) c.blueSoft else c.glassStrong)
      .border(1.dp, if (selected) c.accent.copy(alpha = 0.6f) else c.hairline, shape)
      .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
      .padding(horizontal = 10.dp, vertical = 9.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box(
      Modifier.size(40.dp).clip(CircleShape).background(Brush.linearGradient(listOf(c.blue, c.violet))),
      contentAlignment = Alignment.Center,
    ) {
      GlyphIcon(Glyph.Phone, Color.White, size = 19.dp)
    }
    Spacer(Modifier.width(10.dp))
    Column(Modifier.weight(1f)) {
      Text(
        text = device.name,
        color = c.ink,
        fontSize = 14.5.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.1).sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
      Spacer(Modifier.height(2.dp))
      Text(
        text = connectionLabel(device),
        color = c.inkSoft,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
    Spacer(Modifier.width(8.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(7.dp).clip(CircleShape).background(if (device.online) c.accent else c.muted.copy(alpha = 0.45f)))
      Spacer(Modifier.width(5.dp))
      Text(
        text = if (device.online) "Online" else "Offline",
        color = if (device.online) c.ink else c.muted,
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
      )
    }
  }
}

@Composable
private fun EmptyDevices() {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(22.dp)
  Row(
    modifier = Modifier.fillMaxWidth().clip(shape).background(c.glassStrong).border(1.dp, c.hairline, shape).padding(14.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box(Modifier.size(40.dp).clip(CircleShape).background(c.violetSoft), contentAlignment = Alignment.Center) {
      GlyphIcon(Glyph.Phone, c.ink, size = 19.dp)
    }
    Spacer(Modifier.width(10.dp))
    Column(Modifier.weight(1f)) {
      Text("No phones on your Mac yet", color = c.ink, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.height(2.dp))
      Text(
        text = "Plug your phone into your Mac with its USB cable and it will show up here. This screen refreshes by itself.",
        color = c.inkSoft,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
      )
    }
  }
}

@Composable
private fun WifiPanel(device: Device, vm: AnchorViewModel, context: Context) {
  val c = LocalAnchorColors.current
  val pending = vm.pendingWifi
  val wifiConnected = device.wifi.connected
  val canWifi = device.canWireless
  val busy = device.busy
  val intentOn = pending ?: (device.wirelessOn || device.wifi.enabled)
  var connecting = false
  var checked = intentOn
  if (pending != null) {
    connecting = true
  } else if (busy != null) {
    connecting = true
    if (Regex("turning wi-fi on|connecting|trying", RegexOption.IGNORE_CASE).containsMatchIn(busy)) checked = true
  } else if (intentOn && !wifiConnected) {
    connecting = true
    checked = true
  }
  if (!canWifi) {
    connecting = false
    checked = false
  }
  val statusText = when {
    !canWifi -> "Plug in USB to set up"
    pending != null -> if (pending) "Turning on…" else "Turning off…"
    busy != null -> dots(busy)
    connecting -> "Connecting over Wi-Fi…"
    wifiConnected -> device.ip?.let { "Connected at $it" } ?: "Connected"
    else -> "Off"
  }
  val switchEnabled = canWifi && pending == null && vm.actionBusy == null
  val shape = RoundedCornerShape(22.dp)

  Column(
    Modifier
      .fillMaxWidth()
      .clip(shape)
      .background(c.glassStrong)
      .border(1.dp, c.hairline, shape)
      .padding(14.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        Text("Wi-Fi connection", color = c.inkSoft, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(3.dp))
        Text(statusText, color = c.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp)
      }
      Spacer(Modifier.width(10.dp))
      AnchorSwitch(
        checked = checked && canWifi,
        enabled = switchEnabled,
        onChange = { on -> vm.toggleWifi(device, on) },
      )
    }
    Spacer(Modifier.height(10.dp))
    Text(wifiHint(device, vm), color = c.inkSoft, fontSize = 12.5.sp, lineHeight = 18.sp)
    Spacer(Modifier.height(2.dp))
    AnchorTextAction(
      text = "Open wireless debugging settings",
      icon = Glyph.ArrowUpRight,
      enabled = vm.actionBusy == null,
      onClick = { openDeveloperSettings(context) },
    )
  }
}

private fun wifiHint(device: Device, vm: AnchorViewModel): String {
  val wiredOk = device.wired?.connected == true
  val wiredUnauth = device.wired?.unauthorized == true
  val pending = vm.pendingWifi
  val canWifi = device.canWireless
  val intentOn = pending ?: (device.wirelessOn || device.wifi.enabled)
  val connecting = canWifi && (pending != null || device.busy != null || (intentOn && !device.wifi.connected))
  return when {
    !canWifi -> "Plug the phone in with a USB cable once to turn on Wi-Fi. If it has never been plugged into your Mac, use “Pair a phone…” in ADB Anchor on the Mac first."
    wiredUnauth || (device.status == "unauthorized" && !device.wifi.connected) -> "Unlock your phone and tap “Allow” on the USB debugging prompt. If you don't see it, unplug the cable and plug it back in."
    connecting -> "Looking for the phone over Wi-Fi. Keep it unlocked, on the same Wi-Fi as your Mac, and make sure wireless debugging is still on."
    device.wifi.connected -> if (wiredOk) {
      "Wi-Fi is on. You can unplug the USB cable now. ADB Anchor watches the link and reconnects by itself if it drops."
    } else {
      "Connected over Wi-Fi${device.ip?.let { " at $it" } ?: ""}. ADB Anchor keeps this link alive and reconnects by itself if it drops."
    }
    wiredOk -> "Wi-Fi is off. Turn it on to keep using the phone after you unplug the cable. The phone and your Mac need to be on the same Wi-Fi."
    device.saved -> "This phone is saved but not connected. Plug it in over USB, or turn on Wi-Fi if wireless debugging is still on."
    else -> "Plug the phone in with its USB cable to connect."
  }
}

@Composable
private fun ActivityBlock(logs: List<LogRow>) {
  val c = LocalAnchorColors.current
  val recent = logs.takeLast(6)
  SectionHeader("Activity") {
    if (recent.isNotEmpty()) {
      Text("Recent", color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
  }
  Spacer(Modifier.height(4.dp))
  if (recent.isEmpty()) {
    Text(
      text = "Nothing yet. Whatever happens with your connection shows up here.",
      color = c.inkSoft,
      fontSize = 13.sp,
      lineHeight = 19.sp,
      modifier = Modifier.padding(top = 6.dp),
    )
    return
  }
  val fmt = remember { DateTimeFormatter.ofPattern("HH:mm") }
  recent.forEachIndexed { i, l ->
    if (i > 0) Hairline()
    val error = l.level == "error"
    val circleBg = when (l.level) {
      "ok" -> c.blueSoft
      "warn" -> c.violetSoft
      "error" -> c.pink
      else -> c.track
    }
    val glyph = when (l.level) {
      "ok" -> Glyph.Check
      "warn", "error" -> Glyph.Alert
      else -> Glyph.Info
    }
    val glyphTint = if (error) PinkInk else c.ink
    val time = Instant.ofEpochMilli(l.t).atZone(ZoneId.systemDefault()).format(fmt)
    Row(Modifier.fillMaxWidth().padding(vertical = 9.dp), verticalAlignment = Alignment.Top) {
      Box(Modifier.size(34.dp).clip(CircleShape).background(circleBg), contentAlignment = Alignment.Center) {
        GlyphIcon(glyph, glyphTint, size = 15.dp)
      }
      Spacer(Modifier.width(10.dp))
      Column(Modifier.weight(1f)) {
        Text(l.text, color = c.ink, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(2.dp))
        Text(
          text = "${levelLabel(l.level)} · $time",
          color = c.muted,
          fontSize = 11.5.sp,
          fontWeight = FontWeight.Medium,
          fontFamily = FontFamily.SansSerif,
          letterSpacing = 0.1.sp,
        )
      }
    }
  }
}

@Composable
private fun LoadingBlock() {
  val c = LocalAnchorColors.current
  Column(
    modifier = Modifier.fillMaxWidth().padding(vertical = 44.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    CircularProgressIndicator(modifier = Modifier.size(26.dp), color = c.accent, strokeWidth = 2.5.dp)
    Spacer(Modifier.height(16.dp))
    Text("Reading your Mac…", color = c.muted, fontSize = 14.sp, fontWeight = FontWeight.Medium)
  }
}

@Composable
private fun UnreachableBlock(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.size(52.dp).clip(CircleShape).background(c.pink), contentAlignment = Alignment.Center) {
      GlyphIcon(Glyph.Alert, PinkInk, size = 24.dp)
    }
    Spacer(Modifier.height(14.dp))
    Text(
      text = "Can't reach your Mac",
      color = c.ink,
      fontSize = 20.sp,
      fontWeight = FontWeight.Bold,
      letterSpacing = (-0.3).sp,
      textAlign = TextAlign.Center,
    )
    Spacer(Modifier.height(8.dp))
    Text(
      text = "Check that your phone and your Mac are on the same Wi-Fi and that ADB Anchor is open on the Mac. It keeps looking on its own, and follows your Mac if its address changed.",
      color = c.inkSoft,
      fontSize = 13.5.sp,
      lineHeight = 20.sp,
      textAlign = TextAlign.Center,
    )
    Spacer(Modifier.height(18.dp))
    AnchorButton(
      text = "Try again",
      modifier = Modifier.fillMaxWidth(),
      loading = vm.refreshing,
      enabled = !vm.refreshing,
      onClick = { vm.refreshNow() },
    )
  }
}

@Composable
private fun UnreachableNote() {
  val c = LocalAnchorColors.current
  Row(
    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(c.pink).padding(horizontal = 12.dp, vertical = 11.dp),
    verticalAlignment = Alignment.Top,
  ) {
    GlyphIcon(Glyph.Alert, PinkInk, size = 16.dp)
    Spacer(Modifier.width(9.dp))
    Column(Modifier.weight(1f)) {
      Text("Can't reach your Mac right now", color = PinkInk, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.height(2.dp))
      Text(
        text = "Showing the last known details. Looking for your Mac on this Wi-Fi — it may have moved to a new address.",
        color = PinkInk,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
      )
    }
  }
}

@Composable
private fun UnlinkDialog(onDismiss: () -> Unit, onConfirm: () -> Unit) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(30.dp)
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.6f) else c.blue.copy(alpha = 0.25f)
  Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp)) {
      Column(
        Modifier
          .fillMaxWidth()
          .shadow(24.dp, shape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
          .clip(shape)
          .background(c.sheet)
          .border(1.dp, c.border, shape)
          .padding(22.dp),
      ) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(c.pink), contentAlignment = Alignment.Center) {
          GlyphIcon(Glyph.Alert, PinkInk, size = 22.dp)
        }
        Spacer(Modifier.height(16.dp))
        Text(
          text = "Forget this Mac?",
          color = c.ink,
          fontSize = 24.sp,
          fontWeight = FontWeight.Bold,
          letterSpacing = (-0.5).sp,
        )
        Spacer(Modifier.height(8.dp))
        Text(
          text = "This phone will forget the Mac, and ADB Anchor on the Mac will forget this phone. To link again, use the address and 6-digit code shown in ADB Anchor on your Mac.",
          color = c.inkSoft,
          fontSize = 14.sp,
          lineHeight = 20.sp,
        )
        Spacer(Modifier.height(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          AnchorButton("Cancel", Modifier.weight(1f), primary = false, onClick = onDismiss)
          AnchorButton("Forget", Modifier.weight(1f), danger = true, onClick = onConfirm)
        }
      }
    }
  }
}

private fun openDeveloperSettings(context: Context) {
  fun tryOpen(intent: Intent): Boolean = try {
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
  } catch (_: Exception) {
    false
  }
  if (!tryOpen(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))) {
    tryOpen(Intent(Settings.ACTION_SETTINGS))
  }
}
