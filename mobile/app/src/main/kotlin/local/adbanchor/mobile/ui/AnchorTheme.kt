package local.adbanchor.mobile.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** Fixed black used on the pink accent so text stays readable in both light and dark. */
val PinkInk = Color(0xFF08090D)

/** ADB Anchor's palette: four cool accents, black, white and soft frosted surfaces. */
data class AnchorColors(
  val dark: Boolean,
  val canvas: Color,
  val ink: Color,
  val inkSoft: Color,
  val muted: Color,
  val glass: Color,
  val glassStrong: Color,
  val sheet: Color,
  val hairline: Color,
  val border: Color,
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
  val track: Color,
  val knob: Color,
) {
  /** The main accent for dots and focus rings: blue on light, sky on dark. */
  val accent: Color get() = if (dark) sky else blue
}

private val LightAnchorColors = AnchorColors(
  dark = false,
  canvas = Color(0xFFF3F6FE),
  ink = Color(0xFF07080C),
  inkSoft = Color(0xFF3B4254),
  muted = Color(0xFF7B8398),
  glass = Color(0xB3FFFFFF),
  glassStrong = Color(0xE0FFFFFF),
  sheet = Color(0xF2FFFFFF),
  hairline = Color(0x14000000),
  border = Color(0xD9FFFFFF),
  primary = Color(0xFF08090D),
  onPrimary = Color(0xFFFFFFFF),
  blue = Color(0xFF3B82F6),
  sky = Color(0xFF60A5FA),
  violet = Color(0xFFA78BFA),
  pink = Color(0xFFFBCFE8),
  blueSoft = Color(0x1F3B82F6),
  skySoft = Color(0x2B60A5FA),
  violetSoft = Color(0x2EA78BFA),
  pinkSoft = Color(0x99FBCFE8),
  track = Color(0xFFE3E8F3),
  knob = Color(0xFFFFFFFF),
)

private val DarkAnchorColors = AnchorColors(
  dark = true,
  canvas = Color(0xFF05060A),
  ink = Color(0xFFF6F7FB),
  inkSoft = Color(0xFFC6CBDA),
  muted = Color(0xFF8B92A8),
  glass = Color(0x12FFFFFF),
  glassStrong = Color(0x1FFFFFFF),
  sheet = Color(0xE60B0D15),
  hairline = Color(0x1AFFFFFF),
  border = Color(0x24FFFFFF),
  primary = Color(0xFFFFFFFF),
  onPrimary = Color(0xFF08090D),
  blue = Color(0xFF3B82F6),
  sky = Color(0xFF60A5FA),
  violet = Color(0xFFA78BFA),
  pink = Color(0xFFFBCFE8),
  blueSoft = Color(0x2E3B82F6),
  skySoft = Color(0x2960A5FA),
  violetSoft = Color(0x2EA78BFA),
  pinkSoft = Color(0x33FBCFE8),
  track = Color(0xFF232838),
  knob = Color(0xFFFFFFFF),
)

val LocalAnchorColors = staticCompositionLocalOf { LightAnchorColors }

@Composable
fun AnchorTheme(content: @Composable () -> Unit) {
  val colors = if (isSystemInDarkTheme()) DarkAnchorColors else LightAnchorColors
  CompositionLocalProvider(LocalAnchorColors provides colors, content = content)
}
