package local.adbanchor.mobile.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.view.Surface
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import local.adbanchor.mobile.AnchorViewModel
import local.adbanchor.mobile.parseLinkQr
import java.util.concurrent.Executors

/** Camera scanner for the Mac's phone-link QR (`adbanchor://link?...`). */
@Composable
fun QrScanScreen(vm: AnchorViewModel, onClose: () -> Unit) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  BackHandler(onBack = onClose)
  fun cameraGranted(): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

  var hasPermission by remember { mutableStateOf(cameraGranted()) }
  var asked by rememberSaveable { mutableStateOf(false) }
  var locked by remember { mutableStateOf(false) }
  var scanMessage by remember { mutableStateOf<String?>(null) }
  val lastRejectedAt = remember { longArrayOf(0L) }
  val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    asked = true
    hasPermission = granted
  }

  // A scanned QR that links successfully closes the scanner and reveals the linked Mac.
  LaunchedEffect(locked, vm.linking, vm.linkError, vm.link) {
    if (locked && !vm.linking && vm.linkError == null && vm.link != null) onClose()
  }

  // Refresh permission state after returning from the system settings screen.
  DisposableEffect(lifecycleOwner) {
    val observer = LifecycleEventObserver { _, event ->
      if (event == Lifecycle.Event.ON_RESUME) hasPermission = cameraGranted()
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .systemBarsPadding()
      .navigationBarsPadding()
      .padding(horizontal = 20.dp),
  ) {
    Spacer(Modifier.height(12.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      BrandMark(32.dp)
      Spacer(Modifier.width(10.dp))
      Text(
        text = "Scan QR code",
        color = c.ink,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.2).sp,
        modifier = Modifier.weight(1f),
      )
      AnchorTextAction(text = "Back", color = c.inkSoft, onClick = onClose)
    }
    Spacer(Modifier.height(16.dp))

    if (!hasPermission) {
      GlassCard(
        shape = RoundedCornerShape(28.dp),
        contentPadding = PaddingValues(20.dp),
      ) {
        TitleRow("Camera access", if (asked) "Camera permission is off" else "Allow camera to scan the QR code")
        Spacer(Modifier.height(10.dp))
        Text(
          text = if (asked) {
            "You can still link by typing the Mac address and 6-digit code shown in ADB Anchor on your Mac."
          } else {
            "Point your camera at the phone-link QR in the Mac's “Share as QR code” dialog. Camera frames are only used to read the code and never leave this phone."
          },
          color = c.inkSoft,
          fontSize = 14.sp,
          lineHeight = 20.sp,
        )
        Spacer(Modifier.height(18.dp))
        if (!asked) {
          AnchorButton(
            text = "Allow camera",
            modifier = Modifier.fillMaxWidth(),
            onClick = { launcher.launch(Manifest.permission.CAMERA) },
          )
          Spacer(Modifier.height(10.dp))
        } else {
          AnchorButton(
            text = "Open Settings",
            primary = false,
            modifier = Modifier.fillMaxWidth(),
            onClick = {
              try {
                context.startActivity(
                  Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
                )
              } catch (_: Exception) {
              }
            },
          )
          Spacer(Modifier.height(10.dp))
        }
        AnchorButton(
          text = "Enter code manually",
          primary = false,
          modifier = Modifier.fillMaxWidth(),
          onClick = onClose,
        )
      }
      Spacer(Modifier.height(16.dp))
      Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.Top) {
        GlyphIcon(Glyph.Lock, c.muted, size = 14.dp)
        Spacer(Modifier.width(8.dp))
        Text(
          text = "The manual address and access code fields are always available if you'd rather not use the camera.",
          color = c.muted,
          fontSize = 12.5.sp,
          lineHeight = 18.sp,
          modifier = Modifier.weight(1f),
        )
      }
      return@Column
    }

    // Camera preview with a soft square guide over it.
    Box(
      modifier = Modifier
        .fillMaxWidth()
        .weight(1f)
        .clip(RoundedCornerShape(28.dp))
        .background(Color.Black),
      contentAlignment = Alignment.Center,
    ) {
      QrCameraPreview(
        onText = { raw ->
          if (!locked) {
            val parsed = parseLinkQr(raw)
            if (parsed == null) {
              val now = SystemClock.elapsedRealtime()
              if (now - lastRejectedAt[0] > 2500L) {
                lastRejectedAt[0] = now
                scanMessage = "That QR code isn't an ADB Anchor link."
              }
            } else {
              locked = true
              scanMessage = "Linking to ${parsed.name.ifBlank { parsed.host }}…"
              vm.linkWithQr(parsed.host, parsed.port, parsed.code, parsed.name)
            }
          }
        },
        modifier = Modifier.fillMaxSize(),
      )
      Box(
        modifier = Modifier
          .size(210.dp)
          .border(2.dp, Color.White.copy(alpha = 0.82f), RoundedCornerShape(26.dp)),
      )
      if (locked) {
        Box(
          modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.48f)),
          contentAlignment = Alignment.Center,
        ) {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (vm.linking) {
              CircularProgressIndicator(color = Color.White, strokeWidth = 2.5.dp, modifier = Modifier.size(30.dp))
              Spacer(Modifier.height(12.dp))
            }
            Text(
              text = if (vm.linking) "Linking…" else if (vm.linkError != null) "Couldn't link" else "QR code found",
              color = Color.White,
              fontSize = 15.sp,
              fontWeight = FontWeight.SemiBold,
            )
          }
        }
      }
    }

    Spacer(Modifier.height(14.dp))
    val message = scanMessage
    if (message != null && (!locked || vm.linking)) {
      Text(
        text = message,
        color = c.inkSoft,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Medium,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
      )
      Spacer(Modifier.height(8.dp))
    }

    val err = vm.linkError
    if (locked && err != null && !vm.linking) {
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
      Spacer(Modifier.height(10.dp))
      AnchorButton(
        text = "Try another QR code",
        modifier = Modifier.fillMaxWidth(),
        onClick = {
          locked = false
          scanMessage = null
          vm.clearLinkError()
        },
      )
      Spacer(Modifier.height(10.dp))
    }

    if (!locked) {
      Text(
        text = "Point the camera at the QR code in ADB Anchor on your Mac. It's under “Phone app…” → “Share as QR code”.",
        color = c.inkSoft,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp),
      )
      Spacer(Modifier.height(12.dp))
    }

    AnchorButton(
      text = "Enter code manually",
      primary = false,
      modifier = Modifier.fillMaxWidth(),
      onClick = onClose,
    )
    Spacer(Modifier.height(14.dp))
  }
}

@Composable
private fun TitleRow(title: String, subtitle: String) {
  val c = LocalAnchorColors.current
  Row(verticalAlignment = Alignment.CenterVertically) {
    Box(
      Modifier.size(38.dp).clip(RoundedCornerShape(50)).background(c.blueSoft),
      contentAlignment = Alignment.Center,
    ) {
      GlyphIcon(Glyph.Camera, c.ink, size = 18.dp)
    }
    Spacer(Modifier.width(12.dp))
    Column(Modifier.weight(1f)) {
      Text(title, color = c.ink, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
      Text(subtitle, color = c.ink, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp)
    }
  }
}

@Composable
private fun QrCameraPreview(onText: (String) -> Unit, modifier: Modifier = Modifier) {
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  val previewView = remember {
    PreviewView(context).apply {
      scaleType = PreviewView.ScaleType.FILL_CENTER
      implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    }
  }
  val mainExecutor = remember(context) { ContextCompat.getMainExecutor(context) }
  val analysisExecutor = remember { Executors.newSingleThreadExecutor() }
  val gate = remember { DecodeGate() }
  val analyzer = remember { QrAnalyzer(gate) { raw -> onText(raw) } }

  DisposableEffect(lifecycleOwner) {
    var provider: ProcessCameraProvider? = null
    var cancelled = false
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (cancelled) return@addListener
      try {
        val p = future.get()
        provider = p
        val rotation = previewView.display?.rotation ?: Surface.ROTATION_0
        val preview = Preview.Builder().build().also {
          it.setSurfaceProvider(previewView.surfaceProvider)
        }
        val analysis = ImageAnalysis.Builder()
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
          .setTargetRotation(rotation)
          .build()
        analysis.setAnalyzer(analysisExecutor, analyzer)
        p.unbindAll()
        p.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
      } catch (_: Exception) {
        // Camera unavailable; manual code entry stays available below.
      }
    }, mainExecutor)
    onDispose {
      cancelled = true
      try {
        provider?.unbindAll()
      } catch (_: Exception) {
      }
      analysisExecutor.shutdown()
    }
  }

  AndroidView(factory = { previewView }, modifier = modifier)
}

private class DecodeGate {
  private var lastText: String? = null
  private var lastAt = 0L

  fun accept(text: String): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (text == lastText && now - lastAt < 1200L) return false
    lastText = text
    lastAt = now
    return true
  }
}

private class QrAnalyzer(
  private val gate: DecodeGate,
  private val onText: (String) -> Unit,
) : ImageAnalysis.Analyzer {
  private val reader = MultiFormatReader().apply {
    setHints(
      mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        DecodeHintType.TRY_HARDER to true,
      )
    )
  }

  override fun analyze(image: ImageProxy) {
    try {
      val w = image.width
      val h = image.height
      if (w <= 0 || h <= 0) return
      val plane = image.planes[0]
      if (plane.buffer.remaining() <= 0) return
      val buffer = plane.buffer.duplicate()
      buffer.rewind()
      val rowStride = plane.rowStride
      val pixelStride = plane.pixelStride.coerceAtLeast(1)
      val y = ByteArray(w * h)
      if (pixelStride == 1 && rowStride == w) {
        buffer.get(y, 0, minOf(y.size, buffer.remaining()))
      } else {
        val rowBuf = ByteArray(maxOf(rowStride, w * pixelStride))
        var offset = 0
        for (row in 0 until h) {
          val start = row * rowStride
          if (start >= buffer.limit()) break
          buffer.position(start)
          val remaining = minOf(rowStride, buffer.remaining())
          if (remaining <= 0) break
          buffer.get(rowBuf, 0, remaining)
          if (pixelStride == 1) {
            System.arraycopy(rowBuf, 0, y, offset, minOf(w, remaining))
          } else {
            for (col in 0 until w) {
              val idx = col * pixelStride
              if (idx < remaining) y[offset + col] = rowBuf[idx]
            }
          }
          offset += w
        }
      }
      val rotated = rotateY(y, w, h, image.imageInfo.rotationDegrees)
      val source = PlanarYUVLuminanceSource(
        rotated.data,
        rotated.width,
        rotated.height,
        0,
        0,
        rotated.width,
        rotated.height,
        false,
      )
      val bitmap = BinaryBitmap(HybridBinarizer(source))
      val result = try {
        reader.decodeWithState(bitmap)
      } finally {
        reader.reset()
      }
      val text = result.text
      if (!text.isNullOrBlank() && gate.accept(text)) onText(text)
    } catch (_: Exception) {
      // No QR in this frame.
    } finally {
      image.close()
    }
  }
}

private data class RotatedY(val data: ByteArray, val width: Int, val height: Int)

private fun rotateY(src: ByteArray, w: Int, h: Int, degrees: Int): RotatedY {
  return when (((degrees % 360) + 360) % 360) {
    90 -> {
      val out = ByteArray(w * h)
      for (y in 0 until h) {
        for (x in 0 until w) {
          out[x * h + (h - 1 - y)] = src[y * w + x]
        }
      }
      RotatedY(out, h, w)
    }
    180 -> {
      val out = ByteArray(w * h)
      for (y in 0 until h) {
        for (x in 0 until w) {
          out[(h - 1 - y) * w + (w - 1 - x)] = src[y * w + x]
        }
      }
      RotatedY(out, w, h)
    }
    270 -> {
      val out = ByteArray(w * h)
      for (y in 0 until h) {
        for (x in 0 until w) {
          out[(w - 1 - x) * h + y] = src[y * w + x]
        }
      }
      RotatedY(out, h, w)
    }
    else -> RotatedY(src, w, h)
  }
}
