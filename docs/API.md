# ADB Anchor local API

The helper listens on `http://127.0.0.1:47823` by default (`ADB_ANCHOR_PORT` changes it). It is a plain HTTP/JSON API with no authentication because it only binds to loopback. The phone companion has its own authenticated LAN listener; see the README for that.

## Conventions

- Request and response bodies are JSON (`Content-Type: application/json`).
- A successful action response is `{ "ok": true, ... }` with an optional human-readable `message` and optional action-specific fields such as `settings`, `services` or `needsReconnect`.
- A failed action response is `{ "ok": false, "error": "plain-language reason" }`. Action-level failures still use HTTP `200` so existing callers and the desktop UI can read the envelope; transport and route errors (bad query, wrong method) use HTTP `400`/`404`/`405` with the same `{ ok: false, error }` shape.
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
{ "ok": true, "app": "adb-anchor", "version": "1.0.0", "schemaVersion": 1 }
```

`schemaVersion` is bumped only if a snapshot field is removed or changes meaning. Adding optional fields keeps the same schema number.

### `GET /api/snapshot`

Returns everything the desktop window needs in one object. The top-level `schemaVersion` field is stable for the shape below:

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Snapshot schema number (currently `1`). |
| `app` | Always `"adb-anchor"`. |
| `version` | Helper version string, same as `/api/version`. |
| `adb` | `{ found, version, serverOk, error }` for the ADB binary and server. |
| `entities` | Devices and saved phones, each with `id`, `kind` (`phone` or `emulator`), `name`, `online`, `status`, `wired`, `wifi`, `ip`, `battery`, `busy`, `saved`. |
| `selectedId` | Entity currently selected in the window, or `null`. |
| `logs` | Recent activity, oldest first: `{ t, level, text }`. |
| `mobile` | Phone companion details: `port`, `host`, `address`, `code`, `linked`, `hasApk`, `listening`. |
| `settings` | `{ keepRunning, launchAtLogin, notify, webhookUrl, shotsDir }`. `shotsDir` is the screenshot folder; empty means `~/Desktop`. |
| `stats` | `{ drops24h, drops7d, uptimePct7d, lastDrop, lastHeal, series7d }`. Timestamps are epoch milliseconds or `null`. |
| `diagnosis` | Plain-language diagnosis data used by the troubleshooting panel. |
| `healStats` | Per-step heal attempts/wins and the last successful fix. |
| `recordings` | Active screen recordings as `{ entityId, startedAt }`; empty when none are being recorded. |
| `scrcpy` | `{ found }` — whether the `scrcpy` binary is available for the Mirror button. |
| `update` | `{ enabled, checkedAt, latest, url, available, error }` — latest GitHub release check; only drives the in-app banner. Set `ADB_ANCHOR_UPDATE_CHECK=0` to disable, or `ADB_ANCHOR_RELEASES_URL` to point at another latest-release JSON endpoint. |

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
| `settings-set` | `{ settings: { keepRunning, launchAtLogin, notify, webhookUrl, shotsDir } }` (or flat fields) | Updates settings; returns `settings`. `shotsDir` accepts `~`, `~/folder`, an absolute path, or a path relative to your home folder. |
| `webhook-test` | optional `url` | Sends a test webhook. |
| `mobile-new-code` | — | Generates a fresh 6-digit phone link code. |
| `mobile-unlink-all` | — | Revokes every linked phone token. |
| `install-mobile` | `entityId` | Installs and launches the companion APK on a connected phone. |
| `install-apk` | `entityId`, `path` | Installs an `.apk` file on a connected phone; returns the resolved `path` in the result. |
| `screenshot` | `entityId` | Captures the phone screen to a PNG in `shotsDir` (default `~/Desktop`); returns the saved `path` and a `message`. |
| `record` | `entityId`, `op`: `start` or `stop` | Starts `screenrecord` on the phone, or stops it, pulls the MP4 into `shotsDir`, and returns the saved `path`. |
| `reveal` | `path` | Reveals a recently captured screenshot or recording in Finder. Only files produced during this run are accepted. |
| `mirror` | `entityId` | Launches `scrcpy -s <serial>` against the same adb server ADB Anchor uses. |
| `quick` | `entityId`, `name`: `wireless-debugging`, `developer-options`, `stay-awake-on`, `stay-awake-off`, `reboot` | Runs a phone quick action through `adb shell` (or `adb reboot`). |
| `quit` | — | Stops the helper after replying. |

`GET /api/action` returns HTTP `405`:

```json
{ "ok": false, "error": "Use POST /api/action with a JSON body." }
```
