# r/androiddev draft

**Title:** I made a macOS menu bar app that keeps ADB connected and turns an Android phone into its second screen (open source, zero npm deps)

**Body:**

I've been using Android phones as test devices over both USB and Wi-Fi, and the most annoying failure is when the phone is still plugged in but `adb devices` has quietly lost it, or wireless debugging changes port. I built **ADB Anchor** to make that less manual and just tagged v2.0.0.

What it does:

- **Reliability loop** — checks `adb devices`, notices when macOS still sees the USB device via `ioreg` but ADB doesn't, restarts the ADB server, and re-dials dropped Wi-Fi endpoints with a local bridge (macOS often blocks adb's direct LAN access).
- **Desktop window** — device list with USB/Wi-Fi lanes, diagnostics (unauthorized, offline, changed IP/port, lost pairing, unreachable endpoint), connection stats, activity log, and a first-run setup checklist.
- **Developer conveniences** — screenshot, screen recording (start/stop and pull MP4), drag-and-drop APK install, one-click `scrcpy -s <serial>` mirror, and quick actions for wireless debugging / developer options / stay-awake / reboot.
- **Phone companion app (Kotlin + Compose, v2.0)** — talks to the Mac over Wi-Fi out of band from ADB, with SSE push alerts and a polling fallback, multi-Mac links, clipboard sync (text + PNG), phone notification forwarding with replies from the Mac, browse/save phone photos, send files Mac → phone, a control deck (volume, brightness, mute, screenshot, reconnect, restart ADB), automation rules, ring my phone, and opt-in Touch ID-gated unlock.
- **CLI + MCP server** — zero-dependency `adbanchor` CLI and stdio MCP server wrapping the local HTTP API. Lets agents list devices, wait for online/offline, install APKs, screenshot, record, mirror, push/pull files, inspect recent errors and run quick actions, with scopes and an audit trail.

Privacy is local-first: no account or telemetry, phone tokens stored as SHA-256 hashes on the Mac, clipboard contents kept out of activity logs, and phone notifications/controls kept in memory only.

Architecture is deliberately small: one Node server using only the standard library, a plain HTTP/JSON API on loopback, a Kotlin Compose companion, and pure core logic in `lib/core.mjs` covered by `node --test`. CI runs the tests; tag `v*` builds the bundled macOS zip and Android APK and publishes a GitHub Release.

Install with Homebrew (`brew install --cask LuqmanAsim/tap/adb-anchor`) or download the release zip. Limitations / caveats:

- macOS only, unsigned build (right-click → Open on first launch).
- Requires Node 18+ and Android platform-tools installed separately.
- The phone companion's link is local-network only; discovery uses UDP broadcast with manual address + 6-digit code as the fallback. In-app QR scanning is planned next.
- The MCP server is stdio-only.

Repo: https://github.com/LuqmanAsim/adb-anchor
Release: https://github.com/LuqmanAsim/adb-anchor/releases/tag/v2.0.0

I'd appreciate feedback from Android devs: are there ADB failure modes or workflow shortcuts you'd want covered first? Also curious whether an out-of-band companion app is useful to others or overkill compared with a plain CLI.
