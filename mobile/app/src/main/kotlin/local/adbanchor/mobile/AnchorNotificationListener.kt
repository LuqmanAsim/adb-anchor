package local.adbanchor.mobile

import android.app.Notification
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/** In-memory map of replyable notification actions, keyed by notification key -> action index. */
object PhoneReplyActions {
  private val targets = ConcurrentHashMap<String, Map<Int, Notification.Action>>()

  fun store(key: String, actions: Map<Int, Notification.Action>) {
    if (actions.isEmpty()) targets.remove(key) else targets[key] = actions
  }

  fun forget(key: String) {
    targets.remove(key)
  }

  /** Fill in the RemoteInput results and deliver the action, the same way Android's own reply UI does. */
  fun send(context: Context, key: String, index: Int, text: String): Pair<Boolean, String?> {
    val action = targets[key]?.get(index) ?: return false to "That notification can’t be replied to anymore."
    val inputs = action.remoteInputs
    if (inputs == null || inputs.isEmpty()) return false to "That notification doesn’t accept replies."
    return try {
      val results = android.os.Bundle()
      for (input in inputs) results.putCharSequence(input.resultKey, text)
      val intent = Intent()
      android.app.RemoteInput.addResultsToIntent(inputs, intent, results)
      action.actionIntent.send(context, 0, intent)
      true to null
    } catch (e: Exception) {
      false to (e.message ?: "Android didn’t accept the reply.")
    }
  }
}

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
      PhoneReplyActions.forget(key)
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
    val key = sbn.key ?: ""
    val replyActions = HashMap<Int, Notification.Action>()
    actions.forEachIndexed { index, action ->
      if (action.remoteInputs?.isNotEmpty() == true) replyActions[index] = action
    }
    PhoneReplyActions.store(key, replyActions)
    val firstReplyIndex = replyActions.keys.minOrNull()
    val firstReplyAction = firstReplyIndex?.let { replyActions[it] }
    val replyLabel = firstReplyAction?.title?.toString()?.trim().orEmpty()
    val conversation = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()?.trim().orEmpty()
    val isReply = extras.getBoolean("android.isReply", false)
    val body = JSONObject()
      .put("type", "notify-post")
      .put("key", key)
      .put("package", pkg)
      .put("appLabel", appLabel)
      .put("title", title)
      .put("text", text)
      .put("when", n.`when`)
      .put("category", category)
      .put("ongoing", flags and Notification.FLAG_ONGOING_EVENT != 0)
      .put("isClearable", flags and Notification.FLAG_ONGOING_EVENT == 0)
      .put("hasReply", replyActions.isNotEmpty())
      .put("isReply", isReply)
    if (replyActions.isNotEmpty()) {
      body.put("replyIndex", firstReplyIndex ?: 0)
      if (replyLabel.isNotEmpty()) body.put("replyLabel", replyLabel)
    }
    if (conversation.isNotEmpty()) body.put("conversation", conversation)
    PhoneNotificationForwarder.send(applicationContext, body)
  }
}