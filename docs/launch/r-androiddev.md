# r/androiddev draft

**Title:** I made a macOS menu bar app that keeps ADB connected and exposes it to coding agents (open source, zero npm deps)

**Body:**

I've been using Android phones as test devices over both USB and Wi-Fi, and the most annoying failure is when the phone is still plugged in but `adb devices` has quietly lost it, or wireless debugging changes port. I built **ADB Anchor** to make that less manual and just tagged v1.0.0.

What it does:

- **Reliability loop** — checks `adb devices`, notices when macOS still sees the USB device via `ioreg` but ADB doesn't, restarts the ADB server, and re-dials dropped Wi-Fi endpoints with a local bridge (macOS often blocks adb's direct LAN access).
- **Desktop window** — device list with USB/Wi-Fi lanes, diagnostics (unauthorized, offline, changed IP/port, lost pairing, unreachable endpoint), connection stats, and activity log.
- **Developer conveniences** — screenshot, screen recording (start/stop and pull MP4), drag-and-drop APK install, one-click `scrcpy -s <serial>` mirror, and quick actions for wireless debugging / developer options / stay-awake / reboot.
- **Phone companion app** — Kotlin + Compose app that talks to the Mac over Wi-Fi out of band from ADB, so you can see health, alerts and remote controls even when ADB drops. Optional.
- **CLI + MCP server** — zero-dependency `adbanchor` CLI and stdio MCP server wrapping the local HTTP API. Lets agents list devices, wait for online/offline, install APKs, screenshot, record, mirror and run quick actions.

Architecture is deliberately small: one Node server using only the standard library, a plain HTTP/JSON API on loopback, a Kotlin Compose companion, and pure core logic in `lib/core.mjs` covered by `node --test`. CI runs the checks; tag `v*` builds the bundled macOS zip and Android APK and publishes a GitHub Release.

Limitations / caveats I'm working through:

- macOS only, unsigned build (right-click → Open on first launch).
- Requires Node 18+ and Android platform-tools installed separately.
- The phone companion's link is local-network only and discovery depends on UDP broadcast; manual address entry is the fallback.
- The MCP server is stdio-only right now, and the update check only shows an in-app banner.

Repo: https://github.com/LuqmanAsim/adb-anchor
Release: https://github.com/LuqmanAsim/adb-anchor/releases/tag/v1.0.0

I'd appreciate feedback from Android devs: are there ADB failure modes or workflow shortcuts you'd want covered first? Also curious whether an out-of-band companion app is useful to others or overkill compared with a plain CLI.
