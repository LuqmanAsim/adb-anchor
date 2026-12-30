# ADB Anchor local API

The helper listens on `http://127.0.0.1:47823` by default (`ADB_ANCHOR_PORT` changes it). It is a plain HTTP/JSON API that only binds to loopback. The phone companion has its own authenticated LAN listener; see the README for that.

## Security and authentication

The local API rejects DNS-rebinding and cross-site browser requests:

- `Host` must name a loopback address (`127.0.0.1`, `localhost` or `[::1]`). Anything else returns HTTP `403`.
- If `Origin` or `Referer` is present, it must match the request's own loopback origin (`http://<host>/...`). Cross-origin values, including `Origin: null`, return HTTP `403`. CLI and helper requests that omit these headers are allowed.
- `POST` requests to `/api/*` other than `/api/upload-apk` must send `Content-Type: application/json`; form and plain-text posts return HTTP `415`. The APK upload keeps its raw `application/vnd.android.package-archive` body.
- JSON request bodies are capped at 64 KiB; larger bodies return HTTP `413`. The mobile listener separately caps its JSON bodies at 16 KiB and rate-limits `/m/link` and `/m/action` to 60 requests per minute per IP and route (HTTP `429` with `retry` seconds). The existing lockout after five wrong link codes stays in place.

### API token

On first start the helper generates a random per-install API token and writes it to `~/Library/Application Support/ADB Anchor/api-token` with mode `0600`. `config.json` stores only a salted SHA-256 hash in `apiTokenHash` (never the plaintext token). The CLI and MCP server read the token file automatically and send `Authorization: Bearer <token>`; scripts can do the same, or set `ADB_ANCHOR_TOKEN` to override the file.

By default `settings.requireToken` is `false`, so local callers keep working without the token. Turn it on with:

```bash
curl -s -X POST http://127.0.0.1:47823/api/action \
  -H 'Content-Type: application/json' \
  -d '{"type":"settings-set","settings":{"requireToken":true}}'
```

When `requireToken` is on, `POST /api/action` requires `Authorization: Bearer <token>` from non-browser callers; a missing or wrong token returns HTTP `401`. The browser UI stays exempt when it makes a same-origin request (a matching `Origin` or `Referer` is present). Read-only endpoints such as `/api/snapshot` and `/api/health` do not require the token.

```bash
curl -s -X POST http://127.0.0.1:47823/api/action \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $(cat "$HOME/Library/Application Support/ADB Anchor/api-token")" \
  -d '{"type":"refresh"}'
```

Phone companion link tokens are also stored as SHA-256 hashes in `config.mobileTokens`: `/m/link` returns the plaintext token once in its response, and the Mac keeps only the hash. Each token record also carries a stable `id` and the phone's display name (from `deviceName`, or the older `name` field). Existing plaintext entries are migrated to hashes and get an id on startup, so already-linked phones keep working.

## Conventions

- Request and response bodies are JSON (`Content-Type: application/json`).
- A successful action response is `{ "ok": true, ... }` with an optional human-readable `message` and optional action-specific fields such as `settings`, `services` or `needsReconnect`.
- A failed action response is `{ "ok": false, "error": "plain-language reason" }`. Action-level failures still use HTTP `200` so existing callers and the desktop UI can read the envelope; transport and security errors (bad Host/Origin, missing token, wrong content type, oversized body, bad query, wrong method) use HTTP `400`/`401`/`403`/`404`/`405`/`413`/`415` with the same `{ ok: false, error }` shape.
- Unknown fields in responses are safe to ignore. New optional fields may be added without changing `schemaVersion`.

## Endpoints

### `GET /api/health`

Liveness check. Useful before calling anything else.

```bash
curl -s http://127.0.0.1:47823/api/health
```

```json
{ "ok": true, "app": "adb-anchor", "pid": 12345 }
```

### `GET /api/version`

Returns the helper version and the snapshot schema version it speaks.

```bash
curl -s http://127.0.0.1:47823/api/version
```

```json
{ "ok": true, "app": "adb-anchor", "version": "1.2.0", "schemaVersion": 1 }
```

`schemaVersion` is bumped only if a snapshot field is removed or changes meaning. Adding optional fields keeps the same schema number.

### `GET /api/qr.svg`

Renders a QR code as an `image/svg+xml` response. Use `?for=link` to get a fresh phone-link QR: the response carries the encoded `adbanchor://link?host=<lan-ip>&port=<mobile-port>&code=<6 digits>&name=<mac>` URL in the `X-ADB-Anchor-Link` header (the 6-digit code works once and expires after 10 minutes; the normal `mobile.code` stays valid). Use `?for=url&url=<text>` to encode any short text. The response is `Cache-Control: no-store`; bad input returns `400`. These link codes are also what the desktop **Share as QR code** dialog uses.

### `GET /api/snapshot`

Returns everything the desktop window needs in one object. The top-level `schemaVersion` field is stable for the shape below:

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Snapshot schema number (currently `1`). |
| `app` | Always `"adb-anchor"`. |
| `version` | Helper version string, same as `/api/version`. |
| `adb` | `{ found, version, serverOk, error }` for the ADB binary and server. |
| `entities` | Devices and saved phones, each with `id`, `kind` (`phone` or `emulator`), `name`, `nickname`, `deviceKey`, `online`, `status`, `wired`, `wifi`, `ip`, `battery`, `busy`, `saved`, `pairing`. |
| `selectedId` | Entity currently selected in the window, or `null`. |
| `logs` | Recent activity, oldest first: `{ t, level, text }`. `level` may be `info`, `ok`, `warn`, `error` or `agent`; agent audit entries are also in `history.jsonl`. |
| `mobile` | Phone companion details: `port`, `host`, `address`, `code`, `linked`, `links` (linked phones with `id`, `name`, `createdAt`, `lastSeen`), `hasApk`, `listening`. |
| `settings` | `{ keepRunning, launchAtLogin, notify, webhookUrl, shotsDir, keepPairing, autoWireless, requireToken, pausedUntil, notificationsMutedUntil }`. `shotsDir` is the screenshot folder; empty means `~/Desktop`. |
| `stats` | `{ drops24h, drops7d, uptimePct7d, lastDrop, lastHeal, series7d }`. Timestamps are epoch milliseconds or `null`. |
| `diagnosis` | Plain-language diagnosis data used by the troubleshooting panel. |
| `healStats` | Per-step heal attempts/wins and the last successful fix. |
| `recordings` | Active screen recordings as `{ entityId, startedAt }`; empty when none are being recorded. |
| `scrcpy` | `{ found }` — whether the `scrcpy` binary is available for the Mirror button. |
| `update` | `{ enabled, checkedAt, latest, url, available, error, asset, download }` — latest GitHub release check and background download state (`download: { state, pct, path, error, version, bytes, total, verified }`). Set `ADB_ANCHOR_UPDATE_CHECK=0` to disable, or `ADB_ANCHOR_RELEASES_URL` to point at another latest-release JSON endpoint. |
| `pairing` | Nearest/selected endpoint's wireless pairing expiry: `{ entityId, expiresAt, expiresInDays, neverExpires, checkedAt }`, or `null`. |
| `paused`, `pausedUntil` | Whether watching (auto-heal and notifications) is paused and until when (epoch ms, `0` when active). |
| `notificationsMuted`, `notificationsMutedUntil` | Whether banners are muted and until when (epoch ms, `0` when active). |
| `notifications` | Recent alert ring (newest last), each `{ id, kind, title, body, actions, deviceIp?, entityId?, muted? }`, consumed by the menu bar helper. |
| `helper` | `{ present, lastSeenAt }` — whether the menu bar helper has posted presence recently. |
| `setupDone`, `historyDays` | First-run checklist completion flag and history retention window in days. |

```bash
curl -s http://127.0.0.1:47823/api/snapshot
```

### `GET /api/wait`

Long-polls until a device condition is true or the timeout expires. This is the building block for scripts and agents that need to react to a phone appearing or disappearing instead of sleeping in a loop.

Query parameters:

| Parameter | Values | Default | Notes |
| --- | --- | --- | --- |
| `until` | `device-online` or `device-offline` | `device-online` | Required condition. |
| `entityId` | Entity id from `/api/snapshot` | omitted | With an id, watches that entity. A missing entity counts as offline. Without an id, `device-online` matches when **any** entity is online and `device-offline` matches when **none** are online. |
| `timeoutMs` | `0`–`120000` | `30000` | Whole milliseconds. `0` checks immediately. |

The response always has `ok: true` once the request is valid, even on timeout:

```json
{
  "ok": true,
  "until": "device-online",
  "entityId": "dev:322da9f923019c8",
  "matched": true,
  "timedOut": false,
  "timeoutMs": 30000,
  "waitedMs": 412,
  "entity": { "id": "dev:322da9f923019c8", "online": true },
  "snapshot": { "schemaVersion": 1 }
}
```

`entity` is the matched entity when there is one, otherwise `null`. `snapshot` is the full snapshot at completion. On timeout `matched` is `false`, `timedOut` is `true`, and `snapshot` shows why.

Immediate offline check (works even if no phone has that id):

```bash
curl -s "http://127.0.0.1:47823/api/wait?until=device-offline&entityId=missing-entity&timeoutMs=0"
```

Timeout example (returns after about 100 ms with `timedOut: true`):

```bash
curl -s "http://127.0.0.1:47823/api/wait?until=device-online&entityId=missing-entity&timeoutMs=100"
```

Invalid parameters return HTTP `400`:

```bash
curl -s "http://127.0.0.1:47823/api/wait?until=something-else"
```

```json
{ "ok": false, "error": "until must be device-online or device-offline." }
```

### `GET /api/history.csv`

Downloads connection history as CSV (`time,entity,kind`). Optional `days` query parameter limits the window (1–3650, default `historyDays`/90). Connection events use `kind` values `drop`, `heal`, `fail` and `connect`; agent audit entries use `kind: "agent"`.

### `GET /api/activity`

Returns recent activity from `history.jsonl`, oldest first. Query parameters: optional `agent=1` (or `true`) to return only agent audit entries, and optional `limit` (1–500, default 100). The response is `{ ok: true, agent: <boolean>, activity: [...] }`. Agent rows include `{ ts, entity, kind: "agent", client, tool, args, ok, error, ms }`; the CLI command `adbanchor activity [--agent] [--limit <n>] [--json]` wraps this endpoint.

### Agent audit log

The MCP server records every tool call (including refused scopes and failed calls) by posting to `POST /api/action` with `type: "agent-audit"`. The client name comes from the MCP `initialize` `clientInfo.name` (falling back to `unknown`). The helper stores one JSON line per call with `kind: "agent"` in `history.jsonl` and adds a `level: "agent"` entry to `logs` for the desktop activity feed, which shows an **agent** tag. Arguments are scrubbed before storage: keys such as `token`, `secret`, `password`, `authorization`, `api_key`, `code` and `text` are replaced with `[redacted]`, and `input_text`/`input` values are always redacted. The full input text is never written to logs or history.

### `POST /api/helper-presence`

Called by the menu bar helper every 10 seconds. While presence is fresh, desktop banners are posted through the helper instead of `osascript`.

### `POST /api/upload-apk`

Uploads an APK from the desktop window (used by drag-and-drop and the file picker) and installs it on the selected phone. Query parameters are `entityId` and `name` (the original `.apk` filename). The request body is the raw APK bytes; responses use the normal action envelope. The temporary upload is deleted after the install attempt.

```bash
curl -s -X POST "http://127.0.0.1:47823/api/upload-apk?entityId=dev:322da9f923019c8&name=app.apk" \
  -H 'Content-Type: application/vnd.android.package-archive' \
  --data-binary @app.apk
```

```json
{ "ok": true, "message": "Installed app.apk on Pixel 9." }
```

### `POST /api/action`

Runs an action. Send JSON with a `type` field. Every response uses the action envelope described above.

```bash
curl -s -X POST http://127.0.0.1:47823/api/action \
  -H 'Content-Type: application/json' \
  -d '{"type":"refresh"}'
```

```json
{ "ok": true }
```

Unknown action example:

```bash
curl -s -X POST http://127.0.0.1:47823/api/action \
  -H 'Content-Type: application/json' \
  -d '{"type":"not-a-real-action"}'
```

```json
{ "ok": false, "error": "Unknown action" }
```

Supported actions:

| `type` | Parameters | What it does |
| --- | --- | --- |
| `refresh` | — | Re-read ADB devices and phone metadata now. |
| `select` | `id` | Selects an entity in the desktop window. |
| `mdns-refresh` | — | Refreshes mDNS services; returns `services`. |
| `wireless-on`, `wireless-off` | `entityId` | Turns Wi-Fi ADB on or off for a phone. |
| `wireless` | `entityId`, `on` | Turns Wi-Fi on/off based on a boolean. |
| `reconnect` | `entityId` | Reconnects the selected phone over USB or Wi-Fi. |
| `restart-adb` | — | Restarts the ADB server; returns `needsReconnect` when pairs need attention. |
| `connect-address` | `address` (`host:port`) | Connects to an already-paired wireless debugging endpoint. |
| `pair` | `address`, `code` | Pairs using a 6-digit wireless debugging code. |
| `forget` | `entityId` | Removes a saved Wi-Fi phone. |
| `settings-set` | `{ settings: { keepRunning, launchAtLogin, notify, webhookUrl, shotsDir, requireToken, keepPairing, autoWireless } }` (or flat fields) | Updates settings; returns `settings`. `shotsDir` accepts `~`, `~/folder`, an absolute path, or a path relative to your home folder. `requireToken` turns on bearer-token checks for `/api/action` (browser UI stays exempt). |
| `webhook-test` | optional `url` | Sends a test webhook. |
| `mobile-qr` | — | Makes a fresh single-use phone-link code and returns `url`, `svg` (and `code`, `host`, `port`, `name`, `expiresAt`), plus a `pairing` object with `url`/`svg`/`expiresAt` for Android wireless-debugging QR pairing (`WIFI:T:ADB;S:<service>;P:<password>;;`) when ADB is available. |
| `mobile-new-code` | — | Generates a fresh 6-digit phone link code. |
| `mobile-unlink-one` | `id` | Revokes one linked phone token by its `mobile.links[].id`. |
| `mobile-unlink-all` | — | Revokes every linked phone token. |
| `install-mobile` | `entityId` | Installs and launches the companion APK on a connected phone. |
| `install-apk` | `entityId`, `path` | Installs an `.apk` file on a connected phone; returns the resolved `path` in the result. |
| `screenshot` | `entityId` | Captures the phone screen to a PNG in `shotsDir` (default `~/Desktop`); returns the saved `path` and a `message`. |
| `record` | `entityId`, `op`: `start` or `stop` | Starts `screenrecord` on the phone, or stops it, pulls the MP4 into `shotsDir`, and returns the saved `path`. |
| `reveal` | `path` | Reveals a recently captured screenshot or recording in Finder. Only files produced during this run are accepted. |
| `mirror` | `entityId` | Launches `scrcpy -s <serial>` against the same adb server ADB Anchor uses. |
| `quick` | `entityId`, `name`: `wireless-debugging`, `developer-options`, `stay-awake-on`, `stay-awake-off`, `reboot` | Runs a phone quick action through `adb shell` (or `adb reboot`). |
| `open-url` | `entityId`, `url` | Opens an `http`/`https` link or an app deep link (`scheme://...`) on the phone with `am start -a android.intent.action.VIEW -d <url>`. Unsafe schemes such as `file:`, `content:`, `javascript:` and `ftp:` are rejected. |
| `launch-app` | `entityId`, `package` | Launches an installed app's launcher activity with `monkey -p <package> -c android.intent.category.LAUNCHER 1`. `package` must be a valid Android package name. |
| `stop-app` | `entityId`, `package` | Force-stops an installed app with `am force-stop <package>`. |
| `list-packages` | `entityId` | Lists installed third-party packages from `pm list packages -3` (prefix stripped) in the `packages` array. |
| `push-file` | `entityId`, `path` (local file) | Pushes a local file to `/sdcard/Download/<basename>` on the phone. |
| `pull-file` | `entityId`, `remote` (absolute phone path), `destination` (local path) | Pulls a file from the phone. `remote` must be absolute and contain no `..` segments. |
| `input` | `entityId`, `mode`: `text` or `keyevent`, `value` | Types text or sends an allowlisted key event (`HOME`, `BACK`, `ENTER`, `TAB`, `DEL`, `APP_SWITCH`, `POWER`). Input text is never logged. |
| `recent-errors` | `entityId`, optional `package`, optional `lines` (1–50) | Runs `logcat -d -t 400 *:E`, optionally filters to a package (via `pidof`), and returns at most 50 lines capped at 8 KB in `lines` with `count`, `bytes` and `truncated`. This is a compact recent-errors summary, not a log viewer. |
| `agent-audit` | `client`, `tool`, `args`, `ok`, `error`, `ms` | Records an MCP tool call as a `kind: "agent"` entry in `history.jsonl` and an `agent` activity log line. Arguments are redacted server-side; this is what the MCP server uses for the audit trail. |
| `system-event` | `event`: `wake` or `network-change` | Fast reconnect path from the menu bar helper (throttled to once per 5 seconds). |
| `watch-pause` | `minutes` (1–1440), optional `force` | Pauses auto-heal and notifications for a while. |
| `watch-resume` | — | Resumes watching immediately. |
| `device-rename` | `entityId`, `nickname` | Sets or clears a device nickname. |
| `reconnect-all` | — | Reconnects every saved endpoint. |
| `connect-saved` | — | Connects all saved Wi-Fi endpoints. |
| `keep-pairing` | optional `entityId` | Sets Android's `adb_allowed_connection_time` to `0` and enables `keepPairing`. |
| `notify-mute` | `minutes` (0–1440) | Mutes notification banners for a while without stopping healing (`0` unmutes). |
| `setup-dismiss` | — | Marks the first-run setup checklist as done. |
| `diagnostics` | — | Returns a redacted diagnostics bundle in `text` and `json` form. |
| `update-download` | — | Downloads and verifies the latest release macOS zip in the background. |
| `update-install` | optional `dryRun` | Validates the downloaded bundle and installs/relaunches it (or reports the verified path for source runs). |
| `quit` | — | Stops the helper after replying. |

`GET /api/action` returns HTTP `405`:

```json
{ "ok": false, "error": "Use POST /api/action with a JSON body." }
```
