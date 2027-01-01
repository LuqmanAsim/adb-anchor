package local.adbanchor.mobile.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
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
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.Link
import local.adbanchor.mobile.Notice
import local.adbanchor.mobile.ThemeMode
import kotlin.math.abs
import kotlin.math.sqrt

private enum class MainTab(val label: String, val glyph: Glyph) {
  HOME("Home", Glyph.Home),
  ALERTS("Alerts", Glyph.Bell),
  CLIPBOARD("Clipboard", Glyph.Clipboard),
  SETTINGS("Settings", Glyph.Settings),
}

private data class ThemeWipeRequest(val id: Long, val mode: ThemeMode, val origin: Offset)

private fun Context.findActivity(): android.app.Activity? {
  var current: Context = this
  while (current is android.content.ContextWrapper) {
    if (current is android.app.Activity) return current
    current = current.baseContext
  }
  return current as? android.app.Activity
}

@Composable
fun AnchorApp(vm: AnchorViewModel) {
  var wipe by remember { mutableStateOf<ThemeWipeRequest?>(null) }
  var wipeSeq by remember { mutableStateOf(0L) }
  AnchorTheme(themeMode = vm.themeMode) {
    val reduced = LocalReducedMotion.current
    val dark = LocalAnchorColors.current.dark
    val context = LocalContext.current
    SideEffect {
      val window = context.findActivity()?.window ?: return@SideEffect
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.isAppearanceLightStatusBars = !dark
      controller.isAppearanceLightNavigationBars = !dark
    }
    Box(Modifier.fillMaxSize()) {
      AmbientBackground()
      val link = vm.link
      if (link == null) {
        if (vm.autoLinking) AutoLinkSplash() else LinkScreen(vm)
      } else {
        MainShell(
          vm = vm,
          link = link,
          onThemeSelected = { mode, origin ->
            if (mode != vm.themeMode) {
              if (reduced || origin == null) {
                vm.updateThemeMode(mode)
              } else {
                wipe = ThemeWipeRequest(++wipeSeq, mode, origin)
              }
            }
          },
        )
      }
      ToastStack(vm)
      wipe?.let { request ->
        ThemeWipeOverlay(
          request = request,
          onCovered = { vm.updateThemeMode(request.mode) },
          onDone = { if (wipe?.id == request.id) wipe = null },
        )
      }
    }
  }
}

@Composable
private fun MainShell(
  vm: AnchorViewModel,
  link: Link,
  onThemeSelected: (ThemeMode, Offset?) -> Unit,
) {
  var tabIndex by rememberSaveable { mutableStateOf(0) }
  var chromeHidden by remember { mutableStateOf(false) }
  val reduced = LocalReducedMotion.current
  val c = LocalAnchorColors.current

  BackHandler(enabled = tabIndex != 0 && !chromeHidden) { tabIndex = 0 }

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
        else -> SettingsTab(
          vm = vm,
          onThemeSelected = onThemeSelected,
          onChromeHidden = { chromeHidden = it },
        )
      }
    }

    if (!chromeHidden) {
      BottomNav(
        selected = tabIndex,
        alertCount = vm.alertHistory.size,
        onSelect = { tabIndex = it },
        modifier = Modifier.align(Alignment.BottomCenter),
      )
    }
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
        animationSpec = if (LocalReducedMotion.current) {
          tween(0)
        } else {
          spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow)
        },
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
    AlertsHistoryCard(vm)
    Spacer(Modifier.height(AnchorSpacing.cardGap))
    QuietHoursCard(vm)
    Spacer(Modifier.height(AnchorSpacing.cardGap))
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
private fun SettingsTab(
  vm: AnchorViewModel,
  onThemeSelected: (ThemeMode, Offset?) -> Unit,
  onChromeHidden: (Boolean) -> Unit,
) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  var resumeTick by remember { mutableStateOf(0) }
  var showScanner by rememberSaveable { mutableStateOf(false) }
  var showAddDialog by rememberSaveable { mutableStateOf(false) }
  var pendingUnlink by remember { mutableStateOf<Link?>(null) }

  LaunchedEffect(showScanner) { onChromeHidden(showScanner) }
  DisposableEffect(Unit) { onDispose { onChromeHidden(false) } }
  DisposableEffect(lifecycleOwner) {
    val observer = LifecycleEventObserver { _, event ->
      if (event == Lifecycle.Event.ON_RESUME) resumeTick++
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
  }

  if (showScanner) {
    QrScanScreen(vm, onClose = { showScanner = false })
    return
  }

  val statusRead = resumeTick
  val listenerEnabled = isNotificationAccessEnabled(context)
  val notificationsEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
  val batteryUnrestricted = context.getSystemService(PowerManager::class.java)
    ?.isIgnoringBatteryOptimizations(context.packageName) == true
  val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    vm.showToast(
      if (granted) "Notifications allowed." else "Notifications are still off. You can enable them in system settings.",
      if (granted) "ok" else "error",
    )
  }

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
      SectionHeader("Linked Macs") {
        Text("${vm.links.size}", color = c.muted, style = AnchorType.label, fontWeight = FontWeight.Normal)
      }
      Spacer(Modifier.height(AnchorSpacing.xs))
      Text(
        text = "Tap to switch. Swipe left to unlink or use the × button.",
        color = c.muted,
        style = AnchorType.caption,
      )
      Spacer(Modifier.height(AnchorSpacing.xs))
      val links = vm.links
      if (links.isEmpty()) {
        Text("No Macs linked yet.", color = c.muted, style = AnchorType.body)
      } else {
        links.forEachIndexed { index, link ->
          if (index > 0) Hairline()
          val active = link.id == vm.link?.id
          key(link.id) {
            SwipeActionRow(
              onAction = { pendingUnlink = link },
              actionLabel = "Unlink",
              glyph = Glyph.Close,
              tint = c.danger,
              enabled = vm.actionBusy == null,
              backgroundColor = c.surface2,
            ) {
              Row(
                modifier = Modifier
                  .fillMaxWidth()
                  .heightIn(min = 56.dp)
                  .clip(RoundedCornerShape(12.dp))
                  .clickable(
                    enabled = !active && vm.actionBusy == null,
                    role = Role.Button,
                  ) { vm.selectMac(link.id) }
                  .padding(vertical = AnchorSpacing.xs),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Box(
                  Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft),
                  contentAlignment = Alignment.Center,
                ) {
                  GlyphIcon(Glyph.Mac, c.primary, size = 18.dp)
                }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                  Text(
                    text = link.macName.ifBlank { link.host },
                    color = c.ink,
                    style = AnchorType.bodyStrong,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                  Text(
                    text = "${link.host}:${link.port}",
                    color = c.muted,
                    style = AnchorType.caption,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
                if (active) {
                  Box(
                    Modifier
                      .clip(RoundedCornerShape(50))
                      .background(c.successSoft)
                      .border(1.dp, c.success.copy(alpha = 0.25f), RoundedCornerShape(50))
                      .padding(horizontal = 8.dp, vertical = 4.dp),
                  ) {
                    Text("Active", color = c.success, style = AnchorType.caption, fontWeight = FontWeight.SemiBold)
                  }
                }
                Box(
                  modifier = Modifier
                    .size(48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(
                      enabled = vm.actionBusy == null,
                      role = Role.Button,
                    ) { pendingUnlink = link }
                    .semantics { contentDescription = "Unlink ${link.macName.ifBlank { link.host }}" },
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
        }
      }
      Spacer(Modifier.height(AnchorSpacing.md))
      Hairline()
      Spacer(Modifier.height(AnchorSpacing.md))
      Row(horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
        GlassPillButton(
          text = "Scan QR",
          glyph = Glyph.Camera,
          modifier = Modifier.weight(1f),
          enabled = !vm.linking && vm.actionBusy == null,
          onClick = {
            vm.clearLinkError()
            showScanner = true
          },
        )
        GlassPillButton(
          text = "Add manually",
          glyph = Glyph.Link,
          modifier = Modifier.weight(1f),
          enabled = !vm.linking && vm.actionBusy == null,
          onClick = {
            vm.clearLinkError()
            showAddDialog = true
          },
        )
      }
    }

    Spacer(Modifier.height(AnchorSpacing.cardGap))
    GlassCard {
      SectionHeader("Appearance")
      Spacer(Modifier.height(AnchorSpacing.xs))
      Text("Choose the theme for this phone app.", color = c.inkSoft, style = AnchorType.body)
      Spacer(Modifier.height(AnchorSpacing.md))
      Row(horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
        ThemeMode.entries.forEach { mode ->
          ThemeModeButton(
            mode = mode,
            selected = vm.themeMode == mode,
            modifier = Modifier.weight(1f),
            onSelect = { center -> onThemeSelected(mode, center) },
          )
        }
      }
    }

    Spacer(Modifier.height(AnchorSpacing.cardGap))
    GlassCard {
      SectionHeader("Permissions & battery")
      Spacer(Modifier.height(AnchorSpacing.xs))
      Text(
        "ADB Anchor only needs a few things to stay connected to your Mac in the background.",
        color = c.inkSoft,
        style = AnchorType.body,
      )
      Spacer(Modifier.height(AnchorSpacing.xs))
      PermissionRow(
        glyph = Glyph.Bell,
        tintBg = c.violetSoft,
        tintFg = c.violet,
        title = "Notification access",
        detail = if (listenerEnabled) "Forwarding phone notifications to your Mac" else "Let your Mac show and reply to phone notifications",
        tag = if (listenerEnabled) "On" else "Off",
        tagOk = listenerEnabled,
        actionLabel = if (listenerEnabled) "Change" else "Open",
        onAction = {
          openNotificationListenerSettings(context)
          vm.refreshNow()
        },
      )
      Hairline()
      PermissionRow(
        glyph = Glyph.Alert,
        tintBg = c.blueSoft,
        tintFg = c.primary,
        title = "App notifications",
        detail = if (notificationsEnabled) "Alerts and background service status can be shown" else "Allow ADB Anchor to show alerts on this phone",
        tag = if (notificationsEnabled) "On" else "Off",
        tagOk = notificationsEnabled,
        actionLabel = if (notificationsEnabled) "Open" else "Allow",
        onAction = {
          val needsPermission = !notificationsEnabled &&
            Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
          if (needsPermission) {
            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
          } else {
            openAppNotificationSettings(context)
          }
        },
      )
      Hairline()
      PermissionRow(
        glyph = Glyph.Bolt,
        tintBg = c.successSoft,
        tintFg = c.success,
        title = "Battery optimization",
        detail = if (batteryUnrestricted) "ADB Anchor can run without battery limits" else "Keep the background link to your Mac alive",
        tag = if (batteryUnrestricted) "Unrestricted" else "Limited",
        tagOk = batteryUnrestricted,
        actionLabel = "Open",
        onAction = { openBatterySettings(context) },
      )
    }

    Spacer(Modifier.height(AnchorSpacing.cardGap))
    GlassCard {
      SectionHeader("About")
      Spacer(Modifier.height(AnchorSpacing.sm))
      Row(verticalAlignment = Alignment.CenterVertically) {
        BrandMark(40.dp)
        Spacer(Modifier.width(AnchorSpacing.sm))
        Column(Modifier.weight(1f)) {
          Text("ADB Anchor", color = c.ink, style = AnchorType.bodyStrong)
          Text("Phone companion · v2.1", color = c.muted, style = AnchorType.caption)
        }
      }
      Spacer(Modifier.height(AnchorSpacing.md))
      Hairline()
      Spacer(Modifier.height(AnchorSpacing.md))
      Text(
        "Everything stays on your local Wi-Fi. No accounts, no cloud history, and notifications are never written to disk.",
        color = c.muted,
        style = AnchorType.caption,
      )
    }
    Spacer(Modifier.height(AnchorSpacing.navClearance))
  }

  pendingUnlink?.let { link ->
    UnlinkDialog(
      macName = link.macName.ifBlank { link.host },
      onDismiss = { pendingUnlink = null },
      onConfirm = {
        pendingUnlink = null
        vm.unlink(link.id)
      },
    )
  }
  if (showAddDialog) {
    AddMacDialog(
      vm = vm,
      onDismiss = {
        vm.clearLinkError()
        showAddDialog = false
      },
    )
  }
}

@Composable
private fun ThemeModeButton(
  mode: ThemeMode,
  selected: Boolean,
  modifier: Modifier = Modifier,
  onSelect: (Offset?) -> Unit,
) {
  val c = LocalAnchorColors.current
  var center by remember { mutableStateOf<Offset?>(null) }
  val shape = RoundedCornerShape(12.dp)
  Box(
    modifier = modifier
      .pressLift()
      .heightIn(min = 48.dp)
      .onGloballyPositioned { coords ->
        center = coords.localToRoot(Offset(coords.size.width / 2f, coords.size.height / 2f))
      }
      .clip(shape)
      .background(if (selected) c.primary else c.glassStrong)
      .border(1.dp, if (selected) Color.Transparent else c.border, shape)
      .clickable(role = Role.Button) { onSelect(center) }
      .semantics {
        contentDescription = "${mode.label} theme"
        this.selected = selected
      },
    contentAlignment = Alignment.Center,
  ) {
    Text(
      text = mode.label,
      color = if (selected) c.onPrimary else c.ink,
      style = AnchorType.label,
    )
  }
}

@Composable
private fun PermissionRow(
  glyph: Glyph,
  tintBg: Color,
  tintFg: Color,
  title: String,
  detail: String,
  tag: String,
  tagOk: Boolean,
  actionLabel: String,
  onAction: () -> Unit,
) {
  val c = LocalAnchorColors.current
  Row(
    modifier = Modifier.fillMaxWidth().padding(vertical = AnchorSpacing.sm),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box(
      Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(tintBg),
      contentAlignment = Alignment.Center,
    ) {
      GlyphIcon(glyph, tintFg, size = 17.dp)
    }
    Spacer(Modifier.width(10.dp))
    Column(Modifier.weight(1f)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
          text = title,
          color = c.ink,
          style = AnchorType.bodyStrong,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f),
        )
        Text(
          text = tag,
          color = if (tagOk) c.success else c.muted,
          style = AnchorType.caption,
          fontWeight = FontWeight.SemiBold,
          maxLines = 1,
        )
      }
      Spacer(Modifier.height(2.dp))
      Text(detail, color = c.muted, style = AnchorType.caption)
    }
    Spacer(Modifier.width(AnchorSpacing.sm))
    val shape = RoundedCornerShape(50)
    Box(
      modifier = Modifier
        .heightIn(min = 48.dp)
        .clip(shape)
        .background(if (tagOk) c.glassStrong else c.accentSoft)
        .border(1.dp, if (tagOk) c.border else c.accentBorder, shape)
        .clickable(role = Role.Button, onClick = onAction)
        .padding(horizontal = 12.dp),
      contentAlignment = Alignment.Center,
    ) {
      Text(actionLabel, color = if (tagOk) c.ink else c.primary, style = AnchorType.label)
    }
  }
}

private fun openAppNotificationSettings(context: Context) {
  val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
    .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
  try {
    context.startActivity(intent)
  } catch (_: Exception) {
    try {
      context.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    } catch (_: Exception) {
    }
  }
}

@Composable
private fun AddMacDialog(vm: AnchorViewModel, onDismiss: () -> Unit) {
  val c = LocalAnchorColors.current
  val focus = LocalFocusManager.current
  var addr by remember { mutableStateOf("") }
  var code by remember { mutableStateOf("") }
  var requested by remember { mutableStateOf(false) }
  val submit: () -> Unit = {
    if (addr.isNotBlank() && code.length == 6 && !vm.linking) {
      focus.clearFocus()
      requested = true
      vm.linkWithCode(addr, code)
    }
  }

  LaunchedEffect(requested, vm.linking, vm.linkError, vm.link?.id) {
    if (requested && !vm.linking && vm.linkError == null && vm.link != null) {
      onDismiss()
    }
  }

  Dialog(
    onDismissRequest = { if (!vm.linking) onDismiss() },
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp)) {
      GlassCard(
        elevated = true,
        contentPadding = PaddingValues(20.dp),
      ) {
        Text("Add a Mac manually", color = c.ink, style = AnchorType.title)
        Spacer(Modifier.height(AnchorSpacing.xs))
        Text(
          "Use the address and 6-digit code shown under “Phone app…” in ADB Anchor on your Mac.",
          color = c.inkSoft,
          style = AnchorType.body,
        )
        Spacer(Modifier.height(AnchorSpacing.md))
        Text("Mac address", color = c.inkSoft, style = AnchorType.label)
        Spacer(Modifier.height(AnchorSpacing.xs))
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
        )
        Spacer(Modifier.height(AnchorSpacing.sm))
        Text("Access code", color = c.inkSoft, style = AnchorType.label)
        Spacer(Modifier.height(AnchorSpacing.xs))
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
          letterSpacing = 2.sp,
          onIme = submit,
        )
        val err = vm.linkError
        if (err != null) {
          Spacer(Modifier.height(AnchorSpacing.sm))
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .shakeOn(err)
              .clip(RoundedCornerShape(10.dp))
              .background(c.dangerSoft)
              .border(1.dp, c.danger.copy(alpha = 0.28f), RoundedCornerShape(10.dp))
              .padding(horizontal = 10.dp, vertical = AnchorSpacing.sm),
            verticalAlignment = Alignment.Top,
          ) {
            GlyphIcon(Glyph.Alert, c.danger, size = 15.dp)
            Spacer(Modifier.width(AnchorSpacing.sm))
            Text(
              err,
              color = c.danger,
              style = AnchorType.caption,
              fontWeight = FontWeight.SemiBold,
              modifier = Modifier.weight(1f),
            )
          }
        }
        Spacer(Modifier.height(AnchorSpacing.md))
        Row(horizontalArrangement = Arrangement.spacedBy(AnchorSpacing.sm)) {
          AnchorButton(
            text = "Cancel",
            modifier = Modifier.weight(1f),
            primary = false,
            enabled = !vm.linking,
            onClick = onDismiss,
          )
          AnchorButton(
            text = if (vm.linking) "Linking…" else "Link",
            modifier = Modifier.weight(1f),
            enabled = addr.isNotBlank() && code.length == 6 && !vm.linking,
            loading = vm.linking,
            onClick = submit,
          )
        }
      }
    }
  }
}

@Composable
private fun ThemeWipeOverlay(
  request: ThemeWipeRequest,
  onCovered: () -> Unit,
  onDone: () -> Unit,
) {
  val progress = remember { Animatable(0f) }
  val target = if (request.mode == ThemeMode.DARK) DarkAnchorColors else LightAnchorColors
  var covered by remember { mutableStateOf(false) }

  LaunchedEffect(request.id) {
    progress.animateTo(1f, tween(460, easing = FastOutSlowInEasing)) {
      if (!covered && value >= 0.58f) {
        covered = true
        onCovered()
      }
    }
    if (!covered) {
      covered = true
      onCovered()
    }
    onDone()
  }

  Canvas(
    Modifier
      .fillMaxSize()
      .graphicsLayer {
        alpha = if (progress.value > 0.86f) ((1f - progress.value) / 0.14f).coerceIn(0f, 1f) else 1f
      },
  ) {
    val maxX = maxOf(request.origin.x, size.width - request.origin.x)
    val maxY = maxOf(request.origin.y, size.height - request.origin.y)
    val maxRadius = sqrt(maxX * maxX + maxY * maxY)
    val radius = maxRadius * progress.value
    drawCircle(color = target.canvas, radius = radius, center = request.origin)
    drawCircle(
      color = target.primary.copy(alpha = 0.35f),
      radius = radius,
      center = request.origin,
      style = Stroke(width = 3.dp.toPx()),
    )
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
      text = "Link once for drop and heal alerts, shared clipboard and quick reconnects — even when ADB is down. If your Mac's Wi-Fi address changes, this phone finds it again on its own.",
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
            .shakeOn(err)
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
  val reduced = LocalReducedMotion.current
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
    enter = if (reduced) {
      fadeIn(tween(140))
    } else {
      fadeIn(tween(160)) + slideInVertically(tween(220)) { it / 2 } + scaleIn(tween(200), initialScale = 0.92f)
    },
    exit = if (reduced) {
      fadeOut(tween(140))
    } else {
      fadeOut(tween(160)) + slideOutVertically(tween(180)) { it / 2 } + scaleOut(tween(180), targetScale = 0.94f)
    },
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .shakeOn(if (error) notice.id else null)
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
