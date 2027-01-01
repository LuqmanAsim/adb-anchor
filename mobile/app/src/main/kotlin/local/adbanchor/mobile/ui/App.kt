package local.adbanchor.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Notice
import local.adbanchor.mobile.ThemeMode
import kotlin.math.abs

private enum class MainTab(val label: String, val glyph: Glyph) {
  HOME("Home", Glyph.Home),
  ALERTS("Alerts", Glyph.Bell),
  CLIPBOARD("Clipboard", Glyph.Clipboard),
  SETTINGS("Settings", Glyph.Settings),
}

@Composable
fun AnchorApp(vm: AnchorViewModel) {
  AnchorTheme(themeMode = vm.themeMode) {
    Box(Modifier.fillMaxSize()) {
      AmbientBackground()
      val link = vm.link
      if (link == null) {
        if (vm.autoLinking) AutoLinkSplash() else LinkScreen(vm)
      } else {
        MainShell(vm, link)
      }
      ToastStack(vm)
    }
  }
}

@Composable
private fun MainShell(vm: AnchorViewModel, link: local.adbanchor.mobile.Link) {
  var tabIndex by rememberSaveable { mutableStateOf(0) }
  val reduced = LocalReducedMotion.current
  val c = LocalAnchorColors.current

  BackHandler(enabled = tabIndex != 0) { tabIndex = 0 }

  Box(Modifier.fillMaxSize()) {
    AnimatedContent(
      targetState = tabIndex,
      modifier = Modifier.fillMaxSize(),
      transitionSpec = {
        if (reduced) {
          fadeIn(tween(140)) togetherWith fadeOut(tween(120))
        } else {
          val direction = if (targetState > initialState) 1 else -1
          (fadeIn(tween(180)) +
            slideInHorizontally(tween(280, easing = FastOutSlowInEasing)) { width -> width * direction / 5 } +
            expandVertically(
              animationSpec = tween(280, easing = FastOutSlowInEasing),
              expandFrom = Alignment.Bottom,
              clip = true,
            )) togetherWith
            (fadeOut(tween(140)) +
              slideOutHorizontally(tween(200, easing = FastOutSlowInEasing)) { width -> -width * direction / 7 })
        }
      },
      label = "mainTab",
    ) { index ->
      when (index) {
        0 -> HomeScreen(vm, link)
        1 -> AlertsTab(vm)
        2 -> ClipboardTab(vm)
        else -> SettingsTab(vm)
      }
    }

    BottomNav(
      selected = tabIndex,
      alertCount = vm.alertHistory.size,
      onSelect = { tabIndex = it },
      modifier = Modifier.align(Alignment.BottomCenter),
    )
  }
}

@Composable
private fun BottomNav(
  selected: Int,
  alertCount: Int,
  onSelect: (Int) -> Unit,
  modifier: Modifier = Modifier,
) {
  val c = LocalAnchorColors.current
  val tabs = MainTab.entries
  val shape = RoundedCornerShape(24.dp)
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.5f) else Color(0xFF0F172A).copy(alpha = 0.16f)

  Box(
    modifier
      .fillMaxWidth()
      .navigationBarsPadding()
      .padding(horizontal = AnchorSpacing.md, vertical = AnchorSpacing.sm),
  ) {
    BoxWithConstraints(
      Modifier
        .fillMaxWidth()
        .height(AnchorSpacing.navHeight)
        .shadow(20.dp, shape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
        .clip(shape)
        .background(c.surface2.copy(alpha = 0.94f))
        .background(Brush.verticalGradient(0f to c.sheen, 0.6f to Color.Transparent), shape)
        .border(1.dp, c.border, shape)
        .padding(4.dp),
    ) {
      val itemWidth = maxWidth / tabs.size.toFloat()
      val indicatorOffset by animateDpAsState(
        targetValue = itemWidth * selected,
        animationSpec = spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow),
        label = "tabIndicator",
      )
      Box(
        Modifier
          .offset(x = indicatorOffset)
          .width(itemWidth)
          .fillMaxHeight()
          .clip(RoundedCornerShape(18.dp))
          .background(c.accentSoft)
          .border(1.dp, c.accentBorder, RoundedCornerShape(18.dp)),
      )
      Row(Modifier.fillMaxSize()) {
        tabs.forEachIndexed { index, tab ->
          val active = index == selected
          val tint by animateColorAsState(if (active) c.accent else c.muted, tween(180), label = "tabTint")
          val iconScale by animateFloatAsState(
            targetValue = if (active) 1f else 0.9f,
            animationSpec = spring(dampingRatio = 0.7f, stiffness = Spring.StiffnessMedium),
            label = "tabIconScale",
          )
          Column(
            modifier = Modifier
              .weight(1f)
              .fillMaxHeight()
              .clip(RoundedCornerShape(18.dp))
              .clickable(role = Role.Tab, onClick = { onSelect(index) })
              .semantics {
                contentDescription = tab.label
                this.selected = active
              },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
          ) {
            Crossfade(targetState = active, animationSpec = tween(160), label = "tabIconCrossfade") { isActive ->
              Box {
                GlyphIcon(
                  glyph = tab.glyph,
                  tint = tint,
                  modifier = Modifier
                    .size(22.dp)
                    .graphicsLayer {
                      scaleX = iconScale
                      scaleY = iconScale
                    },
                  size = 22.dp,
                )
                if (index == MainTab.ALERTS.ordinal && alertCount > 0) {
                  Box(
                    Modifier
                      .align(Alignment.TopEnd)
                      .offset(x = 4.dp, y = (-2).dp)
                      .size(8.dp)
                      .clip(CircleShape)
                      .background(c.danger)
                      .border(1.5.dp, c.surface2, CircleShape),
                  )
                }
              }
            }
            Spacer(Modifier.height(3.dp))
            Text(
              text = tab.label,
              color = tint,
              style = AnchorType.caption,
              fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
              maxLines = 1,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun AlertsTab(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  var showHistory by remember { mutableStateOf(false) }
  if (showHistory) {
    AlertsScreen(vm, onClose = { showHistory = false })
    return
  }
  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    Text("Alerts", color = c.ink, style = AnchorType.title)
    Spacer(Modifier.height(AnchorSpacing.sm))
    Text(
      text = "Drops, heals and alerts from your Mac, saved on this phone.",
      color = c.inkSoft,
      style = AnchorType.body,
    )
    Spacer(Modifier.height(AnchorSpacing.lg))

    val count = vm.alertHistory.size
    GlassCard(modifier = Modifier.clickable(role = Role.Button) { showHistory = true }) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(c.warnSoft),
          contentAlignment = Alignment.Center,
        ) {
          GlyphIcon(Glyph.Alert, c.warn, size = 18.dp)
        }
        Spacer(Modifier.width(AnchorSpacing.sm))
        Column(Modifier.weight(1f)) {
          Text("Alert history", color = c.ink, style = AnchorType.headline)
          Text(
            if (count == 0) "No alerts saved yet" else "$count saved · newest first",
            color = c.muted,
            style = AnchorType.label,
            fontWeight = FontWeight.Normal,
          )
        }
        GlyphIcon(Glyph.ArrowUpRight, c.muted, size = 16.dp)
      }
    }
    Spacer(Modifier.height(AnchorSpacing.md))
    QuietHoursCard(vm)
    Spacer(Modifier.height(AnchorSpacing.md))
    NotificationsCard(vm)
    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }
}

@Composable
private fun ClipboardTab(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    Text("Clipboard", color = c.ink, style = AnchorType.title)
    Spacer(Modifier.height(AnchorSpacing.sm))
    Text(
      text = "Copy on one device, paste on the other. Nothing leaves your Wi-Fi.",
      color = c.inkSoft,
      style = AnchorType.body,
    )
    Spacer(Modifier.height(AnchorSpacing.lg))
    ClipboardCard(vm)
    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }
}

@Composable
private fun SettingsTab(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    Text("Settings", color = c.ink, style = AnchorType.title)
    Spacer(Modifier.height(AnchorSpacing.sm))
    Text(
      text = "Linked Macs, permissions and how ADB Anchor looks.",
      color = c.inkSoft,
      style = AnchorType.body,
    )
    Spacer(Modifier.height(AnchorSpacing.lg))

    GlassCard {
      SectionHeader("Appearance")
      Spacer(Modifier.height(AnchorSpacing.xs))
      Text("Choose the theme for this phone app.", color = c.inkSoft, style = AnchorType.body)
      Spacer(Modifier.height(AnchorSpacing.md))
      Row(horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
        ThemeMode.entries.forEach { mode ->
          val active = vm.themeMode == mode
          val shape = RoundedCornerShape(12.dp)
          Box(
            modifier = Modifier
              .weight(1f)
              .height(48.dp)
              .clip(shape)
              .background(if (active) c.primary else c.glassStrong)
              .border(1.dp, if (active) Color.Transparent else c.border, shape)
              .clickable(role = Role.Button) { vm.updateThemeMode(mode) }
              .semantics {
                contentDescription = "${mode.label} theme"
                selected = active
              },
            contentAlignment = Alignment.Center,
          ) {
            Text(
              text = mode.label,
              color = if (active) c.onPrimary else c.ink,
              style = AnchorType.label,
            )
          }
        }
      }
    }

    Spacer(Modifier.height(AnchorSpacing.cardGap))
    GlassCard {
      SectionHeader("Linked Macs")
      Spacer(Modifier.height(AnchorSpacing.sm))
      val links = vm.links
      if (links.isEmpty()) {
        Text("No Macs linked yet.", color = c.muted, style = AnchorType.body)
      } else {
        links.forEach { link ->
          Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = AnchorSpacing.sm),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Box(
              Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft),
              contentAlignment = Alignment.Center,
            ) {
              GlyphIcon(Glyph.Mac, c.accent, size = 18.dp)
            }
            Spacer(Modifier.width(AnchorSpacing.sm))
            Column(Modifier.weight(1f)) {
              Text(
                text = link.macName.ifBlank { link.host },
                color = c.ink,
                style = AnchorType.bodyStrong,
                maxLines = 1,
              )
              Text("${link.host}:${link.port}", color = c.muted, style = AnchorType.caption, maxLines = 1)
            }
            if (link.id == vm.link?.id) {
              Text("Active", color = c.success, style = AnchorType.label)
            }
          }
        }
      }
    }

    Spacer(Modifier.height(AnchorSpacing.cardGap))
    GlassCard {
      SectionHeader("About")
      Spacer(Modifier.height(AnchorSpacing.sm))
      Row(verticalAlignment = Alignment.CenterVertically) {
        BrandMark(36.dp)
        Spacer(Modifier.width(AnchorSpacing.sm))
        Column(Modifier.weight(1f)) {
          Text("ADB Anchor", color = c.ink, style = AnchorType.bodyStrong)
          Text("Phone companion · v2.0", color = c.muted, style = AnchorType.caption)
        }
      }
    }
    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }
}

@Composable
private fun AutoLinkSplash() {
  val c = LocalAnchorColors.current
  Box(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .navigationBarsPadding()
      .padding(horizontal = AnchorSpacing.lg),
    contentAlignment = Alignment.Center,
  ) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
      BrandMark(72.dp)
      Spacer(Modifier.height(AnchorSpacing.lg))
      Text(
        text = "ADB Anchor",
        color = c.inkSoft,
        style = AnchorType.label,
        letterSpacing = 0.2.sp,
      )
      Spacer(Modifier.height(AnchorSpacing.sm))
      Text(
        text = "Linking to your Mac…",
        color = c.ink,
        style = AnchorType.display,
        textAlign = TextAlign.Center,
      )
      Spacer(Modifier.height(AnchorSpacing.lg))
      CircularProgressIndicator(modifier = Modifier.size(26.dp), color = c.accent, strokeWidth = 2.5.dp)
      Spacer(Modifier.height(AnchorSpacing.lg))
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(c.glass)
          .border(1.dp, c.border, RoundedCornerShape(50))
          .padding(horizontal = AnchorSpacing.md, vertical = AnchorSpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        GlyphIcon(Glyph.Lock, c.inkSoft, size = 14.dp)
        Spacer(Modifier.width(AnchorSpacing.sm))
        Text("Both devices need to be on the same Wi-Fi.", color = c.inkSoft, style = AnchorType.label, fontWeight = FontWeight.Normal)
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
      .padding(horizontal = AnchorSpacing.screenGutter),
  ) {
    Spacer(Modifier.height(AnchorSpacing.md))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      BrandMark(32.dp)
      Spacer(Modifier.width(AnchorSpacing.sm))
      Text(
        text = "ADB Anchor",
        color = c.ink,
        style = AnchorType.headline,
        modifier = Modifier.weight(1f),
      )
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(c.glass)
          .border(1.dp, c.border, RoundedCornerShape(50))
          .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        GlyphIcon(Glyph.Lock, c.ink, size = 12.dp)
        Spacer(Modifier.width(6.dp))
        Text("Local Wi-Fi", color = c.ink, style = AnchorType.caption, fontWeight = FontWeight.SemiBold)
      }
    }
    Spacer(Modifier.height(AnchorSpacing.xl))

    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(7.dp).clip(CircleShape).background(c.accent))
      Spacer(Modifier.width(AnchorSpacing.sm))
      Text("Phone pager + remote for your Mac", color = c.inkSoft, style = AnchorType.label, fontWeight = FontWeight.Normal)
    }
    Spacer(Modifier.height(AnchorSpacing.sm))
    Text(
      text = "Stay close to\nyour Mac",
      color = c.ink,
      style = AnchorType.display,
    )
    Spacer(Modifier.height(AnchorSpacing.md))
    Text(
      text = "Link once for drop and heal alerts, uptime stats and remote controls — even when ADB is down. If your Mac's Wi-Fi address changes, this phone finds it again on its own.",
      color = c.inkSoft,
      style = AnchorType.body,
    )
    Spacer(Modifier.height(AnchorSpacing.lg))

    GlassCard(contentPadding = androidx.compose.foundation.layout.PaddingValues(AnchorSpacing.md)) {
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
      Spacer(Modifier.height(AnchorSpacing.md))
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(1.dp).background(c.hairline))
        Text(
          text = "  or enter the details manually  ",
          color = c.muted,
          style = AnchorType.caption,
        )
        Box(Modifier.weight(1f).height(1.dp).background(c.hairline))
      }
      Spacer(Modifier.height(AnchorSpacing.md))
      Text("Mac address", color = c.inkSoft, style = AnchorType.label)
      Spacer(Modifier.height(AnchorSpacing.sm))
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
      Spacer(Modifier.height(AnchorSpacing.md))

      Text("Access code", color = c.inkSoft, style = AnchorType.label)
      Spacer(Modifier.height(AnchorSpacing.sm))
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
        Spacer(Modifier.height(AnchorSpacing.md))
        val shape = RoundedCornerShape(12.dp)
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.dangerSoft)
            .border(1.dp, c.danger.copy(alpha = 0.28f), shape)
            .padding(horizontal = 12.dp, vertical = AnchorSpacing.sm),
          verticalAlignment = Alignment.Top,
        ) {
          GlyphIcon(Glyph.Alert, c.danger, size = 16.dp)
          Spacer(Modifier.width(AnchorSpacing.sm))
          Text(
            err,
            color = c.danger,
            style = AnchorType.body,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
          )
        }
      }

      Spacer(Modifier.height(AnchorSpacing.md))
      AnchorButton(
        text = if (vm.linking) "Linking…" else "Link this phone",
        modifier = Modifier.fillMaxWidth(),
        loading = vm.linking,
        enabled = !vm.linking,
        onClick = submit,
      )
    }

    Spacer(Modifier.height(AnchorSpacing.md))
    Row(Modifier.fillMaxWidth().padding(horizontal = AnchorSpacing.xs), verticalAlignment = Alignment.Top) {
      GlyphIcon(Glyph.Lock, c.muted, size = 14.dp)
      Spacer(Modifier.width(AnchorSpacing.sm))
      Text(
        text = "Both devices need to be on the same Wi-Fi with ADB Anchor open on your Mac. You'll also find the address and code under “Phone app…”. Nothing leaves your local network.",
        color = c.muted,
        style = AnchorType.caption,
        modifier = Modifier.weight(1f),
      )
    }
    Spacer(Modifier.height(AnchorSpacing.xl))
  }
}

/** Up to three stacked glass toasts; newest first, tap or swipe to dismiss. */
@Composable
private fun ToastStack(vm: AnchorViewModel) {
  val visible = vm.notices.takeLast(3).reversed()
  Box(
    modifier = Modifier
      .fillMaxSize()
      .navigationBarsPadding()
      .padding(horizontal = AnchorSpacing.md)
      .padding(bottom = AnchorSpacing.navClearance),
    contentAlignment = Alignment.BottomCenter,
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(AnchorSpacing.sm),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      visible.forEach { notice ->
        key(notice.id) {
          ToastItem(notice = notice, onDismiss = { vm.dismissNotice(notice.id) })
        }
      }
    }
  }
}

@Composable
private fun ToastItem(notice: Notice, onDismiss: () -> Unit) {
  val c = LocalAnchorColors.current
  var visible by remember { mutableStateOf(false) }
  var closing by remember { mutableStateOf(false) }
  var dragX by remember { mutableFloatStateOf(0f) }
  val scope = rememberCoroutineScope()
  val error = notice.kind == "error"
  val accent = if (error) c.danger else c.success
  val shape = RoundedCornerShape(16.dp)
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.5f) else Color(0xFF0F172A).copy(alpha = 0.18f)

  fun close() {
    if (closing) return
    closing = true
    scope.launch {
      visible = false
      delay(190)
      onDismiss()
    }
  }

  LaunchedEffect(notice.id) {
    visible = true
    delay(if (error) 5200 else 3200)
    close()
  }

  AnimatedVisibility(
    visible = visible,
    enter = fadeIn(tween(160)) + slideInVertically(tween(220)) { it / 2 } + scaleIn(tween(200), initialScale = 0.92f),
    exit = fadeOut(tween(160)) + slideOutVertically(tween(180)) { it / 2 } + scaleOut(tween(180), targetScale = 0.94f),
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .graphicsLayer {
          translationX = dragX
          alpha = (1f - abs(dragX) / 320f).coerceIn(0.25f, 1f)
        }
        .shadow(16.dp, shape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
        .clip(shape)
        .background(c.surface2.copy(alpha = 0.96f))
        .background(Brush.verticalGradient(0f to c.sheen, 0.65f to Color.Transparent), shape)
        .border(1.dp, accent.copy(alpha = 0.28f), shape)
        .pointerInput(notice.id) {
          detectHorizontalDragGestures(
            onDragEnd = {
              if (abs(dragX) > 120f) close() else dragX = 0f
            },
            onDragCancel = { dragX = 0f },
            onHorizontalDrag = { change, amount ->
              change.consume()
              dragX += amount
            },
          )
        }
        .clickable(role = Role.Button, onClick = { close() })
        .padding(horizontal = 12.dp, vertical = 12.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Box(
        Modifier.size(30.dp).clip(RoundedCornerShape(10.dp)).background(if (error) c.dangerSoft else c.successSoft),
        contentAlignment = Alignment.Center,
      ) {
        GlyphIcon(if (error) Glyph.Alert else Glyph.Check, accent, size = 16.dp)
      }
      Spacer(Modifier.width(AnchorSpacing.sm))
      Text(
        text = notice.text,
        color = c.ink,
        style = AnchorType.body,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.weight(1f),
      )
    }
  }
}
