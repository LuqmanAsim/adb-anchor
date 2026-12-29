# Changelog

All notable changes to ADB Anchor are recorded here. Releases follow [Semantic Versioning](https://semver.org/).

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
