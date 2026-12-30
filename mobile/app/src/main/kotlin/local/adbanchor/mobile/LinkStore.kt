package local.adbanchor.mobile

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Stores every Mac this phone is linked to, migrating the old single-link prefs once. */
class LinkStore(context: Context) {
  private val prefs = context.getSharedPreferences("anchor_links", Context.MODE_PRIVATE)
  private val legacy = context.getSharedPreferences("anchor_link", Context.MODE_PRIVATE)

  fun load(): List<Link> {
    migrateLegacy()
    val raw = prefs.getString(KEY_LINKS, null) ?: return emptyList()
    return try {
      val array = JSONArray(raw)
      val out = mutableListOf<Link>()
      for (i in 0 until array.length()) {
        val o = array.optJSONObject(i) ?: continue
        val host = o.optString("host", "")
        val token = o.optString("token", "")
        if (host.isBlank() || token.isBlank()) continue
        val id = o.optString("id", "").ifBlank { UUID.randomUUID().toString() }
        out.add(
          Link(
            id = id,
            host = host,
            port = o.optInt("port", 47824),
            token = token,
            macName = o.optString("macName", ""),
          )
        )
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  fun activeId(): String? = prefs.getString(KEY_ACTIVE, null)

  fun activeLink(): Link? {
    val all = load()
    if (all.isEmpty()) return null
    val id = activeId()
    return all.firstOrNull { it.id == id } ?: all.first()
  }

  fun save(links: List<Link>, activeId: String?) {
    migrateLegacy()
    val array = JSONArray()
    for (link in links) {
      array.put(
        JSONObject()
          .put("id", link.id)
          .put("macName", link.macName)
          .put("host", link.host)
          .put("port", link.port)
          .put("token", link.token)
      )
    }
    val editor = prefs.edit().putString(KEY_LINKS, array.toString())
    if (activeId != null) editor.putString(KEY_ACTIVE, activeId) else editor.remove(KEY_ACTIVE)
    editor.apply()
  }

  fun remove(id: String): List<Link> {
    val all = load()
    val remaining = all.filterNot { it.id == id }
    val current = activeId()
    val nextActive = when {
      remaining.isEmpty() -> null
      current != null && current != id && remaining.any { it.id == current } -> current
      else -> remaining.first().id
    }
    save(remaining, nextActive)
    return remaining
  }

  fun setActive(id: String?) {
    val editor = prefs.edit()
    if (id != null) editor.putString(KEY_ACTIVE, id) else editor.remove(KEY_ACTIVE)
    editor.apply()
  }

  private fun migrateLegacy() {
    if (prefs.contains(KEY_LINKS)) return
    val host = legacy.getString("host", null)
    val token = legacy.getString("token", null)
    val migrated = if (!host.isNullOrBlank() && !token.isNullOrBlank()) {
      listOf(
        Link(
          id = UUID.randomUUID().toString(),
          host = host,
          port = legacy.getInt("port", 47824),
          token = token,
          macName = legacy.getString("macName", "") ?: "",
        )
      )
    } else {
      emptyList()
    }
    val array = JSONArray()
    for (link in migrated) {
      array.put(
        JSONObject()
          .put("id", link.id)
          .put("macName", link.macName)
          .put("host", link.host)
          .put("port", link.port)
          .put("token", link.token)
      )
    }
    val editor = prefs.edit().putString(KEY_LINKS, array.toString())
    if (migrated.isNotEmpty()) editor.putString(KEY_ACTIVE, migrated.first().id)
    editor.apply()
    if (legacy.getAll().isNotEmpty()) {
      legacy.edit().clear().apply()
    }
  }

  companion object {
    private const val KEY_LINKS = "links"
    private const val KEY_ACTIVE = "active_id"
  }
}
