# Changelog

All notable changes to ADB Anchor are recorded here. Releases follow [Semantic Versioning](https://semver.org/).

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
