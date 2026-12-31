package local.adbanchor.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Notice

@Composable
fun AnchorApp(vm: AnchorViewModel) {
  AnchorTheme {
    Box(Modifier.fillMaxSize()) {
      ZenBackground()
      val link = vm.link
      if (link == null) {
        if (vm.autoLinking) AutoLinkSplash() else LinkScreen(vm)
      } else {
        HomeScreen(vm, link)
      }
      NoticeHost(vm)
    }
  }
}

@Composable
private fun AutoLinkSplash() {
  val c = LocalAnchorColors.current
  Box(
    modifier = Modifier.fillMaxSize().systemBarsPadding().navigationBarsPadding().padding(horizontal = 30.dp),
    contentAlignment = Alignment.Center,
  ) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
      BrandMark(78.dp)
      Spacer(Modifier.height(26.dp))
      Text(
        text = "ADB Anchor",
        color = c.inkSoft,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.2.sp,
      )
      Spacer(Modifier.height(9.dp))
      Text(
        text = "Linking to your Mac…",
        color = c.ink,
        fontSize = 30.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.7).sp,
        lineHeight = 36.sp,
        textAlign = TextAlign.Center,
      )
      Spacer(Modifier.height(24.dp))
      CircularProgressIndicator(modifier = Modifier.width(26.dp).height(26.dp), color = c.accent, strokeWidth = 2.5.dp)
      Spacer(Modifier.height(24.dp))
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(c.glass)
          .border(1.dp, c.border, RoundedCornerShape(50))
          .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        GlyphIcon(Glyph.Lock, c.inkSoft, size = 13.dp)
        Spacer(Modifier.width(7.dp))
        Text("Both devices need to be on the same Wi-Fi.", color = c.inkSoft, fontSize = 12.5.sp, lineHeight = 17.sp)
      }
    }
  }
}

@Composable
private fun LinkScreen(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  var showScanner by rememberSaveable { mutableStateOf(false) }
  var addr by rememberSaveable { mutableStateOf("") }
  var code by rememberSaveable { mutableStateOf("") }
  if (showScanner) {
    QrScanScreen(vm, onClose = { showScanner = false })
    return
  }
  val addrFocus = remember { FocusRequester() }
  val codeFocus = remember { FocusRequester() }
  val focus = LocalFocusManager.current

  val submit = {
    focus.clearFocus()
    vm.linkWithCode(addr, code)
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .navigationBarsPadding()
      .imePadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 24.dp),
  ) {
    Spacer(Modifier.height(14.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      BrandMark(32.dp)
      Spacer(Modifier.width(10.dp))
      Text(
        text = "ADB Anchor",
        color = c.ink,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.2).sp,
        modifier = Modifier.weight(1f),
      )
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(c.glass)
          .border(1.dp, c.border, RoundedCornerShape(50))
          .padding(horizontal = 11.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        GlyphIcon(Glyph.Lock, c.ink, size = 12.dp)
        Spacer(Modifier.width(6.dp))
        Text("Local Wi-Fi", color = c.ink, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
      }
    }
    Spacer(Modifier.height(42.dp))

    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.width(7.dp).height(7.dp).clip(RoundedCornerShape(50)).background(c.accent))
      Spacer(Modifier.width(8.dp))
      Text("Phone pager + remote for your Mac", color = c.inkSoft, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
    Spacer(Modifier.height(12.dp))
    Text(
      text = "Stay close to\nyour Mac",
      color = c.ink,
      fontSize = 40.sp,
      lineHeight = 44.sp,
      fontWeight = FontWeight.Bold,
      letterSpacing = (-1.2).sp,
    )
    Spacer(Modifier.height(14.dp))
    Text(
      text = "Link once for drop and heal alerts, uptime stats and remote controls — even when ADB is down. If your Mac's Wi-Fi address changes, this phone finds it again on its own.",
      color = c.inkSoft,
      fontSize = 15.sp,
      lineHeight = 22.sp,
    )
    Spacer(Modifier.height(28.dp))

    GlassCard(
      shape = RoundedCornerShape(28.dp),
      contentPadding = PaddingValues(18.dp),
    ) {
      GlassPillButton(
        text = "Scan QR code",
        glyph = Glyph.Camera,
        modifier = Modifier.fillMaxWidth(),
        enabled = !vm.linking,
        onClick = {
          focus.clearFocus()
          vm.clearLinkError()
          showScanner = true
        },
      )
      Spacer(Modifier.height(14.dp))
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(1.dp).background(c.hairline))
        Text(
          text = "  or enter the details manually  ",
          color = c.muted,
          fontSize = 12.sp,
          fontWeight = FontWeight.Medium,
        )
        Box(Modifier.weight(1f).height(1.dp).background(c.hairline))
      }
      Spacer(Modifier.height(16.dp))
      Text("Mac address", color = c.inkSoft, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.height(7.dp))
      AnchorField(
        value = addr,
        onChange = { addr = it; vm.clearLinkError() },
        placeholder = "192.168.1.13:47824",
        modifier = Modifier.fillMaxWidth(),
        error = vm.linkError != null,
        enabled = !vm.linking,
        keyboardType = KeyboardType.Uri,
        imeAction = ImeAction.Next,
        maxLength = 64,
        focusRequester = addrFocus,
        onIme = { codeFocus.requestFocus() },
      )
      Spacer(Modifier.height(16.dp))

      Text("Access code", color = c.inkSoft, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
      Spacer(Modifier.height(7.dp))
      AnchorField(
        value = code,
        onChange = { code = it.filter { ch -> ch.isDigit() }.take(6); vm.clearLinkError() },
        placeholder = "6-digit code",
        modifier = Modifier.fillMaxWidth(),
        error = vm.linkError != null,
        enabled = !vm.linking,
        keyboardType = KeyboardType.NumberPassword,
        imeAction = ImeAction.Done,
        maxLength = 6,
        letterSpacing = 3.sp,
        focusRequester = codeFocus,
        onIme = { submit() },
      )

      val err = vm.linkError
      if (err != null) {
        Spacer(Modifier.height(13.dp))
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(c.pink)
            .padding(horizontal = 12.dp, vertical = 11.dp),
          verticalAlignment = Alignment.Top,
        ) {
          GlyphIcon(Glyph.Alert, PinkInk, size = 16.dp)
          Spacer(Modifier.width(9.dp))
          Text(err, color = PinkInk, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        }
      }

      Spacer(Modifier.height(20.dp))
      AnchorButton(
        text = if (vm.linking) "Linking…" else "Link this phone",
        modifier = Modifier.fillMaxWidth(),
        loading = vm.linking,
        enabled = !vm.linking,
        onClick = submit,
      )
    }

    Spacer(Modifier.height(18.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.Top) {
      GlyphIcon(Glyph.Lock, c.muted, size = 14.dp)
      Spacer(Modifier.width(8.dp))
      Text(
        text = "Both devices need to be on the same Wi-Fi with ADB Anchor open on your Mac. You'll also find the address and code under “Phone app…”. Nothing leaves your local network.",
        color = c.muted,
        fontSize = 12.5.sp,
        lineHeight = 18.sp,
        modifier = Modifier.weight(1f),
      )
    }
    Spacer(Modifier.height(30.dp))
  }
}

/** A small pill at the bottom of the screen for action results. */
@Composable
private fun NoticeHost(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val n = vm.notice
  var shown by remember { mutableStateOf<Notice?>(null) }
  LaunchedEffect(n?.id) {
    if (n != null) {
      shown = n
      delay(if (n.kind == "error") 5200 else 3200)
      vm.consumeNotice(n.id)
    }
  }
  Box(
    modifier = Modifier.fillMaxSize().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 14.dp),
    contentAlignment = Alignment.BottomCenter,
  ) {
    AnimatedVisibility(
      visible = n != null,
      enter = fadeIn(tween(160)) + slideInVertically(tween(200)) { it / 2 },
      exit = fadeOut(tween(220)) + slideOutVertically(tween(200)) { it / 2 },
    ) {
      val cur = shown
      if (cur != null) {
        val error = cur.kind == "error"
        val bg = if (error) c.pink else c.primary
        val fg = if (error) PinkInk else c.onPrimary
        val shape = RoundedCornerShape(20.dp)
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .shadow(12.dp, shape, clip = false, ambientColor = c.blue.copy(alpha = 0.2f), spotColor = c.blue.copy(alpha = 0.2f))
            .clip(shape)
            .background(bg)
            .padding(horizontal = 15.dp, vertical = 13.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          GlyphIcon(if (error) Glyph.Alert else Glyph.Check, fg, size = 16.dp)
          Spacer(Modifier.width(10.dp))
          Text(cur.text, color = fg, fontSize = 13.5.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        }
      }
    }
  }
}
