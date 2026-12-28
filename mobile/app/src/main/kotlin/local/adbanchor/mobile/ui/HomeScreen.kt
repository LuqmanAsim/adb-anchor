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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import local.adbanchor.mobile.Device
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Link
import local.adbanchor.mobile.LogRow
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private fun dots(s: String) = s.trimEnd('.', '…') + "…"

@Composable
fun HomeScreen(vm: AnchorViewModel, link: Link) {
  val c = LocalAnchorColors.current
  val lifecycleOwner = LocalLifecycleOwner.current
  LaunchedEffect(link.host, link.port, link.token) {
    lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
      while (isActive) {
        vm.refreshOnce()
        delay(2000)
      }
    }
  }
  var confirmUnlink by remember { mutableStateOf(false) }
  val context = LocalContext.current

  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .navigationBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 22.dp),
  ) {
    Spacer(Modifier.height(12.dp))
    HeaderRow(vm)
    Spacer(Modifier.height(22.dp))

    if (!vm.reachable && vm.state != null) {
      UnreachableNote()
      Spacer(Modifier.height(18.dp))
    }

    val state = vm.state
    val device = state?.let { d -> d.devices.firstOrNull { it.id == d.selectedId } ?: d.devices.firstOrNull() }
    when {
      state == null -> LoadingBlock()
      device == null -> NoPhonesBlock()
      else -> {
        if (state.devices.size > 1) {
          DeviceSwitcher(state.devices, device.id, vm)
          Spacer(Modifier.height(15.dp))
        }
        DeviceHeading(device)
        Spacer(Modifier.height(22.dp))
        LinkCard(device, vm)
        Spacer(Modifier.height(13.dp))
        HintText(device, vm)
        Spacer(Modifier.height(20.dp))
        ActionRow(device, vm)
        Box(Modifier.fillMaxWidth().padding(top = 4.dp), contentAlignment = Alignment.Center) {
          AnchorTextAction(
            text = "Open wireless debugging settings",
            enabled = vm.actionBusy == null,
            onClick = { openDeveloperSettings(context) },
          )
        }
        Spacer(Modifier.height(24.dp))
        ActivityBlock(state.logs)
        Spacer(Modifier.height(24.dp))
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
          AnchorTextAction(
            text = "Unlink this phone",
            color = c.muted,
            enabled = vm.actionBusy != "unlink",
            onClick = { confirmUnlink = true },
          )
        }
        Spacer(Modifier.height(26.dp))
      }
    }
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

@Composable
private fun HeaderRow(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val connected = vm.reachable && vm.state != null
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    BrandMark(28.dp)
    Spacer(Modifier.width(9.dp))
    Text(
      text = "ADB Anchor",
      color = c.ink,
      fontSize = 15.sp,
      fontWeight = FontWeight.SemiBold,
      letterSpacing = 0.2.sp,
      modifier = Modifier.weight(1f),
    )
    val bg = when {
      !vm.reachable -> c.amberSoft
      connected -> c.greenSoft
      else -> c.track
    }
    val fg = when {
      !vm.reachable -> c.amber
      connected -> c.green
      else -> c.muted
    }
    val label = when {
      !vm.reachable -> "Can't reach Mac"
      connected -> "Linked"
      else -> "Connecting…"
    }
    Row(
      modifier = Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 10.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Box(Modifier.size(6.dp).clip(CircleShape).background(fg))
      Spacer(Modifier.width(6.dp))
      Text(label, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
  }
}

@Composable
private fun UnreachableNote() {
  val c = LocalAnchorColors.current
  Box(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(c.amberSoft).padding(horizontal = 14.dp, vertical = 11.dp),
  ) {
    Text(
      text = "Can't reach your Mac right now. Retrying every couple of seconds — check that you're still on the same Wi-Fi and that ADB Anchor is open on the Mac.",
      color = c.ink,
      fontSize = 13.sp,
      lineHeight = 19.sp,
    )
  }
}

@Composable
private fun LoadingBlock() {
  val c = LocalAnchorColors.current
  Column(
    modifier = Modifier.fillMaxWidth().padding(top = 96.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    CircularProgressIndicator(modifier = Modifier.size(24.dp), color = c.green, strokeWidth = 2.5.dp)
    Spacer(Modifier.height(18.dp))
    Text("Reading your connection…", color = c.muted, fontSize = 14.sp)
  }
}

@Composable
private fun NoPhonesBlock() {
  val c = LocalAnchorColors.current
  Column(Modifier.fillMaxWidth().padding(top = 56.dp)) {
    Text(
      text = "No phones yet",
      color = c.ink,
      fontFamily = FontFamily.Serif,
      fontSize = 32.sp,
      lineHeight = 37.sp,
      fontWeight = FontWeight.Medium,
    )
    Spacer(Modifier.height(12.dp))
    Text(
      text = "Plug your phone into your Mac with its USB cable and it will show up here. This screen refreshes by itself, so you can leave it open.",
      color = c.muted,
      fontSize = 15.sp,
      lineHeight = 22.sp,
    )
  }
}

@Composable
private fun DeviceSwitcher(devices: List<Device>, selectedId: String, vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  Row(
    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    devices.forEach { d ->
      val sel = d.id == selectedId
      val shape = RoundedCornerShape(50)
      Box(
        Modifier
          .clip(shape)
          .background(if (sel) c.ink else c.surface)
          .border(1.dp, if (sel) c.ink else c.hairline, shape)
          .clickable(enabled = vm.actionBusy == null) { vm.selectDevice(d.id) }
          .padding(horizontal = 14.dp, vertical = 8.dp),
      ) {
        Text(d.name, color = if (sel) c.paper else c.ink, fontSize = 13.sp, fontWeight = FontWeight.Medium)
      }
    }
  }
}

@Composable
private fun DeviceHeading(device: Device) {
  val c = LocalAnchorColors.current
  Text(
    text = device.name,
    color = c.ink,
    fontFamily = FontFamily.Serif,
    fontSize = 36.sp,
    lineHeight = 40.sp,
    fontWeight = FontWeight.Medium,
    letterSpacing = (-0.4).sp,
  )
  Spacer(Modifier.height(6.dp))
  val parts = buildList {
    if (device.android.isNotBlank()) add("Android ${device.android}")
    val maker = device.brand.ifBlank { device.model }
    if (maker.isNotBlank()) add(maker)
  }
  Text(parts.joinToString(" · ").ifBlank { "Android phone" }, color = c.muted, fontSize = 14.sp)

  val b = device.battery
  if (b != null) {
    Spacer(Modifier.height(15.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
      val level = b.level.coerceIn(0, 100)
      val low = level <= 15 && !b.charging
      val fill = when {
        low -> c.red
        b.charging -> c.green
        else -> c.ink
      }
      Box(Modifier.width(112.dp).height(6.dp).clip(RoundedCornerShape(50)).background(c.hairline)) {
        Box(Modifier.fillMaxWidth(level / 100f).height(6.dp).clip(RoundedCornerShape(50)).background(fill))
      }
      Spacer(Modifier.width(10.dp))
      val state = b.statusText
        .takeIf { it.isNotBlank() && it != "Unknown" }
        ?.let { ", " + it.replaceFirstChar { ch -> ch.lowercase() } }
        ?: ""
      Text("$level%$state", color = c.muted, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
  }
}

@Composable
private fun LinkCard(device: Device, vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val wired = device.wired
  val wiredOk = wired?.connected == true
  val wiredUnauth = wired?.unauthorized == true

  val pending = vm.pendingWifi
  val wifiConnected = device.wifi.connected
  val canWifi = device.kind != "emulator" && device.canWireless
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

  val wiredRail = when {
    wiredOk -> c.green
    wired != null -> c.amber
    else -> c.hairline
  }
  val wifiRail = when {
    !canWifi -> c.hairline
    connecting -> c.amber
    wifiConnected -> c.green
    else -> c.hairline
  }
  val wiredText = when {
    wiredOk -> "Connected"
    wiredUnauth -> "Waiting for you to tap Allow"
    wired?.state == "offline" -> "Offline"
    wired != null -> "Connecting…"
    else -> "Not plugged in"
  }
  val wiredTextColor = when {
    wiredOk -> c.ink
    wired != null -> c.amber
    else -> c.muted
  }
  val wifiText = when {
    !canWifi -> "Plug in USB to set up"
    pending != null -> if (pending) "Turning on…" else "Turning off…"
    busy != null -> dots(busy)
    connecting -> "Connecting…"
    wifiConnected -> "Connected"
    else -> "Off"
  }
  val wifiTextColor = when {
    connecting -> c.amber
    wifiConnected && canWifi -> c.ink
    else -> c.muted
  }
  val switchEnabled = canWifi && pending == null && vm.actionBusy == null

  Column(
    modifier = Modifier
      .fillMaxWidth()
      .clip(RoundedCornerShape(24.dp))
      .background(c.surface)
      .border(1.dp, c.hairline, RoundedCornerShape(24.dp))
      .padding(horizontal = 18.dp, vertical = 3.dp),
  ) {
    LaneRow(title = "Wired connection", value = wiredText, valueColor = wiredTextColor, railColor = wiredRail)
    Hairline()
    LaneRow(title = "Wi-Fi connection", value = wifiText, valueColor = wifiTextColor, railColor = wifiRail) {
      AnchorSwitch(
        checked = checked && canWifi,
        enabled = switchEnabled,
        onChange = { on -> vm.toggleWifi(device, on) },
      )
    }
  }
}

@Composable
private fun LaneRow(
  title: String,
  value: String,
  valueColor: Color,
  railColor: Color,
  trailing: (@Composable () -> Unit)? = null,
) {
  val c = LocalAnchorColors.current
  Row(Modifier.fillMaxWidth().padding(vertical = 15.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.width(20.dp).height(4.dp).clip(RoundedCornerShape(50)).background(railColor))
    Spacer(Modifier.width(13.dp))
    Column(Modifier.weight(1f)) {
      Text(title, color = c.muted, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.1.sp)
      Spacer(Modifier.height(2.dp))
      Text(value, color = valueColor, fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp)
    }
    if (trailing != null) {
      Spacer(Modifier.width(12.dp))
      trailing()
    }
  }
}

@Composable
private fun HintText(device: Device, vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val wiredOk = device.wired?.connected == true
  val wiredUnauth = device.wired?.unauthorized == true
  val pending = vm.pendingWifi
  val canWifi = device.canWireless
  val intentOn = pending ?: (device.wirelessOn || device.wifi.enabled)
  val connecting = canWifi && (pending != null || device.busy != null || (intentOn && !device.wifi.connected))
  val hint = when {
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
  Text(hint, color = c.muted, fontSize = 13.sp, lineHeight = 19.sp, modifier = Modifier.padding(horizontal = 4.dp))
}

@Composable
private fun ActionRow(device: Device, vm: AnchorViewModel) {
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    val idle = vm.actionBusy == null
    AnchorButton(
      text = "Reconnect",
      modifier = Modifier.weight(1f),
      enabled = idle,
      loading = vm.actionBusy == "reconnect",
      onClick = { vm.reconnect(device) },
    )
    AnchorButton(
      text = "Restart ADB",
      modifier = Modifier.weight(1f),
      primary = false,
      enabled = idle,
      loading = vm.actionBusy == "restart",
      onClick = { vm.restartAdb() },
    )
  }
}

@Composable
private fun ActivityBlock(logs: List<LogRow>) {
  val c = LocalAnchorColors.current
  Text("Activity", color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
  Spacer(Modifier.height(4.dp))
  if (logs.isEmpty()) {
    Text(
      text = "Nothing yet. Whatever happens with your connection shows up here.",
      color = c.muted,
      fontSize = 13.sp,
      lineHeight = 19.sp,
      modifier = Modifier.padding(top = 6.dp),
    )
    return
  }
  val fmt = remember { DateTimeFormatter.ofPattern("HH:mm") }
  logs.takeLast(7).forEachIndexed { i, l ->
    if (i > 0) Hairline()
    val dotColor = when (l.level) {
      "ok" -> c.green
      "warn" -> c.amber
      "error" -> c.red
      else -> c.muted
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 9.dp), verticalAlignment = Alignment.Top) {
      Text(
        text = Instant.ofEpochMilli(l.t).atZone(ZoneId.systemDefault()).format(fmt),
        color = c.muted,
        fontSize = 11.5.sp,
        fontFamily = FontFamily.Monospace,
        modifier = Modifier.width(38.dp).padding(top = 2.dp),
      )
      Box(Modifier.padding(top = 6.dp).size(6.dp).clip(CircleShape).background(dotColor))
      Spacer(Modifier.width(9.dp))
      Text(
        text = l.text,
        color = if (l.level == "error") c.red else c.ink,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        modifier = Modifier.weight(1f),
      )
    }
  }
}

@Composable
private fun UnlinkDialog(onDismiss: () -> Unit, onConfirm: () -> Unit) {
  val c = LocalAnchorColors.current
  Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 26.dp)) {
      Column(
        Modifier
          .fillMaxWidth()
          .clip(RoundedCornerShape(24.dp))
          .background(c.surface)
          .border(1.dp, c.hairline, RoundedCornerShape(24.dp))
          .padding(22.dp),
      ) {
        Text(
          text = "Unlink this phone?",
          color = c.ink,
          fontFamily = FontFamily.Serif,
          fontSize = 25.sp,
          fontWeight = FontWeight.Medium,
        )
        Spacer(Modifier.height(10.dp))
        Text(
          text = "ADB Anchor on your Mac will forget this phone. To use it again, link it with the address and 6-digit code shown in ADB Anchor on your Mac.",
          color = c.muted,
          fontSize = 14.sp,
          lineHeight = 20.sp,
        )
        Spacer(Modifier.height(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          AnchorButton("Cancel", Modifier.weight(1f), primary = false, onClick = onDismiss)
          AnchorButton("Unlink", Modifier.weight(1f), danger = true, onClick = onConfirm)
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
