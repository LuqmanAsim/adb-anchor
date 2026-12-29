# ADB Anchor

**ADB Anchor** is a small macOS app that keeps your Android phone connected to ADB over USB and Wi-Fi, and reconnects it for you when it drops.

## Why it's different

- **It repairs the link, not just reports it.** If macOS still sees the phone on USB but ADB has lost it, ADB Anchor restarts the ADB service and reconnects automatically. Dropped Wi-Fi links are re-dialed every few seconds.
- **A phone app that works when ADB doesn't.** The Android companion talks to your Mac directly over Wi-Fi, out of band from ADB, so it can still show status, flip Wi-Fi, reconnect and restart ADB while the ADB link is down.
- **Agent-ready, with zero npm dependencies.** The whole backend is one plain-Node server with nothing to install. A CLI (`bin/adbanchor`) and a stdio MCP server (`mcp.mjs`) let Claude Code, Codex or Cursor inspect and drive a real device.

## Screenshots

_Placeholder — desktop and phone app screenshots will go here._

## Install from source

Requirements: macOS 12+, Node.js 18+ and Android platform-tools (`adb`) on your `PATH` or in `~/Library/Android/sdk/platform-tools`. There is no `npm install` step.

```bash
git clone https://github.com/LuqmanAsim/adb-anchor.git
cd adb-anchor
node server.mjs
```

Then open <http://127.0.0.1:47823>, or double-click `ADB Anchor.app` (the launcher finds this folder and Node on its own and puts ADB Anchor in the menu bar).

Optional phone app — build it with JDK 21 and the Android SDK, then put the APK in the project root so the desktop app can install it for you:

```bash
cd mobile
./gradlew :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk ../ADB-Anchor-Mobile.apk
```

`ADB-Anchor-Mobile.apk` is a build output and is not checked in.

## Open it

Double-click **ADB Anchor.app** in this folder (or a copy in `~/Applications`). It starts a tiny helper in the background and shows a colored anchor in the menu bar, with no Dock icon. Click the anchor to check your phone's status or choose **Open window**. A terminal is never needed.

## What the window shows

- **Devices** (left): every phone/emulator ADB can see. Click one to select it. The green dot means it's connected.
- **Wired connection**: your USB cable. "Connected" means ADB can talk to the phone.
- **Wi-Fi connection** switch: turns wireless ADB on or off for the selected phone.
- **Activity** (bottom): plain-language history of what happened and what ADB Anchor did about it.
- **Menu bar**: the anchor turns green when ADB and a device are healthy, amber when it is waiting or needs attention, and red when it cannot reach ADB. Its menu has a row per device with Wi-Fi toggle, Reconnect and Copy IP, plus recent activity and Restart ADB.

## Using the Wi-Fi switch

1. Plug the phone in with USB once and tap **Allow** on the phone if it asks.
2. Flip **Wi-Fi connection** on. The app switches the phone into TCP/IP mode, finds its Wi-Fi address and connects to it.
3. Once it says **Connected**, you can unplug the cable.

If the Wi-Fi link drops, ADB Anchor automatically tries to reconnect every few seconds. The connection goes through a small local bridge on this Mac, because macOS blocks `adb` itself from reaching devices on the local network directly.

Wi-Fi has to be switched on while the phone is visible to ADB (over USB, or already over Wi-Fi). Emulators don't support it.

Android 11+ wireless debugging can also be set up by hand: **Pair a phone…** → follow the three steps on the phone's *Wireless debugging* screen and type the address + 6-digit code. "Already paired?" connects with just the IP:port from that screen.

## Other buttons

- **Reconnect**: asks ADB to re-detect the selected phone right away.
- **Copy IP**: copies the phone's Wi-Fi address.
- **Forget phone**: removes a saved wireless connection. The phone is picked up again the next time it's plugged in or paired.
- **Restart ADB**: restarts the ADB background service. Safe to press when something looks stuck.
- **Phone app…** (bottom of the sidebar): shows the address and code for the Android companion app and can install it on the connected phone. See below.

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
bin/adbanchor install-apk
bin/adbanchor screenshot
bin/adbanchor restart-adb
```

Device arguments can be an entity id (for example `dev:322da9f923019c8`) or a name; if you leave it out, the selected device is used. Every command accepts `--json` for machine-readable output. `wait` exits `0` when the condition is met and `1` with a `Timed out after …` message when it expires. `install-apk` with no path installs the bundled phone companion app; with a path it sends that APK to the helper. Screenshots are saved to `~/Desktop` unless `settings.shotsDir` is set. Run `bin/adbanchor --help` for all options.

## MCP server

`mcp.mjs` is a zero-dependency stdio MCP server (JSON-RPC 2.0) that wraps the same local helper. Keep `node server.mjs` running. Tools: `list_devices`, `get_status`, `wait_for_device`, `wifi_on`, `wifi_off`, `reconnect`, `restart_adb`, `install_apk`, `screenshot`, `get_activity`.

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

There is a small Android app for your phone, in `mobile/` (current version: **1.2**). It is a pager plus remote control for ADB Anchor that talks to your Mac **directly over Wi-Fi**, not through ADB — so it opens, shows what's going on and still sends controls even when the ADB link has dropped. It cannot fix ADB by itself (Android doesn't let apps turn USB debugging on), but it can flip the Wi-Fi connection, reconnect, restart ADB and show the activity log from the phone.

What the phone does:

- **Drop and heal alerts.** Notifications arrive on the **Connection alerts** channel when a phone drops or comes back (USB, Wi-Fi, or unplugged). The Mac keeps a short alert feed and the app checks it every 2 seconds while open and every 15 seconds in the background, so a cable pull shows a banner within about 15 seconds while the app is alive in the background. Android 13+ asks for notification permission the first time; allow it, or turn notifications back on in Android settings.
- **Connection health pager.** The **Connection health** card shows 7-day uptime, drops in the last 24 hours and 7 days, a small 7-day drop chart, the last heal, recent drops and a live link-health ping to the Mac. These numbers come from the same stats as the Mac's `/api/snapshot` and work when ADB is down, as long as phone and Mac can still reach each other on the LAN.
- **Mac overview.** The hero card shows whether ADB is online, the Mac's Wi-Fi address and how long the helper has been running. Tiles below cover the ADB server, Mac address, phone link and Mac model, chip and macOS version.
- **Remote controls.** The phones connected to your Mac (pick one to control it), the selected phone's **Wi-Fi connection** switch, a plain-language hint, **Open wireless debugging settings**, **Restart ADB** / **Reconnect** / refresh buttons and recent **Activity**. Emulators are left out. The app follows your phone's light or dark mode and uses the same blue, sky, violet and pink palette.

Putting it on your phone and linking it:

1. On the Mac, open ADB Anchor and click **Phone app…** at the bottom of the sidebar.
2. With your phone connected (USB or Wi-Fi), click **Install on <phone>**. ADB Anchor installs the app and opens it with the Mac's address and code, so the phone links itself. Keep the phone unlocked during install.
3. Or download `ADB-Anchor-Mobile.apk` from the GitHub release (or build it above), copy it to the phone and install it. Open the app and type the two things shown in the dialog: **Mac address** (e.g. `192.168.1.13:47824`) and the 6-digit **Access code**.
4. Both the phone and the Mac need to be on the same Wi-Fi, with ADB Anchor running on the Mac. You only link once. A fresh install works with the current Mac build; updating the app keeps an existing link.

How the phone follows a moved Mac:

- The Mac's Wi-Fi address can change when your router hands out a new DHCP lease. You do not need to retype it: when the saved address stops answering, the phone sends a small UDP discovery probe to port `47825` (`ADB_ANCHOR_DISCOVERY_PORT` changes the Mac's responder port).
- The Mac answers with its name and phone listener port, the phone checks its saved token against that Mac, and switches to the new address automatically. The app shows **“Mac moved — reconnected to …”** and keeps working.
- The phone remembers the Mac's name and token only on the local network; nothing is sent to the internet. Manual address entry on the link screen stays available as a fallback for networks that block broadcast traffic.

Managing the link:

- **New code** in the Mac dialog generates a fresh 6-digit code. Phones that are already linked stay linked; the old code stops working.
- **Unlink all phones** (in the dialog) or **Unlink this phone** (in the phone app) revokes the phone's access. A phone that was unlinked shows the "Link to your Mac" link screen again.
- The listener for the phone app runs on port `47824` (`ADB_ANCHOR_MOBILE_PORT` changes it). Only a phone holding a link token can read status or send actions, and after 5 wrong codes from the same address further tries wait a minute.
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
- Saved wireless connections, phone access code and linked-phone tokens: `~/Library/Application Support/ADB Anchor/config.json`
- Background helper log: `~/Library/Logs/ADBAnchor.log`
- Closing the window is fine — ADB Anchor stays in the menu bar and keeps watching your phone. Choose **Quit** from the menu bar to stop both the helper and the menu bar icon (or `pkill -f 'adb-anchor/server.mjs'` if needed; adjust if you cloned into a different folder name).

## License

MIT — see [LICENSE](LICENSE).
