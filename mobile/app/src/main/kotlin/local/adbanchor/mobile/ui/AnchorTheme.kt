package local.adbanchor.mobile.ui

import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import local.adbanchor.mobile.ThemeMode

/** Fixed dark ink used on the saturated pink/red error surfaces. */
val PinkInk = Color(0xFF08090D)

/** 8-point spacing grid shared by every screen. */
object AnchorSpacing {
  val xs = 4.dp
  val sm = 8.dp
  val md = 16.dp
  val lg = 24.dp
  val xl = 32.dp

  val screenGutter = md
  val cardPadding = md
  val cardGap = md
  val navHeight = 64.dp
  val navClearance = 104.dp
}

/** One system family, a compact type scale and only 400 / 600 / 700 weights. */
object AnchorType {
  val display = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 32.sp,
    lineHeight = 38.sp,
    fontWeight = FontWeight.Bold,
    letterSpacing = (-0.6).sp,
  )
  val title = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 24.sp,
    lineHeight = 30.sp,
    fontWeight = FontWeight.Bold,
    letterSpacing = (-0.35).sp,
  )
  val headline = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 17.sp,
    lineHeight = 22.sp,
    fontWeight = FontWeight.SemiBold,
    letterSpacing = (-0.15).sp,
  )
  val body = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.Normal,
  )
  val bodyStrong = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
  )
  val label = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 12.sp,
    lineHeight = 16.sp,
    fontWeight = FontWeight.SemiBold,
  )
  val caption = TextStyle(
    fontFamily = FontFamily.Default,
    fontSize = 11.sp,
    lineHeight = 14.sp,
    fontWeight = FontWeight.Normal,
  )
}

/** ADB Anchor's palette, mirroring the macOS app: dark-first neutrals + blue accent, with a full light theme. */
data class AnchorColors(
  val dark: Boolean,
  val canvas: Color,
  val ink: Color,
  val inkSoft: Color,
  val muted: Color,
  val faint: Color,
  val glass: Color,
  val glassStrong: Color,
  val sheet: Color,
  val surface: Color,
  val surface2: Color,
  val surface3: Color,
  val hairline: Color,
  val border: Color,
  val sheen: Color,
  val primary: Color,
  val onPrimary: Color,
  val blue: Color,
  val sky: Color,
  val violet: Color,
  val pink: Color,
  val blueSoft: Color,
  val skySoft: Color,
  val violetSoft: Color,
  val pinkSoft: Color,
  val success: Color,
  val successSoft: Color,
  val warn: Color,
  val warnSoft: Color,
  val danger: Color,
  val dangerSoft: Color,
  val accentSoft: Color,
  val accentBorder: Color,
  val track: Color,
  val knob: Color,
) {
  /** The main accent for buttons, dots and focus rings. */
  val accent: Color get() = primary
}

internal val LightAnchorColors = AnchorColors(
  dark = false,
  canvas = Color(0xFFF4F6F9),
  ink = Color(0xFF111827),
  inkSoft = Color(0xFF374151),
  muted = Color(0xFF667085),
  faint = Color(0xFF98A2B3),
  glass = Color(0xB3FFFFFF),
  glassStrong = Color(0xE6FFFFFF),
  sheet = Color(0xF2FFFFFF),
  surface = Color(0xFFFFFFFF),
  surface2 = Color(0xFFF2F5F9),
  surface3 = Color(0xFFE7ECF3),
  hairline = Color(0x141F2937),
  border = Color(0x141F2937),
  sheen = Color(0xCCFFFFFF),
  primary = Color(0xFF007AFF),
  onPrimary = Color(0xFFFFFFFF),
  blue = Color(0xFF007AFF),
  sky = Color(0xFF0B7EA8),
  violet = Color(0xFF8B3FD1),
  pink = Color(0xFFC81E4F),
  blueSoft = Color(0x1A007AFF),
  skySoft = Color(0x1F0B7EA8),
  violetSoft = Color(0x1F8B3FD1),
  pinkSoft = Color(0x1AC81E4F),
  success = Color(0xFF1C9D4A),
  successSoft = Color(0x1C1C9D4A),
  warn = Color(0xFFB86E00),
  warnSoft = Color(0x1FB86E00),
  danger = Color(0xFFD92D20),
  dangerSoft = Color(0x1AD92D20),
  accentSoft = Color(0x1A007AFF),
  accentBorder = Color(0x59007AFF),
  track = Color(0xFFE7ECF3),
  knob = Color(0xFFFFFFFF),
)

internal val DarkAnchorColors = AnchorColors(
  dark = true,
  canvas = Color(0xFF0B0D11),
  ink = Color(0xFFF2F5F9),
  inkSoft = Color(0xFFC2C9D4),
  muted = Color(0xFF838D9C),
  faint = Color(0xFF5F6875),
  glass = Color(0x0FFFFFFF),
  glassStrong = Color(0x1AFFFFFF),
  sheet = Color(0xE613171D),
  surface = Color(0xFF13171D),
  surface2 = Color(0xFF191E26),
  surface3 = Color(0xFF212732),
  hairline = Color(0x14FFFFFF),
  border = Color(0x13FFFFFF),
  sheen = Color(0x12FFFFFF),
  primary = Color(0xFF0A84FF),
  onPrimary = Color(0xFFFFFFFF),
  blue = Color(0xFF0A84FF),
  sky = Color(0xFF64D2FF),
  violet = Color(0xFFBF5AF2),
  pink = Color(0xFFFF375F),
  blueSoft = Color(0x260A84FF),
  skySoft = Color(0x2664D2FF),
  violetSoft = Color(0x26BF5AF2),
  pinkSoft = Color(0x26FF375F),
  success = Color(0xFF30D158),
  successSoft = Color(0x2430D158),
  warn = Color(0xFFFF9F0A),
  warnSoft = Color(0x24FF9F0A),
  danger = Color(0xFFFF453A),
  dangerSoft = Color(0x24FF453A),
  accentSoft = Color(0x260A84FF),
  accentBorder = Color(0x660A84FF),
  track = Color(0xFF212732),
  knob = Color(0xFFFFFFFF),
)

val LocalAnchorColors = staticCompositionLocalOf { LightAnchorColors }
val LocalReducedMotion = staticCompositionLocalOf { false }

/** True when the phone's animator scale is off, e.g. Remove animations / Reduce motion. */
fun isReducedMotion(context: Context): Boolean = try {
  val resolver = context.contentResolver
  Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f ||
    Settings.Global.getFloat(resolver, Settings.Global.TRANSITION_ANIMATION_SCALE, 1f) == 0f ||
    Settings.Global.getFloat(resolver, Settings.Global.WINDOW_ANIMATION_SCALE, 1f) == 0f
} catch (_: Exception) {
  false
}

@Composable
fun AnchorTheme(
  themeMode: ThemeMode = ThemeMode.SYSTEM,
  content: @Composable () -> Unit,
) {
  val dark = when (themeMode) {
    ThemeMode.SYSTEM -> isSystemInDarkTheme()
    ThemeMode.LIGHT -> false
    ThemeMode.DARK -> true
  }
  val colors = if (dark) DarkAnchorColors else LightAnchorColors
  val context = LocalContext.current
  val reducedMotion = remember(context) { isReducedMotion(context) }
  CompositionLocalProvider(
    LocalAnchorColors provides colors,
    LocalReducedMotion provides reducedMotion,
    content = content,
  )
}
