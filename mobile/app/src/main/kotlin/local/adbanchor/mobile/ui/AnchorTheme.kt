package local.adbanchor.mobile.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** The ADB Anchor palette, shared with the Mac app so both feel like one product. */
data class AnchorColors(
  val dark: Boolean,
  val paper: Color,
  val mist: Color,
  val surface: Color,
  val ink: Color,
  val muted: Color,
  val hairline: Color,
  val green: Color,
  val onGreen: Color,
  val greenSoft: Color,
  val amber: Color,
  val amberSoft: Color,
  val red: Color,
  val redSoft: Color,
  val track: Color,
)

private val LightAnchorColors = AnchorColors(
  dark = false,
  paper = Color(0xFFEEF1F0),
  mist = Color(0xFFE5ECE8),
  surface = Color(0xFFFFFFFF),
  ink = Color(0xFF12201A),
  muted = Color(0xFF65736B),
  hairline = Color(0xFFDCE2DD),
  green = Color(0xFF0C7A52),
  onGreen = Color(0xFFFFFFFF),
  greenSoft = Color(0x170C7A52),
  amber = Color(0xFFB26A08),
  amberSoft = Color(0x21C77A10),
  red = Color(0xFFC2453A),
  redSoft = Color(0x1AC2453A),
  track = Color(0xFFE7EDEA),
)

private val DarkAnchorColors = AnchorColors(
  dark = true,
  paper = Color(0xFF0C1210),
  mist = Color(0xFF101A16),
  surface = Color(0xFF131C18),
  ink = Color(0xFFE9EFEA),
  muted = Color(0xFF8FA097),
  hairline = Color(0xFF22302A),
  green = Color(0xFF38C793),
  onGreen = Color(0xFF06140E),
  greenSoft = Color(0x1C38C793),
  amber = Color(0xFFE0A24A),
  amberSoft = Color(0x24E0A24A),
  red = Color(0xFFE27A6F),
  redSoft = Color(0x1FE27A6F),
  track = Color(0xFF1B2922),
)

val LocalAnchorColors = staticCompositionLocalOf { LightAnchorColors }

@Composable
fun AnchorTheme(content: @Composable () -> Unit) {
  val colors = if (isSystemInDarkTheme()) DarkAnchorColors else LightAnchorColors
  CompositionLocalProvider(LocalAnchorColors provides colors, content = content)
}
