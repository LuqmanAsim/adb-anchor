package local.adbanchor.mobile.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** Simple line glyphs drawn in a Canvas, so the app stays free of icon-pack dependencies. */
enum class Glyph { Home, Bell, Settings, Refresh, Bolt, Link, Phone, Wifi, Mac, Chip, Contactless, Check, Alert, Info, ArrowUpRight, Lock, Camera, Clipboard, Close }

@Composable
fun GlyphIcon(
  glyph: Glyph,
  tint: Color,
  modifier: Modifier = Modifier,
  size: Dp = 20.dp,
) {
  Canvas(modifier.size(size)) {
    val s = this.size.minDimension
    val sw = s * 0.095f
    val stroke = Stroke(width = sw, cap = StrokeCap.Round, join = StrokeJoin.Round)
    fun line(x1: Float, y1: Float, x2: Float, y2: Float) {
      drawLine(tint, Offset(x1 * s, y1 * s), Offset(x2 * s, y2 * s), strokeWidth = sw, cap = StrokeCap.Round)
    }

    when (glyph) {
      Glyph.Home -> {
        val p = Path().apply {
          moveTo(0.12f * s, 0.48f * s)
          lineTo(0.50f * s, 0.14f * s)
          lineTo(0.88f * s, 0.48f * s)
        }
        drawPath(p, tint, style = stroke)
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.22f * s, 0.44f * s),
          size = Size(0.56f * s, 0.40f * s),
          cornerRadius = CornerRadius(0.08f * s, 0.08f * s),
          style = stroke,
        )
        line(0.42f, 0.84f, 0.42f, 0.62f)
        line(0.58f, 0.84f, 0.58f, 0.62f)
        line(0.42f, 0.62f, 0.58f, 0.62f)
      }
      Glyph.Bell -> {
        val p = Path().apply {
          moveTo(0.20f * s, 0.70f * s)
          lineTo(0.20f * s, 0.46f * s)
          cubicTo(0.20f * s, 0.20f * s, 0.80f * s, 0.20f * s, 0.80f * s, 0.46f * s)
          lineTo(0.80f * s, 0.70f * s)
          lineTo(0.90f * s, 0.78f * s)
          lineTo(0.10f * s, 0.78f * s)
          close()
        }
        drawPath(p, tint, style = stroke)
        drawArc(
          color = tint,
          startAngle = 0f,
          sweepAngle = 180f,
          useCenter = false,
          topLeft = Offset(0.39f * s, 0.68f * s),
          size = Size(0.22f * s, 0.20f * s),
          style = stroke,
        )
      }
      Glyph.Settings -> {
        drawCircle(tint, radius = 0.27f * s, center = Offset(0.5f * s, 0.5f * s), style = stroke)
        for (i in 0 until 8) {
          val a = Math.toRadians(i * 45.0)
          val ca = cos(a).toFloat()
          val sa = sin(a).toFloat()
          line(0.5f + ca * 0.34f, 0.5f + sa * 0.34f, 0.5f + ca * 0.45f, 0.5f + sa * 0.45f)
        }
        drawCircle(tint, radius = 0.09f * s, center = Offset(0.5f * s, 0.5f * s), style = stroke)
      }
      Glyph.Refresh -> {
        val cx = 0.5f * s
        val cy = 0.5f * s
        val r = 0.30f * s
        drawArc(
          color = tint,
          startAngle = 25f,
          sweepAngle = 295f,
          useCenter = false,
          topLeft = Offset(cx - r, cy - r),
          size = Size(r * 2f, r * 2f),
          style = stroke,
        )
        val a = Math.toRadians(320.0)
        val ex = cx + (r * cos(a)).toFloat()
        val ey = cy + (r * sin(a)).toFloat()
        val tx = -sin(a).toFloat()
        val ty = cos(a).toFloat()
        val nx = cos(a).toFloat()
        val ny = sin(a).toFloat()
        val h = 0.19f * s
        line((ex - tx * h + nx * h) / s, (ey - ty * h + ny * h) / s, ex / s, ey / s)
        line((ex - tx * h - nx * h) / s, (ey - ty * h - ny * h) / s, ex / s, ey / s)
      }
      Glyph.Bolt -> {
        val p = Path().apply {
          moveTo(0.58f * s, 0.06f * s)
          lineTo(0.20f * s, 0.56f * s)
          lineTo(0.45f * s, 0.56f * s)
          lineTo(0.40f * s, 0.94f * s)
          lineTo(0.82f * s, 0.44f * s)
          lineTo(0.56f * s, 0.44f * s)
          close()
        }
        drawPath(p, tint)
        drawPath(p, tint, style = Stroke(width = sw * 0.55f, join = StrokeJoin.Round, cap = StrokeCap.Round))
      }
      Glyph.Link -> {
        rotate(-45f, pivot = Offset(0.5f * s, 0.5f * s)) {
          val h = 0.32f * s
          val w = 0.44f * s
          drawRoundRect(
            color = tint,
            topLeft = Offset(0.10f * s, 0.5f * s - h / 2f),
            size = Size(w, h),
            cornerRadius = CornerRadius(h / 2f, h / 2f),
            style = stroke,
          )
          drawRoundRect(
            color = tint,
            topLeft = Offset(0.46f * s, 0.5f * s - h / 2f),
            size = Size(w, h),
            cornerRadius = CornerRadius(h / 2f, h / 2f),
            style = stroke,
          )
        }
      }
      Glyph.Phone -> {
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.28f * s, 0.08f * s),
          size = Size(0.44f * s, 0.84f * s),
          cornerRadius = CornerRadius(0.12f * s, 0.12f * s),
          style = stroke,
        )
        line(0.44f, 0.80f, 0.56f, 0.80f)
      }
      Glyph.Wifi -> {
        drawCircle(tint, radius = 0.055f * s, center = Offset(0.5f * s, 0.76f * s))
        for (r in floatArrayOf(0.26f, 0.48f)) {
          drawArc(
            color = tint,
            startAngle = -135f,
            sweepAngle = 90f,
            useCenter = false,
            topLeft = Offset((0.5f - r) * s, (0.76f - r) * s),
            size = Size(r * 2f * s, r * 2f * s),
            style = stroke,
          )
        }
      }
      Glyph.Mac -> {
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.20f * s, 0.18f * s),
          size = Size(0.60f * s, 0.42f * s),
          cornerRadius = CornerRadius(0.08f * s, 0.08f * s),
          style = stroke,
        )
        line(0.08f, 0.80f, 0.92f, 0.80f)
      }
      Glyph.Chip -> {
        val thin = Stroke(width = sw, cap = StrokeCap.Round, join = StrokeJoin.Round)
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.28f * s, 0.28f * s),
          size = Size(0.44f * s, 0.44f * s),
          cornerRadius = CornerRadius(0.08f * s, 0.08f * s),
          style = thin,
        )
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.40f * s, 0.40f * s),
          size = Size(0.20f * s, 0.20f * s),
          cornerRadius = CornerRadius(0.04f * s, 0.04f * s),
          style = thin,
        )
        for (v in floatArrayOf(0.38f, 0.62f)) {
          line(v, 0.28f, v, 0.14f)
          line(v, 0.72f, v, 0.86f)
          line(0.28f, v, 0.14f, v)
          line(0.72f, v, 0.86f, v)
        }
      }
      Glyph.Contactless -> {
        for (r in floatArrayOf(0.17f, 0.33f, 0.49f)) {
          drawArc(
            color = tint,
            startAngle = -48f,
            sweepAngle = 96f,
            useCenter = false,
            topLeft = Offset((0.16f - r) * s, (0.5f - r) * s),
            size = Size(r * 2f * s, r * 2f * s),
            style = stroke,
          )
        }
      }
      Glyph.Check -> {
        val p = Path().apply {
          moveTo(0.20f * s, 0.54f * s)
          lineTo(0.42f * s, 0.75f * s)
          lineTo(0.81f * s, 0.27f * s)
        }
        drawPath(p, tint, style = stroke)
      }
      Glyph.Alert -> {
        val p = Path().apply {
          moveTo(0.5f * s, 0.12f * s)
          lineTo(0.92f * s, 0.84f * s)
          lineTo(0.08f * s, 0.84f * s)
          close()
        }
        drawPath(p, tint, style = stroke)
        line(0.5f, 0.37f, 0.5f, 0.60f)
        drawCircle(tint, radius = sw * 0.58f, center = Offset(0.5f * s, 0.72f * s))
      }
      Glyph.Info -> {
        drawCircle(tint, radius = 0.38f * s, center = Offset(0.5f * s, 0.5f * s), style = stroke)
        line(0.5f, 0.46f, 0.5f, 0.68f)
        drawCircle(tint, radius = sw * 0.58f, center = Offset(0.5f * s, 0.32f * s))
      }
      Glyph.ArrowUpRight -> {
        line(0.28f, 0.72f, 0.72f, 0.28f)
        val p = Path().apply {
          moveTo(0.36f * s, 0.28f * s)
          lineTo(0.72f * s, 0.28f * s)
          lineTo(0.72f * s, 0.64f * s)
        }
        drawPath(p, tint, style = stroke)
      }
      Glyph.Lock -> {
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.24f * s, 0.44f * s),
          size = Size(0.52f * s, 0.40f * s),
          cornerRadius = CornerRadius(0.09f * s, 0.09f * s),
          style = stroke,
        )
        drawArc(
          color = tint,
          startAngle = 180f,
          sweepAngle = 180f,
          useCenter = false,
          topLeft = Offset(0.33f * s, 0.27f * s),
          size = Size(0.34f * s, 0.34f * s),
          style = stroke,
        )
        line(0.5f, 0.59f, 0.5f, 0.69f)
      }
      Glyph.Camera -> {
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.12f * s, 0.30f * s),
          size = Size(0.76f * s, 0.52f * s),
          cornerRadius = CornerRadius(0.09f * s, 0.09f * s),
          style = stroke,
        )
        drawCircle(tint, radius = 0.13f * s, center = Offset(0.5f * s, 0.56f * s), style = stroke)
        line(0.34f, 0.30f, 0.40f, 0.20f)
        line(0.40f, 0.20f, 0.60f, 0.20f)
        line(0.60f, 0.20f, 0.66f, 0.30f)
      }
      Glyph.Clipboard -> {
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.22f * s, 0.20f * s),
          size = Size(0.56f * s, 0.68f * s),
          cornerRadius = CornerRadius(0.08f * s, 0.08f * s),
          style = stroke,
        )
        drawRoundRect(
          color = tint,
          topLeft = Offset(0.38f * s, 0.10f * s),
          size = Size(0.24f * s, 0.16f * s),
          cornerRadius = CornerRadius(0.05f * s, 0.05f * s),
          style = stroke,
        )
        line(0.36f, 0.50f, 0.64f, 0.50f)
        line(0.36f, 0.66f, 0.58f, 0.66f)
      }
      Glyph.Close -> {
        line(0.26f, 0.26f, 0.74f, 0.74f)
        line(0.74f, 0.26f, 0.26f, 0.74f)
      }
    }
  }
}

/**
 * Slow-drifting ambient light behind every screen. The radial gradients are already soft,
 * so this works from API 26 without a real blur pass; motion stops under reduced motion.
 */
@Composable
fun AmbientBackground(modifier: Modifier = Modifier) {
  val c = LocalAnchorColors.current
  val reduced = LocalReducedMotion.current
  val transition = rememberInfiniteTransition(label = "ambient")
  val p1 = if (reduced) {
    0.5f
  } else {
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable<Float>(tween(18000, easing = LinearEasing), RepeatMode.Reverse),
      label = "ambientA",
    ).value
  }
  val p2 = if (reduced) {
    0.5f
  } else {
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable<Float>(tween(24000, easing = LinearEasing), RepeatMode.Reverse),
      label = "ambientB",
    ).value
  }
  Canvas(modifier.fillMaxSize()) {
    drawRect(c.canvas)
    val w = size.width
    val h = size.height
    val m = size.minDimension
    val strength = if (c.dark) 0.34f else 0.22f
    fun blob(color: Color, cx: Float, cy: Float, radius: Float, alpha: Float) {
      drawRect(
        Brush.radialGradient(
          colors = listOf(color.copy(alpha = alpha), color.copy(alpha = alpha * 0.32f), Color.Transparent),
          center = Offset(cx, cy),
          radius = radius,
        ),
      )
    }
    val a = p1 - 0.5f
    val b = p2 - 0.5f
    blob(c.blue, w * 0.16f + a * w * 0.10f, h * 0.02f + a * h * 0.04f, m * 0.92f, 0.50f * strength)
    blob(c.sky, w * 0.92f - b * w * 0.08f, h * 0.18f + b * h * 0.05f, m * 0.76f, 0.32f * strength)
    blob(c.violet, w * 0.90f + b * w * 0.08f, h * 0.66f - a * h * 0.05f, m * 0.72f, 0.24f * strength)
    blob(c.blue, w * 0.06f - a * w * 0.06f, h * 0.94f + b * h * 0.04f, m * 0.82f, 0.24f * strength)
  }
}

/** Old name kept for any screen that still calls it. */
@Composable
fun ZenBackground(modifier: Modifier = Modifier) = AmbientBackground(modifier)

/** The ADB Anchor mark: a blue-to-violet tile with a white radio signal. */
@Composable
fun BrandMark(size: Dp = 28.dp) {
  val c = LocalAnchorColors.current
  Canvas(Modifier.size(size)) {
    val s = this.size.minDimension
    val tile = Path().apply {
      addRoundRect(RoundRect(0f, 0f, s, s, CornerRadius(s * 0.29f, s * 0.29f)))
    }
    clipPath(tile) {
      drawRect(Brush.linearGradient(listOf(c.blue, c.violet), start = Offset.Zero, end = Offset(s, s)))
      drawCircle(
        brush = Brush.radialGradient(listOf(c.sky.copy(alpha = 0.95f), Color.Transparent), center = Offset(s * 0.16f, s * 0.12f), radius = s * 0.58f),
        radius = s * 0.58f,
        center = Offset(s * 0.16f, s * 0.12f),
      )
      drawCircle(
        brush = Brush.radialGradient(listOf(c.pink.copy(alpha = 0.8f), Color.Transparent), center = Offset(s * 0.94f, s * 0.92f), radius = s * 0.64f),
        radius = s * 0.64f,
        center = Offset(s * 0.94f, s * 0.92f),
      )
    }
    val stroke = Stroke(width = s * 0.085f, cap = StrokeCap.Round)
    val cx = s / 2f
    val cy = s * 0.66f
    for (r in floatArrayOf(0.22f, 0.37f)) {
      drawArc(
        color = Color.White,
        startAngle = 200f,
        sweepAngle = 140f,
        useCenter = false,
        topLeft = Offset(cx - s * r, cy - s * r),
        size = Size(s * r * 2f, s * r * 2f),
        style = stroke,
      )
    }
    drawCircle(color = Color.White, radius = s * 0.065f, center = Offset(cx, s * 0.685f))
  }
}

/** A quiet horizontal rule that matches the hairline borders. */
@Composable
fun Hairline(modifier: Modifier = Modifier) {
  val c = LocalAnchorColors.current
  Box(modifier.fillMaxWidth().height(1.dp).background(c.hairline))
}

/**
 * Layered glass: a translucent surface, a 1dp border and a soft top sheen.
 * Elevated cards use a slightly stronger fill and shadow for nav/sheets/toasts.
 */
@Composable
fun GlassCard(
  modifier: Modifier = Modifier,
  shape: RoundedCornerShape = RoundedCornerShape(16.dp),
  contentPadding: PaddingValues = PaddingValues(AnchorSpacing.cardPadding),
  elevated: Boolean = false,
  content: @Composable ColumnScope.() -> Unit,
) {
  val c = LocalAnchorColors.current
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.42f) else Color(0xFF0F172A).copy(alpha = 0.12f)
  val fill = if (elevated) c.surface2.copy(alpha = 0.94f) else c.sheet
  Column(
    modifier
      .fillMaxWidth()
      .shadow(if (elevated) 18.dp else 10.dp, shape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
      .clip(shape)
      .background(fill)
      .background(
        Brush.verticalGradient(0f to c.sheen, 0.55f to Color.Transparent),
        shape,
      )
      .border(1.dp, c.border, shape)
      .padding(contentPadding),
    content = content,
  )
}

/** The pill switch: accent when on, quiet grey when off. */
@Composable
fun AnchorSwitch(
  checked: Boolean,
  enabled: Boolean,
  modifier: Modifier = Modifier,
  onChange: (Boolean) -> Unit,
) {
  val c = LocalAnchorColors.current
  Box(
    modifier
      .size(width = 50.dp, height = 48.dp)
      .toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = onChange),
    contentAlignment = Alignment.Center,
  ) {
    val track by animateColorAsState(if (checked) c.accent else c.track, label = "switchTrack")
    val offset by animateDpAsState(if (checked) 23.dp else 3.dp, label = "switchKnobOffset")
    Box(
      Modifier
        .size(width = 50.dp, height = 30.dp)
        .alpha(if (enabled) 1f else 0.45f)
        .clip(RoundedCornerShape(50))
        .background(track)
        .border(1.dp, if (checked) Color.Transparent else c.hairline, RoundedCornerShape(50)),
    ) {
      Box(
        Modifier
          .offset(x = offset, y = 3.dp)
          .size(24.dp)
          .clip(CircleShape)
          .background(c.knob),
      )
    }
  }
}

@Composable
fun AnchorButton(
  text: String,
  modifier: Modifier = Modifier,
  primary: Boolean = true,
  enabled: Boolean = true,
  loading: Boolean = false,
  danger: Boolean = false,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val bg = when {
    danger -> c.danger
    primary -> c.primary
    else -> c.glassStrong
  }
  val fg = when {
    danger -> Color.White
    primary -> c.onPrimary
    else -> c.ink
  }
  val shape = RoundedCornerShape(50)
  Row(
    modifier
      .pressLift(enabled && !loading)
      .height(54.dp)
      .alpha(if (enabled && !loading) 1f else 0.5f)
      .clip(shape)
      .background(bg)
      .then(if (primary || danger) Modifier else Modifier.border(1.dp, c.border, shape))
      .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
      .padding(horizontal = 18.dp),
    horizontalArrangement = Arrangement.Center,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (loading) {
      CircularProgressIndicator(modifier = Modifier.size(17.dp), color = fg, strokeWidth = 2.dp)
      Spacer(Modifier.width(9.dp))
    }
    Text(text, color = fg, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp)
  }
}

/** A large round icon button — the black refresh button on the home screen. */
@Composable
fun CircleActionButton(
  contentDescription: String,
  modifier: Modifier = Modifier,
  glyph: Glyph = Glyph.Refresh,
  loading: Boolean = false,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val shadowColor = if (c.dark) Color.Black.copy(alpha = 0.55f) else c.blue.copy(alpha = 0.4f)
  Box(
    modifier
      .pressLift(enabled && !loading)
      .size(50.dp)
      .alpha(if (enabled || loading) 1f else 0.45f)
      .shadow(12.dp, CircleShape, clip = false, ambientColor = shadowColor, spotColor = shadowColor)
      .clip(CircleShape)
      .background(c.primary)
      .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
      .semantics { this.contentDescription = contentDescription },
    contentAlignment = Alignment.Center,
  ) {
    if (loading) {
      CircularProgressIndicator(modifier = Modifier.size(18.dp), color = c.onPrimary, strokeWidth = 2.dp)
    } else {
      GlyphIcon(glyph, c.onPrimary, size = 19.dp)
    }
  }
}

/** A frosted pill used for the quick actions under the Mac card. */
@Composable
fun GlassPillButton(
  text: String,
  glyph: Glyph,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  loading: Boolean = false,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(50)
  Row(
    modifier
      .pressLift(enabled && !loading)
      .height(50.dp)
      .alpha(if (enabled && !loading) 1f else 0.45f)
      .clip(shape)
      .background(c.glass)
      .border(1.dp, c.border, shape)
      .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
      .padding(horizontal = 12.dp),
    horizontalArrangement = Arrangement.Center,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (loading) {
      CircularProgressIndicator(modifier = Modifier.size(15.dp), color = c.ink, strokeWidth = 2.dp)
    } else {
      GlyphIcon(glyph, c.ink, size = 16.dp)
    }
    Spacer(Modifier.width(7.dp))
    Text(text, color = c.ink, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
  }
}

/** A plain text action with an optional small leading glyph. */
@Composable
fun AnchorTextAction(
  text: String,
  modifier: Modifier = Modifier,
  color: Color? = null,
  icon: Glyph? = null,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val fg = color ?: c.ink
  Row(
    modifier
      .heightIn(min = 48.dp)
      .alpha(if (enabled) 1f else 0.45f)
      .clip(RoundedCornerShape(50))
      .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
      .padding(horizontal = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (icon != null) {
      GlyphIcon(icon, fg, size = 14.dp)
      Spacer(Modifier.width(6.dp))
    }
    Text(text = text, color = fg, fontSize = 13.5.sp, fontWeight = FontWeight.Medium, lineHeight = 18.sp)
  }
}

/** Header of a section inside the sheet. */
@Composable
fun SectionHeader(
  title: String,
  modifier: Modifier = Modifier,
  trailing: @Composable () -> Unit = {},
) {
  val c = LocalAnchorColors.current
  Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Text(
      text = title,
      color = c.ink,
      fontSize = 16.sp,
      fontWeight = FontWeight.SemiBold,
      letterSpacing = (-0.1).sp,
      modifier = Modifier.weight(1f),
    )
    trailing()
  }
}

/** A light, mono-typed field for addresses and codes. */
@Composable
fun AnchorField(
  value: String,
  onChange: (String) -> Unit,
  placeholder: String,
  modifier: Modifier = Modifier,
  error: Boolean = false,
  enabled: Boolean = true,
  keyboardType: KeyboardType = KeyboardType.Text,
  imeAction: ImeAction = ImeAction.Next,
  maxLength: Int = 64,
  letterSpacing: TextUnit = 0.sp,
  focusRequester: FocusRequester? = null,
  onIme: (() -> Unit)? = null,
) {
  val c = LocalAnchorColors.current
  var focused by remember { mutableStateOf(false) }
  val shape = RoundedCornerShape(18.dp)
  val borderColor = when {
    error -> c.ink.copy(alpha = 0.55f)
    focused -> c.accent
    else -> c.hairline
  }
  val borderWidth = if (focused || error) 1.5.dp else 1.dp
  val textStyle = TextStyle(
    color = c.ink,
    fontSize = 16.sp,
    fontFamily = FontFamily.Monospace,
    fontWeight = FontWeight.Medium,
    letterSpacing = letterSpacing,
  )
  BasicTextField(
    value = value,
    onValueChange = { if (it.length <= maxLength) onChange(it) },
    enabled = enabled,
    singleLine = true,
    textStyle = textStyle,
    cursorBrush = SolidColor(c.accent),
    keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = imeAction),
    keyboardActions = KeyboardActions(
      onNext = { onIme?.invoke() },
      onDone = { onIme?.invoke() },
      onGo = { onIme?.invoke() },
    ),
    modifier = modifier
      .onFocusChanged { focused = it.isFocused }
      .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
    decorationBox = { inner ->
      Box(
        Modifier
          .fillMaxWidth()
          .clip(shape)
          .background(if (error) c.pinkSoft else c.glassStrong)
          .border(borderWidth, borderColor, shape)
          .padding(horizontal = 16.dp, vertical = 15.dp),
      ) {
        if (value.isEmpty()) {
          Text(
            text = placeholder,
            color = c.muted.copy(alpha = 0.72f),
            fontSize = 16.sp,
            fontFamily = FontFamily.Monospace,
            letterSpacing = letterSpacing,
          )
        }
        inner()
      }
    },
  )
}

/** Gentle press lift for buttons, skipped when reduced motion is on. */
@Composable
fun Modifier.pressLift(enabled: Boolean = true): Modifier {
  val reduced = LocalReducedMotion.current
  var pressed by remember { mutableStateOf(false) }
  val scale by animateFloatAsState(
    targetValue = if (pressed && enabled && !reduced) 1.02f else 1f,
    animationSpec = spring(dampingRatio = 0.65f, stiffness = Spring.StiffnessMediumLow),
    label = "pressLift",
  )
  return this
    .pointerInput(enabled, reduced) {
      if (!enabled || reduced) return@pointerInput
      awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false)
        pressed = true
        try {
          waitForUpOrCancellation()
        } finally {
          pressed = false
        }
      }
    }
    .graphicsLayer {
      scaleX = scale
      scaleY = scale
    }
}

/** Soft horizontal shake for wrong codes and failed actions; skipped under reduced motion. */
@Composable
fun Modifier.shakeOn(key: Any?, amplitude: Dp = 7.dp): Modifier {
  val reduced = LocalReducedMotion.current
  val amp = with(LocalDensity.current) { amplitude.toPx() }
  val offset = remember { Animatable(0f) }
  LaunchedEffect(key) {
    if (key == null || reduced) {
      offset.snapTo(0f)
      return@LaunchedEffect
    }
    offset.snapTo(0f)
    val steps = listOf(1f, -0.82f, 0.58f, -0.34f, 0.16f, 0f)
    steps.forEachIndexed { index, step ->
      offset.animateTo(step * amp, tween(if (index == steps.lastIndex) 90 else 44))
    }
  }
  return graphicsLayer { translationX = offset.value }
}

/**
 * Swipe-left action row with a drag lift, threshold, spring back and accessible custom action.
 * The reveal sits behind the row; the foreground lifts 2% and gains a shadow while dragged.
 */
@Composable
fun SwipeActionRow(
  onAction: () -> Unit,
  actionLabel: String,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  glyph: Glyph = Glyph.Close,
  tint: Color? = null,
  backgroundColor: Color? = null,
  shape: Shape = RoundedCornerShape(12.dp),
  content: @Composable () -> Unit,
) {
  val c = LocalAnchorColors.current
  val reduced = LocalReducedMotion.current
  val actionColor = tint ?: c.primary
  val actionBg = actionColor.copy(alpha = if (c.dark) 0.22f else 0.14f)
  val foreground = backgroundColor ?: c.surface2
  val density = LocalDensity.current
  val maxSwipe = with(density) { 92.dp.toPx() }
  val threshold = maxSwipe * 0.55f
  var dragX by remember { mutableFloatStateOf(0f) }
  val scope = rememberCoroutineScope()

  fun settle(trigger: Boolean) {
    scope.launch {
      if (reduced) {
        dragX = 0f
        if (trigger) onAction()
        return@launch
      }
      if (trigger) {
        animate(
          initialValue = dragX,
          targetValue = if (dragX < 0f) -maxSwipe else maxSwipe,
          animationSpec = tween(100),
        ) { value, _ -> dragX = value }
        onAction()
      }
      animate(
        initialValue = dragX,
        targetValue = 0f,
        animationSpec = spring(dampingRatio = 0.62f, stiffness = Spring.StiffnessMediumLow),
      ) { value, _ -> dragX = value }
    }
  }

  Box(modifier.fillMaxWidth().clip(shape)) {
    Box(
      Modifier
        .matchParentSize()
        .background(if (dragX < -1f) actionBg else Color.Transparent, shape)
        .padding(end = AnchorSpacing.md),
      contentAlignment = Alignment.CenterEnd,
    ) {
      if (dragX < -1f) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          GlyphIcon(glyph, actionColor, size = 17.dp)
          Spacer(Modifier.width(AnchorSpacing.xs))
          Text(actionLabel, color = actionColor, style = AnchorType.label)
        }
      }
    }
    Box(
      Modifier
        .fillMaxWidth()
        .graphicsLayer {
          translationX = dragX
          val progress = (abs(dragX) / maxSwipe).coerceIn(0f, 1f)
          val lift = if (reduced) 0f else progress
          scaleX = 1f + lift * 0.02f
          scaleY = 1f + lift * 0.02f
          shadowElevation = lift * 16.dp.toPx()
          this.shape = shape
          clip = true
        }
        .background(if (dragX < -0.5f) foreground.copy(alpha = 0.98f) else Color.Transparent, shape)
        .pointerInput(enabled, reduced) {
          if (!enabled) return@pointerInput
          detectHorizontalDragGestures(
            onDragEnd = { settle(dragX <= -threshold) },
            onDragCancel = { settle(false) },
            onHorizontalDrag = { change, amount ->
              change.consume()
              val next = (dragX + amount).coerceIn(-maxSwipe, 0f)
              dragX = if (reduced) 0f else next
            },
          )
        }
        .semantics {
          customActions = listOf(
            CustomAccessibilityAction(actionLabel) {
              if (enabled) {
                onAction()
                true
              } else {
                false
              }
            },
          )
        },
    ) {
      content()
    }
  }
}
