# Show HN draft

**Title:** Show HN: ADB Anchor – macOS app that keeps Android ADB connected over USB and Wi-Fi

**Body:**

I built ADB Anchor after losing the ADB link every time my phone was still plugged in but macOS had quietly dropped it from `adb devices`. It's a small macOS menu bar app and local Node helper (zero npm dependencies) that watches the connection and repairs it automatically: it restarts ADB when macOS still sees the USB phone, re-dials dropped Wi-Fi links, and shows plain-language diagnostics for things like changed Wi-Fi ports, lost pairing, and port 5037 conflicts.

A few things that make it a bit different:

- **It repairs instead of only reporting.** USB rescues and Wi-Fi reconnects happen in the background every few seconds.
- **Phone companion over direct Wi-Fi.** The Android app talks to the Mac out of band from ADB, so it still shows connection health, alerts and controls while ADB itself is down.
- **One place for the usual chores:** screenshot, screen recording to MP4, drag-and-drop APK install, a one-click scrcpy mirror, and quick actions (wireless debugging, developer options, stay awake, reboot).
- **Agent-friendly:** a zero-dependency CLI (`adbanchor`) and an MCP server let Claude Code, Codex or Cursor inspect devices, wait for connections, install APKs, capture screenshots and run phone actions.

It requires macOS 12+, Node 18+ and `adb` on PATH (or in `~/Library/Android/sdk/platform-tools`). The release zip is a self-contained app bundle; `scrcpy` is optional for mirroring. The Android companion and both agent interfaces are optional too — the core app works without them.

Download: https://github.com/LuqmanAsim/adb-anchor/releases/tag/v1.0.0
Source: https://github.com/LuqmanAsim/adb-anchor
API docs: https://github.com/LuqmanAsim/adb-anchor/blob/main/docs/API.md

It's early and the build is unsigned, so expect rough edges. I'd love feedback from people who juggle multiple phones or use ADB from agents — especially where reconnects still fail or the diagnostics miss a case.
