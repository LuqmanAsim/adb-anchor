# Show HN draft

**Title:** Show HN: ADB Anchor – keeps Android ADB connected and links the phone to the Mac over Wi-Fi

**Body:**

I built ADB Anchor after losing the ADB link every time my phone was still plugged in but macOS had quietly dropped it from `adb devices`. It's a small macOS menu bar app and local Node helper (zero npm dependencies) that watches the connection and repairs it automatically: it restarts ADB when macOS still sees the USB phone, re-dials dropped Wi-Fi links, and shows plain-language diagnostics for things like changed Wi-Fi ports, lost pairing, and port 5037 conflicts.

The v2.0 release turns the optional Android companion into a proper second screen for the Mac, talking directly over Wi-Fi out of band from ADB:

- **It repairs instead of only reporting.** USB rescues and Wi-Fi reconnects happen in the background every few seconds.
- **Shared clipboard** (text and PNG, opt-in, 20-clip history) and **file/photo transfer** in both directions.
- **Phone notifications on the Mac** with reply, one-time-code copy and per-app muting; notifications stay in memory only.
- **Control deck + automation rules:** volume/brightness/mute/screenshot from the phone, and simple triggers like USB plugged, phone dropped, phone healed and network changed.
- **Ring my phone** and opt-in **unlock from the Mac** (Touch ID gate on the Mac; the phone's own PIN/biometric dismisses its keyguard — the PIN never leaves the phone).
- **Push over SSE** with polling fallback, multi-Mac links, and a desktop QR dialog for phone-link and wireless-debugging pairing.
- **Agent-friendly:** a zero-dependency CLI (`adbanchor`) and an MCP server let Claude Code, Codex or Cursor inspect devices, wait for connections, install APKs, capture screenshots, push/pull files, read recent errors and run phone actions, with scopes and an audit trail.

Privacy stays local: no account or telemetry, tokens stored only as hashes on the Mac, and phone notifications/device controls never written to disk. Everything between Mac and phone stays on your LAN.

It requires macOS 12+, Node 18+ and `adb` on PATH (or in `~/Library/Android/sdk/platform-tools`). Install with `brew install --cask LuqmanAsim/tap/adb-anchor` or download the release zip; `scrcpy` is optional for mirroring. The Android companion and both agent interfaces are optional — the core app works without them.

Download: https://github.com/LuqmanAsim/adb-anchor/releases/tag/v2.0.0
Source: https://github.com/LuqmanAsim/adb-anchor
API docs: https://github.com/LuqmanAsim/adb-anchor/blob/main/docs/API.md

The build is unsigned, so expect rough edges on first launch. I'd love feedback from people who juggle multiple phones or use ADB from agents — especially where reconnects still fail or the diagnostics miss a case.
