package local.adbanchor.mobile

import java.net.URI
import java.net.URLDecoder

/** The contents of a phone-link QR from ADB Anchor on the Mac. */
data class LinkQr(
  val host: String,
  val port: Int,
  val code: String,
  val name: String,
)

/**
 * Parses `adbanchor://link?host=<lan-ip>&port=<port>&code=<6 digits>&name=<mac>`.
 * Returns null for anything that isn't a valid ADB Anchor phone-link QR.
 */
fun parseLinkQr(raw: String): LinkQr? {
  val text = raw.trim()
  if (text.isEmpty()) return null
  return try {
    val uri = URI(text)
    if (!uri.scheme.equals("adbanchor", ignoreCase = true)) return null
    if (!uri.host.equals("link", ignoreCase = true)) return null
    val params = mutableMapOf<String, String>()
    uri.rawQuery?.split('&')?.forEach { part ->
      if (part.isBlank()) return@forEach
      val eq = part.indexOf('=')
      val key = URLDecoder.decode(if (eq >= 0) part.substring(0, eq) else part, "UTF-8")
      val value = URLDecoder.decode(if (eq >= 0) part.substring(eq + 1) else "", "UTF-8")
      params[key] = value
    }
    val host = params["host"]?.trim().orEmpty()
    val port = params["port"]?.trim()?.toIntOrNull() ?: 47824
    val code = params["code"]?.trim().orEmpty()
    val name = params["name"]?.trim().orEmpty()
    if (host.isBlank() || host.contains('/') || host.contains(' ') || port !in 1..65535) return null
    if (!Regex("^\\d{6}$").matches(code)) return null
    LinkQr(host = host, port = port, code = code, name = name)
  } catch (_: Exception) {
    null
  }
}
