package local.adbanchor.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Device
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

private fun clockLabel(ts: Long): String =
  Instant.ofEpochMilli(ts).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))

private fun alertPreview(body: String): String {
  val clean = body.replace(Regex("\\s+"), " ").trim()
  return if (clean.length > 140) clean.take(139) + "…" else clean
}

/** The phone home control deck: volume, brightness, quick phone actions, clipboard peek and recent alerts. */
@Composable
fun ControlDeck(vm: AnchorViewModel, device: Device?) {
  val c = LocalAnchorColors.current
  val state = vm.state
  val controls = state?.controls
  val idle = vm.actionBusy == null

  var volume by remember { mutableStateOf(controls?.volume ?: 50) }
  var brightness by remember { mutableStateOf(controls?.brightness ?: 50) }
  var draggingVolume by remember { mutableStateOf(false) }
  var draggingBrightness by remember { mutableStateOf(false) }
  val remoteVolume = controls?.volume
  val remoteBrightness = controls?.brightness
  LaunchedEffect(remoteVolume) {
    if (!draggingVolume && remoteVolume != null) volume = remoteVolume
  }
  LaunchedEffect(remoteBrightness) {
    if (!draggingBrightness && remoteBrightness != null) brightness = remoteBrightness
  }

  var peekClipboard by remember { mutableStateOf(false) }
  val clipboard = state?.clipboard
  val currentClip = clipboard?.current
  val wifiChecked = vm.pendingWifi ?: (device?.wirelessOn == true || device?.wifi?.enabled == true)
  val wifiSwitchable = device != null && device.canWireless && vm.pendingWifi == null && idle

  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = PaddingValues(18.dp),
  ) {
    SectionHeader("Control deck") {
      val dotColor = if (device != null) c.accent else c.muted
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(7.dp).height(7.dp).clip(CircleShape).background(dotColor))
        Spacer(Modifier.width(6.dp))
        Text(
          text = device?.name ?: "No phone selected",
          color = c.inkSoft,
          fontSize = 12.sp,
          fontWeight = FontWeight.Medium,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
    Spacer(Modifier.height(12.dp))

    // Volume slider + mute.
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text("Volume", color = c.inkSoft, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
      Text("${volume}%", color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.width(8.dp))
      AnchorTextAction(
        text = if (volume == 0) "Unmute" else "Mute",
        color = c.accent,
        enabled = device != null && idle,
        onClick = { if (device != null) vm.toggleMute(device) },
      )
    }
    Slider(
      value = volume.toFloat(),
      onValueChange = {
        draggingVolume = true
        volume = it.roundToInt().coerceIn(0, 100)
      },
      onValueChangeFinished = {
        draggingVolume = false
        if (device != null) vm.setVolume(device, volume)
      },
      valueRange = 0f..100f,
      enabled = device != null,
      colors = SliderDefaults.colors(
        thumbColor = c.accent,
        activeTrackColor = c.accent,
        inactiveTrackColor = c.track,
      ),
      modifier = Modifier.fillMaxWidth(),
    )

    Spacer(Modifier.height(4.dp))

    // Brightness slider.
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text("Brightness", color = c.inkSoft, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
      Text("${brightness}%", color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.width(8.dp))
      // Keeps the header row aligned with the volume row above.
      Box(Modifier.width(52.dp))
    }
    Slider(
      value = brightness.toFloat(),
      onValueChange = {
        draggingBrightness = true
        brightness = it.roundToInt().coerceIn(0, 100)
      },
      onValueChangeFinished = {
        draggingBrightness = false
        if (device != null) vm.setBrightness(device, brightness)
      },
      valueRange = 0f..100f,
      enabled = device != null,
      colors = SliderDefaults.colors(
        thumbColor = c.accent,
        activeTrackColor = c.accent,
        inactiveTrackColor = c.track,
      ),
      modifier = Modifier.fillMaxWidth(),
    )

    Spacer(Modifier.height(10.dp))

    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      GlassPillButton(
        text = "Screenshot",
        glyph = Glyph.Camera,
        modifier = Modifier.weight(1f),
        enabled = idle && device != null,
        loading = vm.actionBusy == "screenshot",
        onClick = { if (device != null) vm.takeScreenshot(device) },
      )
      GlassPillButton(
        text = "Reconnect",
        glyph = Glyph.Link,
        modifier = Modifier.weight(1f),
        enabled = idle && device != null,
        loading = vm.actionBusy == "reconnect",
        onClick = { if (device != null) vm.reconnect(device) },
      )
    }
    Spacer(Modifier.height(8.dp))
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      GlassPillButton(
        text = "Restart ADB",
        glyph = Glyph.Bolt,
        modifier = Modifier.weight(1f),
        enabled = idle,
        loading = vm.actionBusy == "restart",
        onClick = { vm.restartAdb() },
      )
      GlassPillButton(
        text = "Clipboard peek",
        glyph = Glyph.Clipboard,
        modifier = Modifier.weight(1f),
        enabled = true,
        onClick = { peekClipboard = !peekClipboard },
      )
    }

    Spacer(Modifier.height(10.dp))
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .clip(RoundedCornerShape(18.dp))
        .background(c.glassStrong)
        .border(1.dp, c.hairline, RoundedCornerShape(18.dp))
        .padding(horizontal = 13.dp, vertical = 9.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(Modifier.weight(1f)) {
        Text("Wi-Fi", color = c.ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(
          text = when {
            device == null -> "No phone connected"
            !device.canWireless -> "Plug in USB once to set up"
            device.wifi.connected -> "Connected${device.ip?.let { " · $it" } ?: ""}"
            wifiChecked -> "Turning on…"
            else -> "Off"
          },
          color = c.inkSoft,
          fontSize = 12.sp,
        )
      }
      AnchorSwitch(
        checked = wifiChecked && device?.canWireless == true,
        enabled = wifiSwitchable,
        onChange = { on -> if (device != null) vm.toggleWifi(device, on) },
      )
    }

    if (peekClipboard) {
      Spacer(Modifier.height(10.dp))
      val shape = RoundedCornerShape(16.dp)
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .clip(shape)
          .background(c.glassStrong)
          .border(1.dp, c.hairline, shape)
          .padding(horizontal = 13.dp, vertical = 11.dp),
      ) {
        Text("Clipboard on your Mac", color = c.inkSoft, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(4.dp))
        when {
          clipboard == null || !clipboard.enabled ->
            Text("Clipboard sync is off. Turn it on in ADB Anchor on your Mac.", color = c.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
          currentClip == null ->
            Text("Nothing on the clipboard yet.", color = c.muted, fontSize = 12.5.sp)
          currentClip.isImage ->
            Text("Latest clip is an image · open the Clipboard card below to copy it.", color = c.ink, fontSize = 13.sp, lineHeight = 18.sp)
          else ->
            Text(
              text = currentClip.text.replace(Regex("\\s+"), " ").trim().ifBlank { "(empty)" }.take(220),
              color = c.ink,
              fontSize = 13.sp,
              lineHeight = 18.sp,
              maxLines = 4,
              overflow = TextOverflow.Ellipsis,
            )
        }
      }
    }

    val alerts = state?.alerts?.takeLast(5)?.reversed().orEmpty()
    Spacer(Modifier.height(14.dp))
    Text("Last 5 alerts", color = c.inkSoft, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(6.dp))
    if (alerts.isEmpty()) {
      Text(
        text = "No alerts yet. Drops, heals and connection changes show up here.",
        color = c.muted,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
      )
    } else {
      Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        alerts.forEach { alert ->
          val tone = when (alert.kind) {
            "drop", "fail" -> c.pink
            "healed" -> c.violetSoft
            else -> c.blueSoft
          }
          val shape = RoundedCornerShape(16.dp)
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .clip(shape)
              .background(tone)
              .padding(horizontal = 11.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Top,
          ) {
            Column(Modifier.weight(1f)) {
              Text(
                text = alert.title.ifBlank { alert.kind.replaceFirstChar { it.uppercase() } },
                color = c.ink,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
              if (alert.body.isNotBlank()) {
                Text(
                  text = alertPreview(alert.body),
                  color = c.inkSoft,
                  fontSize = 12.sp,
                  lineHeight = 16.sp,
                  maxLines = 2,
                  overflow = TextOverflow.Ellipsis,
                )
              }
            }
            Spacer(Modifier.width(8.dp))
            Text(
              text = runCatching { clockLabel(alert.ts) }.getOrDefault(""),
              color = c.muted,
              fontSize = 11.sp,
              fontWeight = FontWeight.Medium,
            )
          }
        }
      }
    }
  }
}
