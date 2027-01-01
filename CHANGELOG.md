# Changelog

All notable changes to ADB Anchor are recorded here. Releases follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Native macOS app shell** — one `ADB Anchor.app` now combines a regular Dock app with a native AppKit window and `WKWebView` hosting the local UI, alongside the existing menu bar anchor in the same Swift process. The app starts and stops the local Node helper itself (bundled runtime or repo checkout), logs to `~/Library/Logs/ADBAnchor.log`, shows a native alert on startup failure and keeps the single-instance lock. Native App menu, Edit/View/Window/Help menus, Dock menu (Open window, Reconnect all, Quit), JS alert/confirm/prompt sheets, `NSOpenPanel` file pickers, CSV downloads, default-browser external links and close-hides-window behavior are included. A `window.adbAnchor` bridge adds **Show in Dock** in Settings: turning it off switches to menu-bar-only (`.accessory`) while the window still opens from the anchor.
- **Redesigned desktop UI** — dark-first neutral surfaces with a blue accent (`#0A84FF`), colored icon-tile sidebar, device cards with transport status and a hash-routed page layout: Home, Connection, Screen, Files, Clipboard, Notifications, Controls, Rules, Activity and Settings. Home shows only the selected phone, USB/Wi-Fi lanes, primary reconnect/copy actions and a compact health summary; everything else lives on its own page. Includes ⌘1–0 page shortcuts, ⌘, for Settings, System/Dark/Light theme switching, responsive narrow layout, keyboard focus rings, reduced motion, restyled dialogs/banners/toasts/drop overlay, and phone-notification **Reply** and **Copy code** actions.
- **Companion QR linking** — the link screen's **Scan QR code** action scans the Mac's `adbanchor://link?...` QR with a CameraX preview and offline ZXing decoding, with a permission rationale and manual address + code entry as the denied-permission/no-camera fallback; the Mac name from the QR is saved with the link.
- **Companion quiet hours and alert history** — quiet-hours schedule (enable toggle and start/end times in prefs, crossing midnight supported) records alerts locally and posts them silently during the window; the **Alerts** screen lists the last 100 alerts persisted on the phone, marking quiet-hours entries.
- **Companion Quick Settings tile and home-screen widget** — the tile shows link/Mac/ADB/Wi-Fi state and toggles the selected phone's Wi-Fi ADB (or opens the app); the RemoteViews widget shows Mac online, ADB state, drops today and a Refresh button, updated from `/m/state` on pushes and a 15-minute service refresh.
- **Phone companion 2.1 UI rebuild** — the Android companion is rebuilt around four tabs: **Home** (Mac online state and ADB health, this phone's connection with Reconnect/Refresh, Wi-Fi ADB switch and compact automation rules), **Alerts** (inline dismissable history, quiet hours and notification-forwarding access), **Clipboard** (shared clips with tap/swipe copy and send text) and **Settings** (linked Macs with switch/scan QR/add manually/per-Mac unlink, notification access and battery optimization status, System/Light/Dark theme and About). Applies the desktop's dark-first neutral palette, blue accent and light theme, layered glass cards with ambient lighting, 8-point spacing and type tokens, floating tab bar with glide and curtain reveal, toast stack, circular theme wipe, soft error shake, drag-lift swipe actions, reduced-motion fallbacks and matching light status/navigation bar icons. Removes the old Mac overview, connection-health pager/chart, phone control deck, devices list and activity mirror from the phone UI; server actions remain. Version name 2.1 (`versionCode` 6).

### Changed

- **Launch at login** now opens `ADB Anchor.app` hidden (Dock icon and menu bar anchor, no window) via the LaunchAgent.
- **Update install** swaps the app bundle before terminating the running `adb-anchor` process and reopening the updated bundle.
- `adbanchor doctor` now checks for the running `adb-anchor` app process; README installation, window tour and screenshots describe the native app and redesigned pages.

## [2.0.0] — 2027-01-01

Phase 5 release: the phone companion becomes a full second screen for the Mac, with shared clipboard, file and photo transfer, phone notifications and replies, a control deck, automation rules, ringing and opt-in remote unlock.

### Added

- **Shared clipboard** — opt-in `clipboardSync` setting; text and PNG image clips sync between Mac and phone over the LAN with a newest-first 20-clip history stored in `clipboard.json` + `clips/` (images capped at 5 MB each and 20 MB total). Server actions `clipboard-set`, `clipboard-history` and `clipboard-clear`; web clipboard panel; companion clipboard card writes only from explicit taps and uses a FileProvider content URI for images.
- **Send files Mac → phone** — `POST /api/upload-file` streams a named file to the phone's `Downloads` folder with sanitized filenames, one at a time, with progress in `fileTransfer`.
- **Browse and save phone photos** — actions `list-photos`, `get-photo` and `save-photo`; `GET /api/photo` streams camera/picture/screenshot photos; saving copies originals into `~/Pictures/ADB Anchor/`; path traversal outside allow-listed roots is rejected.
- **Phone notifications on the Mac** — companion forwards Android notifications; the helper keeps the last 50 in memory, deduplicates/updates by notification key, skips its own notifications and shows them in the web panel and menu bar helper notifications with **Copy code** and per-app muting (`mutedApps`). Mobile actions `notify-post` and `notify-remove`; snapshot field `mobilePhoneNotifications`.
- **Reply from the Mac** — action `notify-reply` sends an SSE `reply-request` to the phone, the companion posts the result via `notify-reply-result`, and a 15-second timeout surfaces a failure banner. Web/helper reply UI included.
- **Phone control deck** — companion home screen sliders and buttons; server actions `volume-set` and `brightness-set` record per-device `controls` (memory only) exposed in `/m/state`, snapshot and SSE `state`.
- **Automation rules engine** — zero-dependency `lib/rules.mjs` with triggers `usb-connected`, `device-dropped`, `device-healed`, `network-changed` and actions `wireless-on`, `reconnect`, `notify`, `ring-phone`, `screenshot`. Presets: USB plugged → wireless (off, mirrors `autoWireless`), phone dropped → ring + notify (on), network changed → reconnect (on). Fire-once-per-event and reentrancy guards; rules list/toggles in the web window and companion Rules card (`rules-list`, `rule-toggle`). Server event triggers route through `fireRules`; rule toggles persist immediately.
- **Ring my phone** — action `ring-phone` broadcasts SSE `ring` to linked online phones; the companion plays a looping alarm/vibration for up to 30 seconds with a **Stop** action and full-screen intent when allowed.
- **Unlock phone from the Mac** — opt-in `allowRemoteUnlock` setting (off by default, hidden in UI/menu until enabled). The helper gates **Unlock phone** behind `LAContext` Touch ID/Mac password, posts `unlock-phone`, and the server sends SSE `unlock-request` with a random 12-byte nonce that expires in 30 seconds; `unlock-result` handles success/cancel and ignores stale or wrong nonces. Companion `UnlockActivity` turns on the screen, shows the requesting Mac name and calls Android's keyguard dismissal; the phone's own PIN/biometric unlocks it and the PIN never leaves the phone.
- **Phone companion 2.0** — SSE push stream with polling fallback, multi-Mac links and Mac link names, QR code generator/share dialog (`GET /api/qr.svg`, `mobile-qr`) with wireless-debugging pairing QR, clipboard and notification cards, control deck, rules card, ring stop receiver and unlock activity. Companion version name 2.0 (`versionCode` 5).
- **Docs and tests** — `README.md` feature tour, comparison table, privacy/storage section, agent tool table/scopes and install instructions; refreshed launch notes; `test/phase5.test.mjs`, `test/qr.test.mjs`, `test/rules.test.mjs` and core tests covering clipboard and helpers.

### Security and privacy

- Clipboard contents are never written to activity history; phone notifications, alerts and per-device control values live in memory only and are not persisted.
- Phone-link tokens remain stored only as SHA-256 hashes; the API token is hashed in `config.json` with the plaintext in a mode-600 file. Diagnostics bundles redact tokens and webhook URLs.
- Remote unlock is single-request, nonce-checked, 30-second-lived and off by default; disabling the setting clears any pending request.

### Changed

- Helper, CLI, MCP server and Android companion versions report 2.0 (`2.0.0`), and the bundle plist reports `CFBundleShortVersionString` 2.0.0 / `CFBundleVersion` 5.
- `docs/API.md` documents the clipboard, files, photos, notifications, control deck, rules, ring and unlock actions/settings, new snapshot fields, and the companion LAN endpoints and SSE events.

## [1.2.0] — 2026-12-31

Phase 3 release: local API and agent hardening, new agent tools, MCP resources and prompt, and an agent audit trail.

### Added

- **Agent app and deep-link tools** — actions `open-url`, `launch-app`, `stop-app` and `list-packages`; CLI `open-url`, `launch-app`, `stop-app`, `packages`; MCP `open_url`, `launch_app`, `stop_app`, `list_packages`. URL schemes are validated and packages must look like Android package names.
- **Agent file and input tools** — actions `push-file`, `pull-file` and `input`; CLI `push`, `pull`, `input`; MCP `push_file`, `pull_file` (files scope), `input_text`, `key_event` (dangerous scope). Remote paths must be absolute with no `..`; typed text is never logged.
- **Recent-errors summary and MCP resources/prompt** — action `recent-errors`, CLI `errors`, MCP `recent_errors` return at most 50 error lines capped at 8 KB. MCP also serves resources `anchor://snapshot`, `anchor://diagnosis`, `anchor://devices` and the `fix-connection` prompt with live diagnosis.
- **Agent audit log** — every MCP tool call is recorded as a `kind: "agent"` line in `history.jsonl` with client name, tool, redacted arguments, outcome and duration. The desktop Activity feed tags agent entries, `/api/activity` and `adbanchor activity [--agent]` expose the trail.
- **Per-install API token** — generated on first start, stored as a salted SHA-256 hash in `config.json` and as a mode-600 file in `api-token`. CLI and MCP send it automatically.
- **`requireToken` setting** — optional bearer-token enforcement for `/api/action`; same-origin browser UI stays exempt.
- **MCP scopes** — `read`, `device`, `files` and `dangerous` via `ADB_ANCHOR_MCP_ALLOW` or `--allow`; dangerous tools (`quick_action` reboot, `input_text`, `key_event`) refuse unless explicitly enabled.

### Security

- **Local API hardening** — non-loopback `Host` headers and cross-origin `Origin`/`Referer` are rejected with 403; API `POST`s require `Content-Type: application/json`; JSON bodies are capped at 64 KiB.
- **Mobile listener hardening** — 16 KiB body cap and per-IP rate limits on `/m/link` and `/m/action`, alongside the existing five-wrong-code lockout.
- **Hashed phone tokens** — phone companion link tokens are stored server-side only as SHA-256 hashes; existing plaintext entries migrate on startup.

### Changed

- CLI `status`, `devices`, `doctor` and version string report 1.2.0; MCP server reports 1.2.0. The Android companion stays at 1.1.0 and remains compatible.
- `docs/API.md` documents the security rules, token flow, new actions and the agent audit endpoint; `README.md` gains the agent tool table, scopes and audit notes.

## [1.1.0] — 2026-12-31

Phase 1 and 2 reliability release: faster reconnects, smarter Wi-Fi recovery, actionable notifications, updates, diagnostics and a Homebrew cask.

### Added

- **Wake and network-change fast path** — the menu bar helper observes Mac wake notifications and primary IPv4 changes, posting `system-event` so the helper re-dials immediately (throttled to once per 5 seconds). The server also detects a changed primary IP on its own.
- **Wi-Fi port-churn auto-follow** — a failed endpoint triggers one mDNS refresh, follows the phone's new wireless-debugging port and logs `Port changed — reconnected to …`.
- **Pairing-expiry guard** — reads `adb_allowed_connection_time`, warns when wireless pairing expires within 3 days, adds `keepPairing` (sets it to never expire) and a one-click **Keep pairing** action.
- **Optional auto-wireless** — `autoWireless` quietly enables Wi-Fi ADB when a new USB phone appears without switching transports; failures stay on USB with a logged reason.
- **Device nicknames and bulk actions** — rename devices in the window, menu bar and phone app; **Reconnect all** and **Connect saved** buttons.
- **Pause watching** — pause auto-heal and notifications for 30 minutes or a custom duration; `adbanchor pause 30m` / `resume`; status keeps updating and watching resumes automatically.
- **History retention and CSV export** — trims history after 90 days by default (`historyDays`), hard-caps at 20,000 lines, and serves `/api/history.csv?days=90` plus `adbanchor history --days 7 --csv`.
- **Actionable menu bar notifications** — the helper uses `UNUserNotificationCenter` with Reconnect, Copy IP, Mute 1 hour, Keep pairing and Install update actions, and reports helper presence. Banners fall back to `osascript` when the helper isn't running.
- **Notification routing and mute** — alerts carry kinds/actions, `notify-mute` suppresses banners for a chosen duration (healing continues), and muted status is shown in the window and menu bar.
- **First-run setup checklist** — a self-ticking five-step card for fresh installs covering ADB, USB debugging, authorization, Wi-Fi and the phone app.
- **Doctor and diagnostics** — `adbanchor doctor [--json]` checks ADB, ports, launch agent, helper, network and history; `adbanchor diagnostics` writes a redacted bundle to `~/Desktop/adbanchor-diagnostics.txt`, and the window has **Copy diagnostics**.
- **In-app update download and install** — downloads the release zip to `~/Library/Application Support/ADB Anchor/updates/` with progress, verifies size and SHA-256 against the GitHub asset digest, validates the extracted bundle, atomically swaps the installed app and relaunches. Source runs never overwrite the app.
- **Homebrew tap** — `brew install --cask LuqmanAsim/tap/adb-anchor`.
- **CI matrix** — tests run on Node 18, 20, 22 and 24 alongside the syntax-check job.

### Changed

- CLI `status`, `devices`, `doctor` and version string report 1.1.0; MCP server reports 1.1.0; Android companion version bumped to 1.1.0.
- History parsing and config normalization keep loading existing 1.0.0 configs; old users do not see the first-run checklist.
- Release workflow now also attaches `ADB-Anchor-macOS.zip.sha256` for the Homebrew cask.

## [1.0.0] — 2026-12-29

First stable release. The desktop helper, Android companion and agent tools now cover the day-to-day ADB workflow on macOS.

### Added

- **Screenshots and screen recording** — capture a PNG (`screenshot`) or start/stop an MP4 recording (`record`), saved to `~/Desktop` or a configurable `shotsDir`, with **Reveal in Finder** for the most recent file.
- **APK install from the window** — drag a `.apk` onto the window or pick one with **Install APK…**; the phone shows a busy state while it installs. Action `install-apk`, endpoint `POST /api/upload-apk`, and MCP tool `install_apk`.
- **scrcpy mirror** — detects `scrcpy` and opens **Mirror** with one click using `scrcpy -s <serial>` against ADB Anchor's ADB server. Hidden with an install hint when `scrcpy` is missing.
- **Phone quick actions** — open **Wireless debugging**, open **Developer options**, toggle **Stay awake**, and **Reboot phone** (with confirmation).
- **CLI and MCP additions** — `adbanchor record`, `reveal`, `mirror`, `quick`; MCP tools `start_recording`, `stop_recording`, `mirror`, `quick_action`.
- **Unit tests** — pure core modules for device parsing, config, entity building, diagnosis rules and history/stats are covered by `node --test`.
- **CI and releases** — GitHub Actions runs syntax checks and tests on pushes/PRs; version tags build the bundled macOS app zip and Android APK and attach both to the GitHub Release.
- **Auto-update banner** — checks the latest GitHub release against `/api/version` (banner only; `ADB_ANCHOR_UPDATE_CHECK=0` disables it).
- **Documentation** — release install steps, desktop and phone screenshots, a comparison table, and updated CLI/MCP/API docs.

### Changed

- The macOS app bundle can carry its Node runtime and helper files in `Contents/Resources`, so the release zip is a single draggable app.
- Core server rules moved into `lib/core.mjs` for direct unit testing.

## [0.2.0] — 2026-12-29

- Added the Android companion app (1.2) with direct Wi-Fi connection, alerts, connection health and remote controls.
- Added the local HTTP API (`/api/version`, `/api/snapshot`, `/api/wait`, `/api/events`, `/api/action`) and `docs/API.md`.
- Added the zero-dependency CLI (`bin/adbanchor`) and stdio MCP server (`mcp.mjs`).
- Added `install-apk` and `screenshot` actions, including MCP and CLI wrappers.

## [0.1.0] — 2026-12-28

- Initial public release: macOS menu bar app, local helper server, wired/Wi-Fi ADB healing, and the Android companion source.
