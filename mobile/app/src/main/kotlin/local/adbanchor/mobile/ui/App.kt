package local.adbanchor.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Notice

@Composable
fun AnchorApp(vm: AnchorViewModel) {
  AnchorTheme {
    val c = LocalAnchorColors.current
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(c.paper, c.mist)))) {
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
  Column(
    modifier = Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 34.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
  ) {
    BrandMark(54.dp)
    Spacer(Modifier.height(24.dp))
    Text(
      text = "Linking to your Mac…",
      color = c.ink,
      fontFamily = FontFamily.Serif,
      fontSize = 27.sp,
      fontWeight = FontWeight.Medium,
      lineHeight = 32.sp,
    )
    Spacer(Modifier.height(20.dp))
    CircularProgressIndicator(modifier = Modifier.width(22.dp).height(22.dp), color = c.green, strokeWidth = 2.5.dp)
    Spacer(Modifier.height(18.dp))
    Text(
      text = "Both devices need to be on the same Wi-Fi.",
      color = c.muted,
      fontSize = 13.sp,
      lineHeight = 19.sp,
    )
  }
}

@Composable
private fun LinkScreen(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  var addr by rememberSaveable { mutableStateOf("") }
  var code by rememberSaveable { mutableStateOf("") }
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
      .imePadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 26.dp),
  ) {
    Spacer(Modifier.height(42.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
      BrandMark(30.dp)
      Spacer(Modifier.width(10.dp))
      Text("ADB Anchor", color = c.ink, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.2.sp)
    }
    Spacer(Modifier.height(32.dp))
    Text(
      text = "Link to\nyour Mac",
      color = c.ink,
      fontFamily = FontFamily.Serif,
      fontSize = 38.sp,
      lineHeight = 43.sp,
      fontWeight = FontWeight.Medium,
      letterSpacing = (-0.5).sp,
    )
    Spacer(Modifier.height(14.dp))
    Text(
      text = "On your Mac, open ADB Anchor and choose “Phone app…”. Type the Mac address and the 6-digit code shown there. You only do this once.",
      color = c.muted,
      fontSize = 15.sp,
      lineHeight = 22.sp,
    )
    Spacer(Modifier.height(28.dp))

    Text("Mac address", color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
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

    Text("Access code", color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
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
      Spacer(Modifier.height(12.dp))
      Text(err, color = c.red, fontSize = 13.5.sp, lineHeight = 19.sp)
    }

    Spacer(Modifier.height(24.dp))
    AnchorButton(
      text = if (vm.linking) "Linking…" else "Link to Mac",
      modifier = Modifier.fillMaxWidth(),
      loading = vm.linking,
      enabled = !vm.linking,
      onClick = submit,
    )
    Spacer(Modifier.height(18.dp))
    Text(
      text = "Both the phone and the Mac need to be on the same Wi-Fi, with ADB Anchor open on the Mac.",
      color = c.muted,
      fontSize = 12.5.sp,
      lineHeight = 18.sp,
    )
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
        val bg = if (error) c.red else c.ink
        val fg = when {
          error -> if (c.dark) Color(0xFF1B0F0D) else Color.White
          else -> c.paper
        }
        Box(
          Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(bg)
            .padding(horizontal = 16.dp, vertical = 13.dp),
        ) {
          Text(cur.text, color = fg, fontSize = 13.5.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium)
        }
      }
    }
  }
}
