package local.adbanchor.mobile.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import local.adbanchor.mobile.AnchorApi
import local.adbanchor.mobile.AnchorClip
import local.adbanchor.mobile.AnchorViewModel
import java.io.File

private fun clipPreview(text: String): String {
  val clean = text.replace(Regex("\\s+"), " ").trim()
  return if (clean.length > 180) clean.take(179) + "…" else clean.ifBlank { "(empty)" }
}

/** Copy a text clip onto this phone's clipboard. Only ever called from a tap in the UI (or a notification action). */
private fun copyClipText(context: Context, vm: AnchorViewModel, text: String) {
  val clipboard = context.getSystemService(ClipboardManager::class.java)
  if (clipboard == null) {
    vm.showToast("Clipboard isn't available on this phone.", "error")
    return
  }
  clipboard.setPrimaryClip(ClipData.newPlainText("ADB Anchor", text))
  vm.showToast("Copied to clipboard", "ok")
}

/** Copy an image clip as a content URI backed by our FileProvider. Only ever called from a tap in the UI. */
private suspend fun copyImageClip(context: Context, vm: AnchorViewModel, api: AnchorApi, clip: AnchorClip) {
  val link = vm.link ?: return
  try {
    val bytes = withContext(Dispatchers.IO) { api.clipBytes(link, clip.id) }
    val dir = File(context.cacheDir, "clip-images").apply { mkdirs() }
    val file = File(dir, "${clip.id}.png")
    withContext(Dispatchers.IO) { file.writeBytes(bytes) }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val clipboard = context.getSystemService(ClipboardManager::class.java)
    if (clipboard == null) {
      vm.showToast("Clipboard isn't available on this phone.", "error")
      return
    }
    clipboard.setPrimaryClip(ClipData.newUri(context.contentResolver, "ADB Anchor image", uri))
    vm.showToast("Image copied to clipboard", "ok")
  } catch (_: Exception) {
    vm.showToast("Couldn't copy that image.", "error")
  }
}

@Composable
fun ClipboardCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val clipboardState = vm.state?.clipboard
  val api = remember { AnchorApi() }
  val scope = rememberCoroutineScope()
  var draft by remember { mutableStateOf("") }

  GlassCard {
    SectionHeader("Shared clipboard") {
      val on = clipboardState?.enabled == true
      Row(
        modifier = Modifier
          .clip(RoundedCornerShape(50))
          .background(if (on) c.successSoft else c.glass)
          .border(1.dp, if (on) c.success.copy(alpha = 0.25f) else c.border, RoundedCornerShape(50))
          .padding(horizontal = 9.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          Modifier
            .size(6.dp)
            .clip(RoundedCornerShape(50))
            .background(if (on) c.success else c.muted),
        )
        Spacer(Modifier.width(5.dp))
        Text(
          text = if (on) "On" else "Off",
          color = if (on) c.success else c.muted,
          style = AnchorType.caption,
          fontWeight = FontWeight.SemiBold,
        )
      }
    }
    if (clipboardState == null || !clipboardState.enabled) {
      Spacer(Modifier.height(AnchorSpacing.sm))
      Text(
        text = "Clipboard sync is off. Turn it on in ADB Anchor on your Mac to see copied text and images here and send text back.",
        color = c.inkSoft,
        style = AnchorType.body,
      )
      Spacer(Modifier.height(AnchorSpacing.sm))
      Text(
        text = "Your clips stay on your local Wi-Fi. Nothing is uploaded anywhere.",
        color = c.muted,
        style = AnchorType.caption,
      )
      return@GlassCard
    }

    Spacer(Modifier.height(AnchorSpacing.md))
    AnchorField(
      value = draft,
      onChange = { draft = it },
      placeholder = "Text to send to your Mac",
      maxLength = 2000,
      imeAction = ImeAction.Done,
      onIme = {
        if (draft.isNotBlank()) {
          vm.sendClipboard(draft)
          draft = ""
        }
      },
    )
    Spacer(Modifier.height(AnchorSpacing.sm))
    AnchorButton(
      text = "Send to Mac",
      modifier = Modifier.fillMaxWidth(),
      enabled = draft.isNotBlank(),
      onClick = {
        vm.sendClipboard(draft)
        draft = ""
      },
    )

    val history = clipboardState.history
    Spacer(Modifier.height(AnchorSpacing.lg))
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text(
        text = "Recent clips",
        color = c.ink,
        style = AnchorType.headline,
        modifier = Modifier.weight(1f),
      )
      Text("Tap or swipe left", color = c.muted, style = AnchorType.caption)
    }
    Spacer(Modifier.height(AnchorSpacing.sm))
    if (history.isEmpty()) {
      Text(
        text = "Nothing copied yet. Copy on your Mac or send text above.",
        color = c.muted,
        style = AnchorType.body,
      )
    } else {
      for ((index, clip) in history.take(12).withIndex()) {
        if (index > 0) Spacer(Modifier.height(AnchorSpacing.sm))
        ClipRow(
          clip = clip,
          vm = vm,
          api = api,
          onCopy = {
            if (clip.isImage) {
              scope.launch { copyImageClip(context, vm, api, clip) }
            } else {
              copyClipText(context, vm, clip.text)
            }
          },
        )
      }
    }
  }
}

@Composable
private fun ClipRow(
  clip: AnchorClip,
  vm: AnchorViewModel,
  api: AnchorApi,
  onCopy: () -> Unit,
) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(12.dp)
  val sourceLabel = if (clip.source == "phone") "Phone" else "Mac"
  val link = vm.link
  val bitmap by produceState<ImageBitmap?>(initialValue = null, clip.id, link?.token) {
    value = if (clip.isImage && link != null) {
      try {
        val bytes = withContext(Dispatchers.IO) { api.clipBytes(link, clip.id) }
        withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
      } catch (_: Exception) {
        null
      }
    } else {
      null
    }
  }
  SwipeActionRow(
    onAction = onCopy,
    actionLabel = if (clip.isImage) "Copy image" else "Copy",
    glyph = Glyph.Clipboard,
    tint = c.primary,
    backgroundColor = c.glassStrong,
    shape = shape,
  ) {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .clip(shape)
        .background(c.glassStrong)
        .border(1.dp, c.hairline, shape)
        .clickable(role = Role.Button, onClick = onCopy)
        .semantics {
          contentDescription = if (clip.isImage) {
            "Image clip from $sourceLabel. Tap or swipe left to copy."
          } else {
            "Text clip from $sourceLabel. Tap or swipe left to copy."
          }
        }
        .padding(12.dp),
    ) {
      if (clip.isImage) {
        val loaded = bitmap
        if (loaded != null) {
          Image(
            bitmap = loaded,
            contentDescription = "Clipboard image",
            modifier = Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(10.dp)),
            contentScale = ContentScale.Crop,
          )
        } else {
          Box(
            modifier = Modifier.fillMaxWidth().height(90.dp).clip(RoundedCornerShape(10.dp)).background(c.glass),
            contentAlignment = Alignment.Center,
          ) {
            CircularProgressIndicator(modifier = Modifier.size(20.dp), color = c.accent, strokeWidth = 2.dp)
          }
        }
        Spacer(Modifier.height(AnchorSpacing.sm))
      } else {
        Row(verticalAlignment = Alignment.Top) {
          Box(
            Modifier
              .padding(top = 1.dp)
              .size(28.dp)
              .clip(RoundedCornerShape(8.dp))
              .background(c.accentSoft),
            contentAlignment = Alignment.Center,
          ) {
            GlyphIcon(Glyph.Clipboard, c.primary, size = 14.dp)
          }
          Spacer(Modifier.width(10.dp))
          Text(
            text = clipPreview(clip.text),
            color = c.ink,
            style = AnchorType.bodyStrong,
            fontWeight = FontWeight.Normal,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
          )
        }
        Spacer(Modifier.height(AnchorSpacing.sm))
      }
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
          text = "$sourceLabel · ${if (clip.isImage) "image" else "text"}",
          color = c.muted,
          style = AnchorType.caption,
          modifier = Modifier.weight(1f),
        )
        Text(
          text = "Tap to copy",
          color = c.primary,
          style = AnchorType.caption,
          fontWeight = FontWeight.SemiBold,
        )
      }
    }
  }
}
