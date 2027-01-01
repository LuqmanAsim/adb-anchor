package local.adbanchor.mobile.ui

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Device
import local.adbanchor.mobile.Link
import local.adbanchor.mobile.MacDetails

private data class PhoneConnection(val title: String, val detail: String, val tone: String)

private fun phoneConnection(d: Device): PhoneConnection {
  val wiredOk = d.wired?.connected == true
  val wifi = d.wifi.connected
  val ip = d.ip?.takeIf { it.isNotBlank() }
  return when {
    wifi && wiredOk -> PhoneConnection("USB + Wi-Fi", ip?.let { "Connected · $it" } ?: "Connected on both links", "ok")
    wifi -> PhoneConnection("Wi-Fi", ip?.let { "Connected · $it" } ?: "Connected wirelessly", "ok")
    wiredOk -> PhoneConnection("USB", "Connected over USB", "ok")
    d.wired?.unauthorized == true -> PhoneConnection("Waiting for Allow", "Tap Allow on the USB debugging prompt", "warn")
    !d.busy.isNullOrBlank() -> PhoneConnection(d.busy.trimEnd('.', '…') + "…", "ADB is working on this phone", "warn")
    d.saved -> PhoneConnection("Not connected", "Saved on your Mac — reconnect USB or Wi-Fi", "idle")
    else -> PhoneConnection("Not connected", "Connect with USB to get started", "idle")
  }
}

private fun formatAdbVersion(raw: String): String {
  val v = raw.replace(Regex("^Android Debug Bridge version\\s*", RegexOption.IGNORE_CASE), "").trim()
  return when {
    v.isEmpty() -> "ADB"
    v.first().isDigit() -> "ADB $v"
    else -> v
  }
}

/** Home stays focused on the phone: linked Mac health, this phone's link, and quick actions. */
@Composable
fun HomeScreen(vm: AnchorViewModel, link: Link) {
  val c = LocalAnchorColors.current
  val state = vm.state
  val mac = state?.mac
  val macName = mac?.name?.takeIf { it.isNotBlank() }
    ?: link.macName.takeIf { it.isNotBlank() }
    ?: "Your Mac"
  val devices = state?.devices.orEmpty()
  val selectedDevice = state?.let { s ->
    s.devices.firstOrNull { it.id == s.selectedId } ?: s.devices.firstOrNull()
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    HomeHeader(link)
    Spacer(Modifier.height(AnchorSpacing.md))

    MacStatusCard(vm, macName, mac)
    Spacer(Modifier.height(AnchorSpacing.md))

    when {
      !vm.reachable -> UnreachableCard(vm, macName)
      state == null -> LoadingCard(macName)
      else -> {
        if (devices.size > 1) {
          PhoneSwitcher(vm, devices, selectedDevice)
          Spacer(Modifier.height(AnchorSpacing.md))
        }
        PhoneStatusCard(vm, selectedDevice)
        val connected = selectedDevice?.let { d ->
          d.wired?.connected == true || d.wifi.connected
        } == true
        if (!connected) {
          Spacer(Modifier.height(AnchorSpacing.md))
          SetupCard(selectedDevice)
        }
        if (state.rules.isNotEmpty()) {
          Spacer(Modifier.height(AnchorSpacing.md))
          RulesCard(vm)
        }
      }
    }

    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }
}

@Composable
private fun HomeHeader(link: Link) {
  val c = LocalAnchorColors.current
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    BrandMark(30.dp)
    Spacer(Modifier.width(AnchorSpacing.sm))
    Column(Modifier.weight(1f)) {
      Text("ADB Anchor", color = c.ink, style = AnchorType.headline)
      Text(
        text = "Phone companion",
        color = c.muted,
        style = AnchorType.caption,
      )
    }
    val chipLabel = link.macName.takeIf { it.isNotBlank() } ?: link.host.takeIf { it.isNotBlank() }
    if (chipLabel != null) {
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(c.glass)
          .border(1.dp, c.border, RoundedCornerShape(50))
          .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        GlyphIcon(Glyph.Mac, c.inkSoft, size = 12.dp)
        Spacer(Modifier.width(5.dp))
        Text(
          text = chipLabel,
          color = c.inkSoft,
          style = AnchorType.caption,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.widthIn(max = 120.dp),
        )
      }
    }
  }
}

@Composable
private fun MacStatusCard(vm: AnchorViewModel, macName: String, mac: MacDetails?) {
  val c = LocalAnchorColors.current
  val online = vm.reachable && vm.state != null
  val (label, tone) = when {
    !vm.reachable -> "Offline" to "danger"
    online -> "Online" to "success"
    else -> "Connecting" to "warn"
  }
  val adbLine = when {
    mac == null && !vm.reachable -> "No reply from your Mac helper"
    mac == null -> "Reading ADB health…"
    mac.adbOk -> "ADB healthy · ${formatAdbVersion(mac.adbVersion)}"
    !mac.adbFound -> "ADB isn't installed on this Mac"
    else -> "ADB needs attention on your Mac"
  }
  val adbTone = when {
    mac == null -> c.muted
    mac.adbOk -> c.success
    else -> c.warn
  }

  GlassCard(elevated = true) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Box(
        Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).background(c.blueSoft),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(Glyph.Mac, c.primary, size = 21.dp)
      }
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Text(
          text = macName,
          color = c.ink,
          style = AnchorType.headline,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(2.dp))
        Text(
          text = if (online) "Linked to this phone" else if (!vm.reachable) "Can't reach this Mac" else "Connecting…",
          color = c.muted,
          style = AnchorType.label,
          fontWeight = FontWeight.Normal,
          maxLines = 1,
        )
      }
      Spacer(Modifier.width(AnchorSpacing.sm))
      StatusPill(label, tone)
    }
    Spacer(Modifier.height(12.dp))
    Hairline()
    Spacer(Modifier.height(12.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(8.dp).clip(CircleShape).background(adbTone))
      Spacer(Modifier.width(AnchorSpacing.sm))
      Text(
        text = adbLine,
        color = if (mac?.adbOk == true) c.inkSoft else adbTone,
        style = AnchorType.body,
        fontWeight = FontWeight.Medium,
        modifier = Modifier.weight(1f),
      )
      if (mac != null && !mac.adbOk && mac.adbError.isNotBlank()) {
        Text(
          text = "Check Mac",
          color = c.warn,
          style = AnchorType.label,
          maxLines = 1,
        )
      }
    }
  }
}

@Composable
private fun PhoneStatusCard(vm: AnchorViewModel, device: Device?) {
  val c = LocalAnchorColors.current
  val connection = device?.let { phoneConnection(it) }
  val busy = vm.actionBusy
  val idle = busy == null
  val tone = connection?.tone ?: "idle"
  val tileBg = when (tone) {
    "ok" -> c.successSoft
    "warn" -> c.warnSoft
    else -> c.surface3
  }
  val tileFg = when (tone) {
    "ok" -> c.success
    "warn" -> c.warn
    else -> c.muted
  }

  GlassCard {
    SectionHeader("This phone") {
      if (device != null && connection != null) {
        StatusPill(connection.title, tone)
      }
    }
    Spacer(Modifier.height(12.dp))

    if (device == null) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(c.surface3),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Phone, c.muted, size = 20.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
          Text("No phone connected", color = c.ink, style = AnchorType.bodyStrong)
          Spacer(Modifier.height(2.dp))
          Text(
            "ADB Anchor on your Mac hasn't seen this phone yet.",
            color = c.inkSoft,
            style = AnchorType.body,
          )
        }
      }
    } else {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(tileBg),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Phone, tileFg, size = 20.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
          Text(
            text = device.name.ifBlank { "This phone" },
            color = c.ink,
            style = AnchorType.bodyStrong,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          Spacer(Modifier.height(2.dp))
          Text(
            text = connection?.detail ?: "Checking connection…",
            color = c.inkSoft,
            style = AnchorType.body,
          )
        }
      }
    }

    Spacer(Modifier.height(AnchorSpacing.md))
    if (device != null) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        AnchorButton(
          text = "Reconnect",
          modifier = Modifier.weight(1f),
          enabled = vm.reachable && idle,
          loading = busy == "reconnect",
          onClick = { vm.reconnect(device) },
        )
        CircleActionButton(
          contentDescription = "Refresh",
          glyph = Glyph.Refresh,
          loading = vm.refreshing,
          enabled = !vm.refreshing,
          onClick = { vm.refreshNow() },
        )
      }
    } else {
      AnchorButton(
        text = "Refresh",
        modifier = Modifier.fillMaxWidth(),
        primary = false,
        loading = vm.refreshing,
        enabled = !vm.refreshing,
        onClick = { vm.refreshNow() },
      )
    }

    if (device != null && device.canWireless) {
      val wifiChecked = vm.pendingWifi ?: (device.wirelessOn || device.wifi.enabled)
      val wifiSwitchable = vm.pendingWifi == null && idle && vm.reachable
      Spacer(Modifier.height(12.dp))
      Hairline()
      Spacer(Modifier.height(12.dp))
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(c.skySoft),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Wifi, c.primary, size = 17.dp)
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
          Text("Wi-Fi ADB", color = c.ink, style = AnchorType.bodyStrong)
          Spacer(Modifier.height(2.dp))
          Text(
            text = when {
              vm.pendingWifi != null -> "Applying change…"
              device.wifi.connected -> device.ip?.let { "Connected · $it" } ?: "Connected wirelessly"
              wifiChecked -> "On · waiting for Wi-Fi connection"
              else -> "Turn off to use USB only"
            },
            color = c.inkSoft,
            style = AnchorType.label,
            fontWeight = FontWeight.Normal,
          )
        }
        Spacer(Modifier.width(AnchorSpacing.sm))
        AnchorSwitch(
          checked = wifiChecked && device.canWireless,
          enabled = wifiSwitchable,
          onChange = { on -> vm.toggleWifi(device, on) },
        )
      }
    }
  }
}

@Composable
private fun PhoneSwitcher(vm: AnchorViewModel, devices: List<Device>, selected: Device?) {
  val c = LocalAnchorColors.current
  Column {
    Text(
      text = "Phones on this Mac",
      color = c.muted,
      style = AnchorType.label,
      modifier = Modifier.padding(start = AnchorSpacing.xs),
    )
    Spacer(Modifier.height(AnchorSpacing.sm))
    Row(
      modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      devices.forEach { d ->
        val active = d.id == selected?.id
        val shape = RoundedCornerShape(12.dp)
        Row(
          modifier = Modifier
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(if (active) c.accentSoft else c.sheet)
            .border(1.dp, if (active) c.accentBorder else c.border, shape)
            .selectable(
              selected = active,
              enabled = vm.actionBusy == null && vm.reachable,
              role = Role.RadioButton,
              onClick = { vm.selectDevice(d.id) },
            )
            .padding(horizontal = 12.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          GlyphIcon(Glyph.Phone, if (active) c.primary else c.muted, size = 16.dp)
          Spacer(Modifier.width(6.dp))
          Text(
            text = d.name.ifBlank { "Android phone" },
            color = if (active) c.ink else c.inkSoft,
            style = AnchorType.label,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
  }
}

@Composable
private fun SetupCard(device: Device?) {
  val c = LocalAnchorColors.current
  val waiting = device?.wired?.unauthorized == true
  val title: String
  val body: String
  val glyph: Glyph
  val tintBg: Color
  val tintFg: Color
  when {
    waiting -> {
      title = "Allow USB debugging"
      body = "Unlock this phone and tap Allow on the prompt, then keep the cable plugged in until ADB connects."
      glyph = Glyph.Alert
      tintBg = c.warnSoft
      tintFg = c.warn
    }
    device == null -> {
      title = "Connect this phone"
      body = "Turn on Developer options and USB debugging, then plug this phone into your Mac with USB. Accept the prompt on this phone."
      glyph = Glyph.Link
      tintBg = c.blueSoft
      tintFg = c.primary
    }
    else -> {
      title = "Reconnect this phone"
      body = "Plug in with USB, or turn on Wi-Fi ADB once the phone is connected. ADB Anchor picks it up automatically."
      glyph = Glyph.Wifi
      tintBg = c.blueSoft
      tintFg = c.primary
    }
  }
  GlassCard {
    Row(verticalAlignment = Alignment.Top) {
      Box(
        Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(tintBg),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(glyph, tintFg, size = 20.dp)
      }
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Text(title, color = c.ink, style = AnchorType.headline)
        Spacer(Modifier.height(4.dp))
        Text(body, color = c.inkSoft, style = AnchorType.body)
      }
    }
  }
}

@Composable
private fun UnreachableCard(vm: AnchorViewModel, macName: String) {
  val c = LocalAnchorColors.current
  GlassCard {
    Row(verticalAlignment = Alignment.Top) {
      Box(
        Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(c.dangerSoft),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(Glyph.Alert, c.danger, size = 20.dp)
      }
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Text("Can't reach $macName", color = c.ink, style = AnchorType.headline)
        Spacer(Modifier.height(4.dp))
        Text(
          "Check that both devices are on the same Wi-Fi and that ADB Anchor is open on your Mac. Looking again automatically.",
          color = c.inkSoft,
          style = AnchorType.body,
        )
      }
    }
    Spacer(Modifier.height(AnchorSpacing.md))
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
private fun LoadingCard(macName: String) {
  val c = LocalAnchorColors.current
  GlassCard {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      CircularProgressIndicator(modifier = Modifier.size(22.dp), color = c.primary, strokeWidth = 2.5.dp)
      Spacer(Modifier.width(12.dp))
      Column(Modifier.weight(1f)) {
        Text("Reading $macName…", color = c.ink, style = AnchorType.bodyStrong)
        Spacer(Modifier.height(2.dp))
        Text("Checking ADB and your phone.", color = c.muted, style = AnchorType.body)
      }
    }
  }
}

@Composable
private fun StatusPill(text: String, tone: String) {
  val c = LocalAnchorColors.current
  val (bg, fg) = when (tone) {
    "success" -> c.successSoft to c.success
    "danger" -> c.dangerSoft to c.danger
    "warn" -> c.warnSoft to c.warn
    else -> c.glassStrong to c.inkSoft
  }
  val shape = RoundedCornerShape(50)
  Row(
    modifier = Modifier
      .clip(shape)
      .background(bg)
      .border(1.dp, fg.copy(alpha = if (c.dark) 0.28f else 0.20f), shape)
      .padding(horizontal = 10.dp, vertical = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box(Modifier.size(6.dp).clip(CircleShape).background(fg))
    Spacer(Modifier.width(6.dp))
    Text(text, color = fg, style = AnchorType.label, maxLines = 1)
  }
}

fun openBatterySettings(context: Context) {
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

fun openDeveloperSettings(context: Context) {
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

@Composable
fun UnlinkDialog(onDismiss: () -> Unit, onConfirm: () -> Unit, macName: String? = null) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(16.dp)
  val label = macName?.takeIf { it.isNotBlank() }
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
          .padding(20.dp),
      ) {
        Box(
          Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(c.dangerSoft),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Alert, c.danger, size = 20.dp)
        }
        Spacer(Modifier.height(AnchorSpacing.md))
        Text(if (label == null) "Forget this Mac?" else "Forget $label?", color = c.ink, style = AnchorType.title)
        Spacer(Modifier.height(AnchorSpacing.sm))
        Text(
          "This phone will forget ${label ?: "the Mac"}, and ADB Anchor on the Mac will forget this phone. To link again, use the address and 6-digit code shown in ADB Anchor on your Mac.",
          color = c.inkSoft,
          style = AnchorType.body,
        )
        Spacer(Modifier.height(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
          AnchorButton("Cancel", Modifier.weight(1f), primary = false, onClick = onDismiss)
          AnchorButton("Forget", Modifier.weight(1f), danger = true, onClick = onConfirm)
        }
      }
    }
  }
}
