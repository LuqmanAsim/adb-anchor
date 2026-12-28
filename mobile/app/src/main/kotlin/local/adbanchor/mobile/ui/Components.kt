package local.adbanchor.mobile.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The ADB Anchor mark: a green tile with a small radio signal on it. */
@Composable
fun BrandMark(size: Dp = 28.dp) {
  val c = LocalAnchorColors.current
  Canvas(Modifier.size(size)) {
    val s = this.size.minDimension
    drawRoundRect(color = c.green, cornerRadius = CornerRadius(s * 0.28f, s * 0.28f))
    val stroke = Stroke(width = s * 0.085f, cap = StrokeCap.Round)
    val cx = s / 2f
    val cy = s * 0.66f
    for (r in floatArrayOf(0.22f, 0.37f)) {
      drawArc(
        color = c.onGreen,
        startAngle = 200f,
        sweepAngle = 140f,
        useCenter = false,
        topLeft = Offset(cx - s * r, cy - s * r),
        size = Size(s * r * 2f, s * r * 2f),
        style = stroke,
      )
    }
    drawCircle(color = c.onGreen, radius = s * 0.065f, center = Offset(cx, s * 0.685f))
  }
}

/** A quiet horizontal rule that matches the hairline borders. */
@Composable
fun Hairline(modifier: Modifier = Modifier) {
  val c = LocalAnchorColors.current
  Box(modifier.fillMaxWidth().height(1.dp).background(c.hairline))
}

/**
 * The same pill switch as the Mac app: green when on, grey when off.
 * The Wi-Fi lane uses it directly so the state is obvious at a glance.
 */
@Composable
fun AnchorSwitch(
  checked: Boolean,
  enabled: Boolean,
  modifier: Modifier = Modifier,
  onChange: (Boolean) -> Unit,
) {
  val c = LocalAnchorColors.current
  val track by animateColorAsState(if (checked) c.green else c.track, label = "switchTrack")
  val knob by animateColorAsState(if (checked) c.onGreen else c.muted, label = "switchKnob")
  val offset by animateDpAsState(if (checked) 23.dp else 3.dp, label = "switchKnobOffset")
  Box(
    modifier
      .size(width = 48.dp, height = 28.dp)
      .alpha(if (enabled) 1f else 0.45f)
      .clip(RoundedCornerShape(50))
      .background(track)
      .border(1.dp, if (checked) Color.Transparent else c.hairline, RoundedCornerShape(50))
      .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange),
  ) {
    Box(Modifier.offset(x = offset, y = 3.dp).size(22.dp).clip(CircleShape).background(knob))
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
    danger -> c.red
    primary -> c.green
    else -> c.surface
  }
  val fg = when {
    danger -> if (c.dark) Color(0xFF1B0F0D) else Color.White
    primary -> c.onGreen
    else -> c.ink
  }
  val shape = RoundedCornerShape(15.dp)
  Row(
    modifier
      .height(52.dp)
      .alpha(if (enabled && !loading) 1f else 0.55f)
      .clip(shape)
      .background(bg)
      .then(if (primary || danger) Modifier else Modifier.border(1.dp, c.hairline, shape))
      .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
      .padding(horizontal = 16.dp),
    horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (loading) {
      CircularProgressIndicator(modifier = Modifier.size(16.dp), color = fg, strokeWidth = 2.dp)
      Spacer(Modifier.width(9.dp))
    }
    Text(text, color = fg, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.1.sp)
  }
}

/** A plain text link, used for the quieter actions. */
@Composable
fun AnchorTextAction(
  text: String,
  modifier: Modifier = Modifier,
  color: Color? = null,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val c = LocalAnchorColors.current
  Text(
    text = text,
    color = color ?: c.green,
    fontSize = 13.5.sp,
    fontWeight = FontWeight.Medium,
    lineHeight = 18.sp,
    modifier = modifier
      .alpha(if (enabled) 1f else 0.45f)
      .clip(RoundedCornerShape(10.dp))
      .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
      .padding(horizontal = 10.dp, vertical = 9.dp),
  )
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
  val shape = RoundedCornerShape(15.dp)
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
    cursorBrush = SolidColor(c.green),
    keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = imeAction),
    keyboardActions = KeyboardActions(
      onNext = { onIme?.invoke() },
      onDone = { onIme?.invoke() },
      onGo = { onIme?.invoke() },
    ),
    modifier = modifier.then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
    decorationBox = { inner ->
      Box(
        Modifier
          .fillMaxWidth()
          .clip(shape)
          .background(c.surface)
          .border(1.dp, if (error) c.red else c.hairline, shape)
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
