package local.adbanchor.mobile

import android.content.Context

/** System follows the phone's light/dark setting; Light and Dark override it. */
enum class ThemeMode(val storageValue: String, val label: String) {
  SYSTEM("system", "System"),
  LIGHT("light", "Light"),
  DARK("dark", "Dark");

  companion object {
    fun fromStorage(value: String?): ThemeMode =
      entries.firstOrNull { it.storageValue == value } ?: SYSTEM
  }
}

/** Persists the chosen appearance, using the same simple SharedPreferences style as LinkStore. */
class ThemeStore(context: Context) {
  private val prefs = context.getSharedPreferences("anchor_settings", Context.MODE_PRIVATE)

  fun load(): ThemeMode = ThemeMode.fromStorage(prefs.getString(KEY_THEME, null))

  fun save(mode: ThemeMode) {
    prefs.edit().putString(KEY_THEME, mode.storageValue).apply()
  }

  companion object {
    private const val KEY_THEME = "theme_mode"
  }
}
