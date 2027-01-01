# ADB Anchor

**ADB Anchor** is a small macOS app with a menu bar anchor and local Node helper that keeps your Android phone connected to ADB over USB and Wi-Fi, reconnects it when it drops, and adds an optional Android companion for clipboard sharing, files, photos, notifications, controls and automations.

## Why it's different

| | ADB Anchor | Plain `adb` / GUI wrappers |
|---|---|---|
| **Keeps the link alive** | Notices when macOS still sees a USB phone but ADB lost it, restarts the ADB service and reconnects; re-dials dropped Wi-Fi every few seconds. | You retry by hand, or the device silently disappears from `adb devices`. |
| **Works while ADB is down** | A tiny Android companion talks to your Mac directly over Wi-Fi (out of band from ADB) to show status, alerts, stats and remote controls. | Everything depends on ADB being connected first. |
| **One place for phone chores** | Screenshot, screen record, drag-and-drop APK install, `scrcpy` mirror, wireless debugging, developer options, stay-awake and reboot — all for the selected phone. | Separate commands and flags per task. |
| **Phone and Mac together** | Shared clipboard (text and images), send files to the phone, browse phone photos, forward Android notifications and reply from the Mac. | Copy/paste through chat, email or `adb pull`/`push` by hand. |
| **Controls and rules** | A desktop controls page, event rules (USB, drop, heal, network change), ring my phone and Touch ID-gated unlock from the Mac. | Remembering commands or doing each step manually. |
| **Agent-ready, zero npm deps** | One plain-Node server, a CLI (`bin/adbanchor`) and a stdio MCP server (`mcp.mjs`) for Claude Code, Codex or Cursor. No `npm install`, no native modules. | Extra tooling or glue scripts. |
| **Honest diagnostics** | Plain-language repair steps for unauthorized USB, changed Wi-Fi IP/port, lost pairing, unreachable endpoints and port 5037 conflicts. | Raw exit codes. |

## Screenshots

![ADB Anchor desktop window in dark theme showing the selected phone, USB and Wi-Fi lanes and connection health](docs/screenshots/desktop.png)

![ADB Anchor desktop window in light theme](docs/screenshots/desktop-light.png)

![ADB Anchor Notifications page with phone notifications, Reply, Copy code and Mute controls](docs/screenshots/notifications.png)

![ADB Anchor Clipboard page with synced text clips](docs/screenshots/clipboard.png)

![ADB Anchor Files page with Send to phone, Install APK and phone photo thumbnails](docs/screenshots/files.png)

![ADB Anchor Android companion app with four-tab Home, Alerts, Clipboard and Settings layout](docs/screenshots/phone.png)

## Install with Homebrew

```bash
brew install --cask LuqmanAsim/tap/adb-anchor
```

The cask installs **ADB Anchor.app** into `/Applications` and looks after updates through Homebrew. If you prefer a manual install, use the release zip below.

## Install from the release

1. Download **`ADB-Anchor-macOS.zip`** from the [latest release](https://github.com/LuqmanAsim/adb-anchor/releases/latest) and unzip it.
2. Drag **ADB Anchor.app** into `/Applications`.
3. Install Node.js 18+ and Android platform-tools if you don't have them:
   ```bash
   brew install node android-platform-tools
   ```
   (Or install Android Studio's command-line tools and platform-tools.) `scrcpy` is optional — install it with `brew install scrcpy` to enable the **Mirror** button.
4. Open **ADB Anchor.app**. Because the build is unsigned, the first launch may need right-click → **Open**. The app opens its native window and puts an anchor in the menu bar; closing the window hides it while the anchor stays available. Use **Show in Dock** in Settings to switch between a Dock app and menu bar only (or visit <http://127.0.0.1:47823>).
5. Plug in your phone with USB debugging enabled and tap **Allow** on the phone.
6. Optional: download **`ADB-Anchor-Mobile.apk`** from the same release for the Android companion app, or use **Phone app…** in the window to install it over ADB.

The release zip bundles the helper inside the app, so the whole thing lives in one `.app` you can drag into Applications. Saved connections and settings still live in `~/Library/Application Support/ADB Anchor/`. On launch ADB Anchor checks GitHub for a newer release and shows a dismissible banner if one exists (`ADB_ANCHOR_UPDATE_CHECK=0` turns that off). When a release includes a macOS zip with a checksum, you can download it in the background, verify it, and use **Restart & update** to swap the app and relaunch. Without a release asset the banner opens the release page instead.

## Feature tour

### Reliability and diagnostics

- **Wake and network-change fast path** — the app's menu bar anchor watches Mac wake and primary IP changes and tells the helper to re-dial immediately; the server also notices changed addresses and refreshes mDNS.
- **Wi-Fi port changes** — if a saved endpoint stops answering, ADB Anchor refreshes mDNS once and follows the phone's new wireless-debugging port automatically.
- **Pairing expiry guard** — warns when Android's wireless pairing is close to expiring and offers **Keep pairing** (sets `adb_allowed_connection_time` to `0`).
- **Nicknames, bulk actions and pause** — rename devices everywhere; reconnect all devices or connect every saved endpoint; pause auto-heal and notifications for a while with status still live.
- **History and diagnostics** — history retention (90 days by default), CSV export, a first-run setup checklist, `adbanchor doctor` and a redacted **Copy diagnostics** bundle.
- **Actionable notifications and updates** — the app shows branded macOS notifications with Reconnect, Copy IP, Mute and other actions; it can download, verify and install a newer release, or you can install with Homebrew.

### Phone companion, push and multi-Mac

- The optional Kotlin + Compose companion talks to the Mac over direct Wi-Fi (out of band from ADB). **Instant push alerts** arrive over SSE while the app's foreground service is connected, with a persistent status notification and a polling fallback when it isn't.
- It remembers **several Macs** with a switcher and Mac link names, and follows a moved Mac using UDP discovery on the local network.
- The desktop **Share as QR code** dialog shows a fresh one-time phone-link QR (`adbanchor://link?...`) that the companion reads from its **Scan QR code** screen (CameraX preview + offline ZXing decoding), plus a separate Android wireless-debugging pairing QR that the phone camera can scan from *Wireless debugging → Pair device with QR code*. Camera access is optional and denial falls back to typing the usual address + 6-digit code.
- On the phone: a four-tab phone companion — **Home** (Mac online state, this phone's USB/Wi-Fi connection, Reconnect/Refresh, Wi-Fi ADB and automation rules), **Alerts** (dismissable alert history, quiet hours and notification-access status), **Clipboard** (shared clips, send text, tap or swipe to copy) and **Settings** (linked Macs with switch, scan QR, manual add and per-Mac unlink, permissions/battery and System/Light/Dark theme). It mirrors the desktop's dark-first neutral palette and blue accent with a light theme, layered glass surfaces and ambient lighting, plus a **Quick Settings tile** and **home-screen widget** showing whether the Mac is online, ADB state and drops today.

### Shared clipboard

- **Clipboard sync** is off by default and can be toggled on the Clipboard page or in Settings. Copy text or an image on the Mac, or share/copy from the phone, and it lands on the other device.
- The Mac keeps a **newest-first history of 20 clips** (`clipboard.json` plus `clips/`), with images capped at 5 MB each and 20 MB total. The history UI on the web can copy or clear entries.
- Phone clipboard writes happen only from explicit taps (a notification **Copy** action or the clipboard card), and images travel through the companion's FileProvider.

### Files and photos

- **Send files Mac → phone** from the Files page: files stream into the phone's `Downloads` folder with sanitized names.
- **Phone photos → Mac**: browse the phone's camera photos newest first, preview or stream them, and save chosen originals to the Mac. Path traversal is rejected.

### Phone notifications on the Mac

- With Android notification access granted, the companion forwards phone notifications to the Mac. They appear in the web panel and as helper notifications, with **Copy code** for one-time codes and per-app muting (`mutedApps`).
- Notifications are kept in memory only (last 50), deduplicated/updated by notification key, and the companion's own notifications are skipped.
- **Reply from the Mac** when an Android notification offers a reply action: type in the Mac notification/panel, the reply goes to the phone over SSE, and the phone posts the result back. A failed or timed-out reply shows a clear helper banner.

### Controls

- The Mac web window's **Controls** page exposes volume and brightness sliders, Mute/Unmute and screenshot/reconnect actions, and records the last volume/brightness per device and mirrors it over `/m/state` and SSE.
- The phone companion focuses on connection and alerts rather than mirroring desktop sliders; the same server actions stay available to the web UI, CLI and agents.

### Automation rules, ring and unlock

- **Rules** are simple `{ name, when, then[], enabled }` recipes with triggers `usb-connected`, `device-dropped`, `device-healed` and `network-changed`, and actions `wireless-on`, `reconnect`, `notify`, `ring-phone` and `screenshot`. Three presets ship: *USB plugged → turn on wireless* (off by default; the old Auto Wi-Fi setting mirrors it), *Phone dropped → ring phone + notify* (on) and *Network changed → reconnect* (on). Toggle rules in the web window or from the companion Rules card; rule actions are guarded so one event fires a matching rule at most once and rules cannot loop.
- **Ring my phone** from the Mac (or a rule): the phone shows a high-priority alarm notification, loops an alarm tone and vibrates for up to 30 seconds, and offers a **Stop** action. Full-screen intent is used when Android allows it.
- **Unlock from the Mac** is opt-in: `allowRemoteUnlock` is off by default and hides the menu item until enabled in Settings. The helper asks for **Touch ID or your Mac password** first, posts `unlock-phone`, and the server checks the setting, sends an SSE `unlock-request` with a fresh nonce (30-second expiry), and logs the outcome. The companion's `UnlockActivity` wakes the screen and calls Android's keyguard dismissal; the phone's own PIN/biometric is what unlocks it, **the PIN never leaves the phone**, Cancel reports failure, and stale nonces are ignored.

## Privacy

ADB Anchor is a local tool. There is no account, analytics or telemetry. Everything between the Mac and the companion app happens on your local network.

- **On disk:** settings, saved endpoints, rules, device nicknames and hashed credentials live in `~/Library/Application Support/ADB Anchor/config.json`. The per-install API token is written once to `api-token` with mode `600`; `config.json` keeps only its salted SHA-256 hash. Phone link tokens are stored only as SHA-256 hashes in `config.mobileTokens`, and each phone keeps its token after linking. When **Clipboard sync** is on, clips are saved in `clipboard.json` and PNG image files in `clips/` (newest 20, images capped at 5 MB each and 20 MB total). Temporary file uploads for **Send to phone** pass through `uploads/`. Connection history lives in `history.jsonl`. Diagnostics bundles redact tokens, webhook URLs and mobile token records.
- **In memory only:** phone notification mirrors (last 50, deduplicated by notification key), alert feeds and the last volume/brightness per device are never written to `config.json` or disk. Phone notifications are skipped for ADB Anchor's own package.
- **Clipboard and input:** clipboard contents are never written to activity logs. Secret-looking arguments, typed agent text and token-like fields are redacted before they reach the audit trail.
- **Remote unlock:** `allowRemoteUnlock` is off by default, and the menu item is hidden until you turn it on. Each request asks for Touch ID or your Mac password, expires after 30 seconds and uses a single random nonce. The phone's own PIN or biometric is what dismisses its keyguard — the PIN never leaves the phone — and the Mac only records whether the request succeeded, was cancelled or timed out.
- **Outbound requests:** only the update check to the GitHub Releases API (disable with `ADB_ANCHOR_UPDATE_CHECK=0`), an update download you start, and the optional webhook URL you configure.
- **LAN listeners:** the desktop API binds to `127.0.0.1` only and enforces loopback `Host`, same-origin browser requests and JSON `Content-Type`. The companion listener on port `47824` requires a linked phone token for every route except `/m/ping` and `/m/link`, rate-limits link/action requests and locks out an address after five wrong codes.

## Install from source

Requirements: macOS 12+, Node.js 18+ and Android platform-tools (`adb`) on your `PATH` or in `~/Library/Android/sdk/platform-tools`. There is no `npm install` step.

```bash
git clone https://github.com/LuqmanAsim/adb-anchor.git
cd adb-anchor
node server.mjs
```

Then open <http://127.0.0.1:47823>, or double-click `ADB Anchor.app` (the app finds this folder and Node on its own, starts the local helper and opens its native window, with an anchor in the menu bar).

Optional phone app — build it with JDK 21 and the Android SDK, then put the APK in the project root so the desktop app can install it for you:

```bash
cd mobile
./gradlew :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk ../ADB-Anchor-Mobile.apk
```

`ADB-Anchor-Mobile.apk` is a build output and is not checked in.

## Open it

Double-click **ADB Anchor.app** in this folder (or a copy in `~/Applications`). It opens a native window and starts the local Node helper automatically; a colored anchor stays in the menu bar and the app appears in the Dock. Closing the window hides it while ADB Anchor keeps watching your phone in the menu bar — click the Dock icon or choose **Open window** from the anchor to bring it back. Turn off **Show in Dock** in Settings to run from the menu bar only. A terminal is never needed.

## What the window shows

- **Sidebar** (left): your phones as device cards (colored icon, nickname, status dot and transport), **Reconnect all** / **Connect saved**, and the page navigation with keyboard shortcuts ⌘1–9, ⌘0 for Settings (also ⌘,).
- **Home**: just the essentials for the selected phone — name and battery, USB and Wi-Fi lanes with the Wi-Fi switch, a plain-language hint or diagnosis when something is wrong, Reconnect / Copy IP, and a compact connection health summary. The setup checklist or no-phone empty state appears here when relevant.
- **Connection**: pairing warning and **Keep pairing**, quick actions (wireless debugging, developer options, stay awake on/off, reboot), Pair a phone, Restart ADB, Forget phone, Copy IP and the full diagnosis.
- **Screen**: Mirror (`scrcpy`), Screenshot, Start/Stop recording and Reveal in Finder.
- **Files**: Send to phone, Install APK, drag-and-drop, transfer progress and the phone photo browser with Save.
- **Clipboard**: sync toggle and the recent clip history (copy or clear).
- **Notifications**: forwarded phone notifications with Reply, Copy code, per-app Mute and **Show notifications** toggle.
- **Controls**: Ring my phone, and Unlock phone once **Unlock phone from Mac** is enabled in Settings.
- **Rules**: automation rules and their toggles.
- **Activity**: connection health stats, the activity log and CSV export.
- **Settings**: keep running, launch at login, notifications, wireless pairing, Auto Wi-Fi, clipboard sync, remote unlock, pause/mute, webhook, screenshots folder, **Show in Dock**, appearance (System/Dark/Light), Phone app… and Copy diagnostics.
- **Menu bar**: the anchor turns green when ADB and a device are healthy, amber when it is waiting or needs attention, and red when it cannot reach ADB. Its menu has a row per device with Wi-Fi toggle, Reconnect and Copy IP, plus recent activity, Restart ADB and Open window. The Dock menu offers Open window, Reconnect all and Quit.

## Using the Wi-Fi switch

1. Plug the phone in with USB once and tap **Allow** on the phone if it asks.
2. Flip **Wi-Fi connection** on. The app switches the phone into TCP/IP mode, finds its Wi-Fi address and connects to it.
3. Once it says **Connected**, you can unplug the cable.

If the Wi-Fi link drops, ADB Anchor automatically tries to reconnect every few seconds. The connection goes through a small local bridge on this Mac, because macOS blocks `adb` itself from reaching devices on the local network directly.

Wi-Fi has to be switched on while the phone is visible to ADB (over USB, or already over Wi-Fi). Emulators don't support it.

Android 11+ wireless debugging can also be set up by hand: **Pair a phone…** → follow the three steps on the phone's *Wireless debugging* screen and type the address + 6-digit code. "Already paired?" connects with just the IP:port from that screen.

## Other buttons

- **Reconnect**: asks ADB to re-detect the selected phone right away.
- **Mirror**: opens `scrcpy -s <serial>` using the same ADB server ADB Anchor runs. Hidden when `scrcpy` isn't installed, with a hint to install it.
- **Copy IP**: copies the phone's Wi-Fi address.
- **Forget phone**: removes a saved wireless connection. The phone is picked up again the next time it's plugged in or paired.
- **Restart ADB**: restarts the ADB background service. Safe to press when something looks stuck.
- **Quick actions**: open **Wireless debugging** or **Developer options** on the phone, turn **Stay awake** on/off, or **Reboot phone** (asks first).
- **Screenshot** and **Start/Stop recording**: save a PNG or stop-and-pull an MP4 into `~/Desktop` (or the **Screenshots folder** setting). **Reveal in Finder** opens the last saved file.
- **Install APK…** or drag-and-drop any `.apk` onto the window: installs it on the selected phone with a busy state while it runs.
- **Phone app…** (Settings): shows the address and code for the Android companion app and can install it on the connected phone. See below.

## CLI

`bin/adbanchor` is a zero-dependency Node script for scripts and terminals. It only talks to the local helper over HTTP (default `http://127.0.0.1:47823`; set `ADB_ANCHOR_URL` to change it), so keep `node server.mjs` running.

```bash
bin/adbanchor status
bin/adbanchor devices --json
bin/adbanchor wait --until device-online --timeout 30000
bin/adbanchor wifi on "Pixel 9"
bin/adbanchor reconnect
bin/adbanchor connect 192.168.1.4:5555
bin/adbanchor logs --limit 20
bin/adbanchor install-apk [app.apk]
bin/adbanchor screenshot
bin/adbanchor record start
bin/adbanchor record stop
bin/adbanchor reveal ~/Desktop/adb-anchor-20261229T210000000Z.mp4
bin/adbanchor mirror
bin/adbanchor quick wireless-debugging
bin/adbanchor quick developer-options
bin/adbanchor quick stay-awake-on
bin/adbanchor quick stay-awake-off
bin/adbanchor quick reboot
bin/adbanchor open-url https://example.com
bin/adbanchor launch-app com.example.notes
bin/adbanchor stop-app com.example.notes
bin/adbanchor packages
bin/adbanchor push ~/Desktop/report.pdf
bin/adbanchor pull /sdcard/Download/report.pdf ~/Desktop/report.pdf
bin/adbanchor input text "hello"
bin/adbanchor input keyevent HOME
bin/adbanchor errors --package com.example.notes --lines 20
bin/adbanchor restart-adb
bin/adbanchor pause 30m
bin/adbanchor resume
bin/adbanchor history --days 7 --csv
bin/adbanchor activity --agent
bin/adbanchor doctor
bin/adbanchor diagnostics
```

Device arguments can be an entity id (for example `dev:322da9f923019c8`) or a name; if you leave it out, the selected device is used. Every command accepts `--json` for machine-readable output. `wait` exits `0` when the condition is met and `1` with a `Timed out after …` message when it expires. `install-apk` with no path installs the bundled phone companion app; with a path it sends that APK to the helper. Screenshots and recordings are saved to `~/Desktop` unless `settings.shotsDir` is set. `record stop` pulls the MP4 and prints its path; `reveal` shows a file captured during this helper run in Finder. Run `bin/adbanchor --help` for all options.

## MCP server

`mcp.mjs` is a zero-dependency stdio MCP server (JSON-RPC 2.0) that wraps the same local helper. Keep `node server.mjs` running. Tools: `list_devices`, `get_status`, `wait_for_device`, `wifi_on`, `wifi_off`, `reconnect`, `restart_adb`, `install_apk`, `screenshot`, `start_recording`, `stop_recording`, `mirror`, `quick_action`, `open_url`, `launch_app`, `stop_app`, `list_packages`, `push_file`, `pull_file`, `input_text`, `key_event`, `recent_errors`, `get_activity`.

The server also exposes JSON resources at `anchor://snapshot`, `anchor://diagnosis` and `anchor://devices`, plus a `fix-connection` prompt that combines troubleshooting instructions with the live diagnosis. `recent_errors` is a compact error-logcat summary (at most 50 lines / 8 KB), not a full log viewer; `adbanchor errors` is its CLI equivalent.

### Agent tool table

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_devices`, `get_status`, `get_activity`, `recent_errors` | `read` | Read devices, status, recent activity and bounded error-level logcat. |
| `wait_for_device` | `read` | Long-poll until a device comes online or goes offline. |
| `wifi_on`, `wifi_off`, `reconnect`, `restart_adb` | `device` | Manage the USB/Wi-Fi ADB connection. |
| `install_apk`, `screenshot`, `start_recording`, `stop_recording`, `mirror` | `device` | Install apps, capture screenshots/recordings and mirror the screen. |
| `open_url`, `launch_app`, `stop_app`, `list_packages` | `device` (list is `read`) | Open deep links, launch or force-stop apps and list third-party packages. |
| `quick_action` | `device`, `dangerous` for `reboot` | Open phone settings, toggle stay-awake or reboot. |
| `push_file`, `pull_file` | `files` | Push to `/sdcard/Download/` and pull absolute remote paths. |
| `input_text`, `key_event` | `dangerous` | Type text or press an allowlisted key (`HOME`, `BACK`, `ENTER`, `TAB`, `DEL`, `APP_SWITCH`, `POWER`); input text is redacted from logs and audit records. |

### Agent audit log

Every MCP tool call is recorded as a `kind: "agent"` line in `history.jsonl` with the client name from the MCP `initialize` handshake, tool name, redacted arguments, `ok`/error and duration in milliseconds. The desktop Activity feed shows these entries with an **agent** tag. `adbanchor activity --agent` lists only agent calls, while `adbanchor activity` includes connection events too. `input_text` values and token-like arguments are redacted before storage and never appear in logs.

### Agent security: token and scopes

The local API only answers loopback `Host` headers and same-origin browsers, and rejects non-JSON form posts. On first start ADB Anchor writes a per-install token to `~/Library/Application Support/ADB Anchor/api-token` (mode `600`) and keeps only a salted SHA-256 hash in `config.json`. The CLI and MCP server read this file automatically and send `Authorization: Bearer …`.

Set `requireToken` to `true` (via `settings-set`) to make `/api/action` demand that bearer token from CLI/scripts/agents; the desktop browser UI stays exempt because its requests are same-origin. Phone link tokens are likewise stored only as hashes on the Mac; the phone keeps its token after linking.

MCP tools are gated by scopes. By default the server grants `read,device`. Pass a comma-separated list with `ADB_ANCHOR_MCP_ALLOW` or `--allow`, from `read`, `device`, `files` and `dangerous`:

```bash
ADB_ANCHOR_MCP_ALLOW=read,device,files,dangerous node mcp.mjs
# or: node mcp.mjs --allow read,device,dangerous
```

`read` covers status/list/wait/activity tools, `device` covers connection and screen/device controls, `files` covers phone file transfer, and `dangerous` must be opted into explicitly: it unlocks `quick_action` with `reboot` (and the input/key-event tools added for agents). A tool call without its required scope returns an MCP error result and does nothing.

See `docs/API.md` for the HTTP security rules, token endpoints and action list.

Point your client at the absolute path to `mcp.mjs`. The examples below assume the repo is at `/Users/you/ADB-Anchor`; replace that path (and `node` if it is not on the client's `PATH`) with your own.

**Claude Code** — CLI or project `.mcp.json`:

```bash
claude mcp add adb-anchor -- node /Users/you/ADB-Anchor/mcp.mjs
```

```json
{
  "mcpServers": {
    "adb-anchor": {
      "command": "node",
      "args": ["/Users/you/ADB-Anchor/mcp.mjs"]
    }
  }
}
```

**Codex** — `~/.codex/config.toml`:

```toml
[mcp_servers.adb-anchor]
command = "node"
args = ["/Users/you/ADB-Anchor/mcp.mjs"]
```

**Cursor** — `.cursor/mcp.json` in a project or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "adb-anchor": {
      "command": "node",
      "args": ["/Users/you/ADB-Anchor/mcp.mjs"]
    }
  }
}
```

The server speaks newline-delimited JSON-RPC 2.0 on stdin/stdout, so you can also script it directly:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_status","arguments":{}}}' \
  | node mcp.mjs
```

See `docs/API.md` for the HTTP endpoints and `bin/adbanchor --help` for the CLI.

## Phone app (optional)

There is a small Android app for your phone, in `mobile/` (current version: **2.0**). It is a pager, remote control and clipboard/notification companion for ADB Anchor that talks to your Mac **directly over Wi-Fi**, not through ADB — so it opens, shows what's going on and still sends controls even when the ADB link has dropped. It cannot fix ADB by itself (Android doesn't let apps turn USB debugging on), but it can flip the Wi-Fi connection, reconnect, restart ADB and show the activity log from the phone.

What the phone does:

- **Instant alerts and push.** A foreground service keeps an SSE connection to the Mac, so drop/heal alerts and notifications arrive immediately; when that stream is not connected the app falls back to polling `/m/state`. A persistent status notification shows the link is watching.
- **Multi-Mac links.** Link several Macs, switch between them on the link screen, and let the app follow a Mac that moved to a new LAN address.
- **Shared clipboard.** When Clipboard sync is on, the clipboard card shows the current clip and history; tapping a clip copies it on the phone. Images arrive through the app's FileProvider, and copying from the phone sends text (or a PNG) back to the Mac.
- **Phone notifications on the Mac.** With notification access granted, the companion forwards Android notifications to the Mac, keeps them updated, and posts reply results back when you reply from the Mac.
- **Control deck.** Volume and brightness sliders (via ADB on the Mac), Mute/Unmute, Screenshot, Reconnect, Restart ADB, a clipboard peek, the Wi-Fi switch and the last five alerts.
- **Rules, ring and unlock.** Toggle the automation rules from the Rules card; answer a **ring** with a looping alarm and Stop action; and handle an **unlock request** with a full-screen screen that asks for the phone's own PIN/biometric.
- **Drop and heal alerts.** Notifications arrive on the **Connection alerts** channel when a phone drops or comes back (USB, Wi-Fi, or unplugged). Android 13+ asks for notification permission the first time; allow it, or turn notifications back on in Android settings.
- **Connection health pager.** The **Connection health** card shows 7-day uptime, drops in the last 24 hours and 7 days, a small 7-day drop chart, the last heal, recent drops and a live link-health ping to the Mac. These numbers come from the same stats as the Mac's `/api/snapshot` and work when ADB is down, as long as phone and Mac can still reach each other on the LAN.
- **Mac overview.** The hero card shows whether ADB is online, the Mac's Wi-Fi address and how long the helper has been running. Tiles below cover the ADB server, Mac address, phone link and Mac model, chip and macOS version.
- **Remote controls.** The phones connected to your Mac (pick one to control it), the selected phone's **Wi-Fi connection** switch, a plain-language hint, **Open wireless debugging settings**, **Restart ADB** / **Reconnect** / refresh buttons and recent **Activity**. Emulators are left out. The app follows your phone's light or dark mode and uses the same blue, sky, violet and pink palette.

Putting it on your phone and linking it:

1. On the Mac, open ADB Anchor and click **Phone app…** at the bottom of the sidebar.
2. With your phone connected (USB or Wi-Fi), click **Install on <phone>**. ADB Anchor installs the app and opens it with the Mac's address and code, so the phone links itself. Keep the phone unlocked during install.
3. Or download `ADB-Anchor-Mobile.apk` from the GitHub release (or build it above), copy it to the phone and install it. Open the app and either tap **Scan QR code** and point the camera at the one-time phone-link QR in the Mac's **Share as QR code** dialog, or type the two things shown in **Phone app…**: **Mac address** (e.g. `192.168.1.13:47824`) and the 6-digit **Access code**. The dialog also renders a QR for Android's wireless-debugging pairing. If you deny camera permission, the address and code fields stay available as the fallback.
4. Both the phone and the Mac need to be on the same Wi-Fi, with ADB Anchor running on the Mac. You only link once. A fresh install works with the current Mac build; updating the app keeps an existing link. Optional Android permissions can be granted later for notification forwarding (Notification access), clipboard copy actions, and full-screen ring/unlock prompts.

How the phone follows a moved Mac:

- The Mac's Wi-Fi address can change when your router hands out a new DHCP lease. You do not need to retype it: when the saved address stops answering, the phone sends a small UDP discovery probe to port `47825` (`ADB_ANCHOR_DISCOVERY_PORT` changes the Mac's responder port).
- The Mac answers with its name and phone listener port, the phone checks its saved token against that Mac, and switches to the new address automatically. The app shows **“Mac moved — reconnected to …”** and keeps working.
- The phone remembers the Mac's name and token only on the local network; nothing is sent to the internet. Manual address entry on the link screen stays available as a fallback for networks that block broadcast traffic.

Managing the link:

- **New code** in the Mac dialog generates a fresh 6-digit code. Phones that are already linked stay linked; the old code stops working.
- **Unlink all phones** (in the dialog) or **Unlink this phone** (in the phone app) revokes the phone's access. A phone that was unlinked shows the "Link to your Mac" link screen again.
- The listener for the phone app runs on port `47824` (`ADB_ANCHOR_MOBILE_PORT` changes it). Only a phone holding a link token can read status or send actions, and after 5 wrong codes from the same address further tries wait a minute. The Mac stores only a SHA-256 hash of each linked phone's token; the plaintext token is returned once when the phone links.
- If auto-rediscovery is blocked on your Wi-Fi, open **Phone app…** on the Mac for its current address, then unlink on the phone and link it again with the new address and code.

## Why the phone kept disconnecting

When the phone is still physically plugged in but ADB has lost it, ADB Anchor notices (it checks macOS's USB device list), restarts the ADB service for you, and logs "plugged in but ADB lost it — reconnecting…". It tries up to three times per drop, then shows a warning.

Things worth trying on your side if it keeps happening:

- Use a different USB cable or Mac port, and plug the phone straight into the Mac rather than through a hub.
- On the phone, turn off battery optimisation for Developer options / keep "USB debugging" allowed, and leave the phone unlocked when plugging in.
- Keep Wi-Fi connection on: when USB drops, the wireless link usually stays up and ADB Anchor reconnects it on its own.

## Where things live

- App files: repository root (`server.mjs`, `public/`, `ADB Anchor.app`)
- Phone app source: `mobile/` (Kotlin + Jetpack Compose; build with `./gradlew :app:assembleDebug`)
- Saved wireless connections, phone access code, rules, device nicknames, hashed phone tokens and the hashed API token: `~/Library/Application Support/ADB Anchor/config.json`
- Plaintext local API token (mode `600`): `~/Library/Application Support/ADB Anchor/api-token`
- Clipboard history and image files (when Clipboard sync is on): `clipboard.json` and `clips/` in the same Application Support folder
- Connection and agent audit history: `history.jsonl`; update downloads: `updates/`
- App and local helper log: `~/Library/Logs/ADBAnchor.log`
- Closing the window is fine — ADB Anchor hides it and stays in the menu bar, watching your phone. Choose **Quit** from the menu bar or **ADB Anchor → Quit ADB Anchor** to stop the app and its local helper (or `pkill -f 'adb-anchor/server.mjs'` if you started the server manually in a terminal).

## License

MIT — see [LICENSE](LICENSE).
