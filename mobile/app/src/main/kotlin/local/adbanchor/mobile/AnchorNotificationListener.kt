package local.adbanchor.mobile

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Posts notification forwards to /m/action without needing the visible UI. */
object PhoneNotificationForwarder {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val api = AnchorApi()

  fun send(context: Context, body: JSONObject) {
    val link = try { LinkStore(context.applicationContext).activeLink() } catch (_: Exception) { null } ?: return
    scope.launch {
      try { api.rawAction(link, body) } catch (_: Exception) {}
    }
  }
}

/**
 * Forwards phone notifications to the Mac while the person has granted notification access.
 * Group summaries, media/progress/service noise, our own app and empty notifications stay put.
 */
class AnchorNotificationListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    try { forwardPost(sbn) } catch (_: Exception) {}
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    if (sbn == null) return
    try {
      val key = sbn.key ?: return
      PhoneNotificationForwarder.send(
        applicationContext,
        JSONObject().put("type", "notify-remove").put("key", key),
      )
    } catch (_: Exception) {}
  }

  private fun forwardPost(sbn: StatusBarNotification) {
    val pkg = sbn.packageName ?: return
    if (pkg == packageName || pkg == "android") return
    val n = sbn.notification ?: return
    val flags = n.flags
    if (flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    val category = n.category ?: ""
    if (category == Notification.CATEGORY_TRANSPORT ||
      category == Notification.CATEGORY_PROGRESS ||
      category == Notification.CATEGORY_SERVICE
    ) return
    val extras = n.extras
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = (extras.getCharSequence(Notification.EXTRA_TEXT)
      ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT))?.toString()?.trim().orEmpty()
    if (title.isEmpty() && text.isEmpty()) return
    val appLabel = try {
      packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (_: Exception) {
      pkg
    }
    val actions = n.actions ?: emptyArray()
    val hasReply = actions.any { it.remoteInputs?.isNotEmpty() == true }
    val body = JSONObject()
      .put("type", "notify-post")
      .put("key", sbn.key ?: "")
      .put("package", pkg)
      .put("appLabel", appLabel)
      .put("title", title)
      .put("text", text)
      .put("when", n.`when`)
      .put("category", category)
      .put("ongoing", flags and Notification.FLAG_ONGOING_EVENT != 0)
      .put("isClearable", flags and Notification.FLAG_ONGOING_EVENT == 0)
      .put("hasReply", hasReply)
    PhoneNotificationForwarder.send(applicationContext, body)
  }
}