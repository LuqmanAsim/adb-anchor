package local.adbanchor.mobile.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import local.adbanchor.mobile.AnchorClip
import local.adbanchor.mobile.AnchorViewModel

private fun clipPreview(text: String): String {
  val clean = text.replace(Regex("\\s+"), " ").trim()
  return if (clean.length > 180) clean.take(179) + "…" else clean.ifBlank { "(empty)" }
}

/** Copy a clip onto this phone's clipboard. Only ever called from a tap in the UI (or a notification action). */
private fun copyClipText(context: android.content.Context, text: String) {
  val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
  clipboard.setPrimaryClip(ClipData.newPlainText("ADB Anchor", text))
  Toast.makeText(context, "Copied to clipboard", Toast.LENGTH_SHORT).show()
}

@Composable
fun ClipboardCard(vm: AnchorViewModel) {
  val c = LocalAnchorColors.current
  val context = LocalContext.current
  val clipboardState = vm.state?.clipboard
  var draft by remember { mutableStateOf("") }

  GlassCard(
    shape = RoundedCornerShape(28.dp),
    contentPadding = PaddingValues(18.dp),
  ) {
    SectionHeader("Clipboard") {
      if (clipboardState?.enabled == true) {
        Text("Shared", color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
      }
    }
    if (clipboardState == null || !clipboardState.enabled) {
      Spacer(Modifier.height(10.dp))
      Text(
        text = "Clipboard sync is off. Turn it on in ADB Anchor on your Mac to see copied text here and send text back.",
        color = c.inkSoft,
        fontSize = 13.sp,
        lineHeight = 19.sp,
      )
      return@GlassCard
    }

    Spacer(Modifier.height(14.dp))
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
    Spacer(Modifier.height(10.dp))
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
    Spacer(Modifier.height(18.dp))
    Text("Recent clips", color = c.inkSoft, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    Spacer(Modifier.height(8.dp))
    if (history.isEmpty()) {
      Text("Nothing copied yet. Copy on your Mac or send text above.", color = c.muted, fontSize = 13.sp, lineHeight = 18.sp)
    } else {
      for (clip in history.take(12)) {
        ClipRow(clip, onCopy = { if (!clip.isImage) copyClipText(context, clip.text) })
        Spacer(Modifier.height(8.dp))
      }
    }
  }
}

@Composable
private fun ClipRow(clip: AnchorClip, onCopy: () -> Unit) {
  val c = LocalAnchorColors.current
  val shape = RoundedCornerShape(16.dp)
  val sourceLabel = if (clip.source == "phone") "Phone" else "Mac"
  Row(
    modifier = Modifier
      .fillMaxWidth()
      .clip(shape)
      .background(c.glassStrong)
      .border(1.dp, c.hairline, shape)
      .clickable(enabled = !clip.isImage, role = Role.Button, onClick = onCopy)
      .padding(horizontal = 13.dp, vertical = 11.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Column(Modifier.weight(1f)) {
      Text(
        text = if (clip.isImage) "Image" else clipPreview(clip.text),
        color = c.ink,
        fontSize = 14.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.Medium,
        maxLines = 3,
        overflow = TextOverflow.Ellipsis,
      )
      Spacer(Modifier.height(3.dp))
      Text(
        text = "$sourceLabel${if (clip.isImage) " · image" else " · tap to copy"}",
        color = c.muted,
        fontSize = 11.5.sp,
        fontWeight = FontWeight.Medium,
      )
    }
  }
}