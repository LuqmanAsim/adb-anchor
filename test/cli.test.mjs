import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEVICE_ID,
  DEVICE_LINE,
  DEVICE_NAME,
  resolveFreeTcpPort,
  startTestServer,
  runCli,
  sleep,
  waitFor,
  postAction,
  apiJson,
} from './helpers.mjs';

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Expected JSON, got: ${text}\n${e.message}`);
  }
}

test('CLI against the fake adb helper', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  await t.test('status, devices and logs read the snapshot', async () => {
    const human = await runCli(['status'], { env: server.env });
    assert.equal(human.code, 0, human.stderr);
    assert.match(human.stdout, /ADB Anchor 0\.2\.0 \(schema 1\)/);
    assert.match(human.stdout, /ADB: online/);
    assert.match(human.stdout, /Pixel 9/);

    const status = await runCli(['status', '--json'], { env: server.env });
    assert.equal(status.code, 0, status.stderr);
    const statusJson = parseJson(status.stdout);
    assert.equal(statusJson.schemaVersion, 1);
    assert.equal(statusJson.entities[0].id, DEVICE_ID);
    assert.equal(statusJson.entities[0].name, DEVICE_NAME);
    assert.equal(statusJson.entities[0].online, true);

    const devices = await runCli(['devices'], { env: server.env });
    assert.equal(devices.code, 0, devices.stderr);
    assert.match(devices.stdout, /dev:deadbeef00000001/);
    assert.match(devices.stdout, /online/);

    const devicesJson = await runCli(['devices', '--json'], { env: server.env });
    assert.equal(devicesJson.code, 0, devicesJson.stderr);
    const snapshot = parseJson(devicesJson.stdout);
    assert.equal(snapshot.schemaVersion, 1);
    assert.equal(snapshot.entities.length, 1);
    assert.equal(snapshot.entities[0].id, DEVICE_ID);

    const logs = await runCli(['logs', '--limit', '2', '--json'], { env: server.env });
    assert.equal(logs.code, 0, logs.stderr);
    const logsJson = parseJson(logs.stdout);
    assert.equal(logsJson.ok, true);
    assert.ok(Array.isArray(logsJson.logs));
    assert.ok(logsJson.logs.length <= 2);
  });

  await t.test('version prints helper and schema version', async () => {
    const res = await runCli(['--version'], { env: server.env });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout.trim(), '0.2.0 (schema 1)');
    const json = await runCli(['--version', '--json'], { env: server.env });
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(parseJson(json.stdout), { ok: true, app: 'adb-anchor', version: '0.2.0', schemaVersion: 1 });
  });

  await t.test('reconnect resolves a device by name', async () => {
    const human = await runCli(['reconnect', DEVICE_NAME], { env: server.env });
    assert.equal(human.code, 0, human.stderr);
    assert.match(human.stdout, /Reconnecting Pixel 9/);

    const json = await runCli(['reconnect', '--entity', DEVICE_ID, '--json'], { env: server.env });
    assert.equal(json.code, 0, json.stderr);
    assert.equal(parseJson(json.stdout).ok, true);
    assert.match(server.calls(), /-s fake-serial reconnect/);
  });

  await t.test('install-apk validates files and reports install failures deterministically', async () => {
    const goodApk = path.join(server.home, 'sample.apk');
    fs.writeFileSync(goodApk, 'fake apk bytes');

    const ok = await runCli(['install-apk', goodApk, '--json'], { env: server.env });
    assert.equal(ok.code, 0, ok.stderr);
    const okJson = parseJson(ok.stdout);
    assert.equal(okJson.ok, true);
    assert.equal(okJson.message, 'Installed sample.apk on Pixel 9.');
    assert.equal(okJson.path, goodApk);

    const missingPath = path.join(server.home, 'missing.apk');
    const missing = await runCli(['install-apk', missingPath, '--json'], { env: server.env });
    assert.equal(missing.code, 1);
    assert.deepEqual(parseJson(missing.stdout), { ok: false, error: `APK file not found: ${missingPath}` });

    const wrongExt = path.join(server.home, 'notes.txt');
    fs.writeFileSync(wrongExt, 'not an apk');
    const wrong = await runCli(['install-apk', wrongExt, '--json'], { env: server.env });
    assert.equal(wrong.code, 1);
    assert.deepEqual(parseJson(wrong.stdout), { ok: false, error: 'Pick an .apk file.' });

    server.sentinel('install-fail', 'INSTALL_FAILED_UPDATE_INCOMPATIBLE');
    const failed = await runCli(['install-apk', goodApk, '--json'], { env: server.env });
    server.clearSentinel('install-fail');
    assert.equal(failed.code, 1);
    assert.deepEqual(parseJson(failed.stdout), {
      ok: false,
      error: "The phone didn't accept the app (update incompatible). Unlock the phone and try again.",
    });

    const upload = await fetch(`${server.baseUrl}/api/upload-apk?name=dropped%20app.apk&entityId=${encodeURIComponent(DEVICE_ID)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.android.package-archive' },
      body: Buffer.from('fake uploaded apk'),
    });
    assert.equal(upload.status, 200);
    assert.deepEqual(await upload.json(), {
      ok: true,
      message: 'Installed dropped app.apk on Pixel 9.',
    });
    assert.match(server.calls(), /-s fake-serial install -r .*uploads\/upload-.*\.apk/);

    const wrongUpload = await fetch(`${server.baseUrl}/api/upload-apk?name=notes.txt&entityId=${encodeURIComponent(DEVICE_ID)}`, {
      method: 'POST',
      body: 'nope',
    });
    assert.deepEqual(await wrongUpload.json(), { ok: false, error: 'Pick an .apk file.' });
  });

  await t.test('screenshot saves PNG bytes and reports capture failures', async () => {
    const shotsDir = path.join(server.home, 'shots');
    const set = await postAction(server, { type: 'settings-set', settings: { shotsDir } });
    assert.equal(set.body.ok, true);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.settings.shotsDir, shotsDir);

    const ok = await runCli(['screenshot', DEVICE_NAME, '--json'], { env: server.env });
    assert.equal(ok.code, 0, ok.stderr);
    const okJson = parseJson(ok.stdout);
    assert.equal(okJson.ok, true);
    assert.ok(okJson.path.startsWith(shotsDir + path.sep));
    assert.equal(okJson.message, `Screenshot saved to ${okJson.path}`);
    const bytes = fs.readFileSync(okJson.path);
    assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(bytes.subarray(8).toString(), 'FAKEPNG');

    server.sentinel('screenshot-fail', '');
    const failed = await runCli(['screenshot', '--entity', DEVICE_ID, '--json'], { env: server.env });
    server.clearSentinel('screenshot-fail');
    assert.equal(failed.code, 1);
    assert.deepEqual(parseJson(failed.stdout), {
      ok: false,
      error: "Couldn't capture the screen from the phone. Unlock it and try again.",
    });
  });

  await t.test('record start/stop pulls an MP4 and reveal uses the captured file', async () => {
    const shotsDir = path.join(server.home, 'recordings');
    const set = await postAction(server, { type: 'settings-set', settings: { shotsDir } });
    assert.equal(set.body.ok, true);

    const start = await runCli(['record', 'start', DEVICE_NAME, '--json'], { env: server.env });
    assert.equal(start.code, 0, start.stderr);
    const startJson = parseJson(start.stdout);
    assert.equal(startJson.ok, true);
    assert.equal(startJson.recording.entityId, DEVICE_ID);
    assert.match(server.calls(), /-s fake-serial shell screenrecord --time-limit 180 \/sdcard\/adb-anchor-.*\.mp4/);

    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.recordings.length, 1);
    assert.equal(snap.body.recordings[0].entityId, DEVICE_ID);

    const stop = await runCli(['record', 'stop', '--json'], { env: server.env });
    assert.equal(stop.code, 0, stop.stderr);
    const stopJson = parseJson(stop.stdout);
    assert.equal(stopJson.ok, true);
    assert.ok(stopJson.path.startsWith(shotsDir + path.sep));
    assert.ok(stopJson.path.endsWith('.mp4'));
    assert.equal(fs.readFileSync(stopJson.path, 'utf8'), 'FAKEMP4');
    assert.equal(stopJson.message, `Recording saved to ${stopJson.path}`);
    assert.match(server.calls(), /-s fake-serial pull \/sdcard\/adb-anchor-.*\.mp4 /);
    assert.match(server.calls(), /-s fake-serial shell rm -f \/sdcard\/adb-anchor-/);

    const second = await runCli(['record', 'stop', '--json'], { env: server.env });
    assert.equal(second.code, 1);
    assert.deepEqual(parseJson(second.stdout), { ok: false, error: 'This phone is not recording.' });

    const reveal = await runCli(['reveal', stopJson.path, '--json'], { env: server.env });
    assert.equal(reveal.code, 0, reveal.stderr);
    assert.deepEqual(parseJson(reveal.stdout), { ok: true, message: 'Revealed in Finder.' });
  });

  await t.test('wifi on connects through the fake adb connect and wifi off disconnects', async () => {
    const on = await runCli(['wifi', 'on', DEVICE_NAME, '--json'], { env: server.env });
    assert.equal(on.code, 0, on.stderr);
    const onJson = parseJson(on.stdout);
    assert.equal(onJson.ok, true);
    assert.match(onJson.message, /Wi-Fi is on for Pixel 9/);
    assert.match(server.calls(), /^connect 192\.168\.1\.50:5555$/m);

    const off = await runCli(['wifi', 'off', '--entity', DEVICE_ID, '--json'], { env: server.env });
    assert.equal(off.code, 0, off.stderr);
    assert.equal(parseJson(off.stdout).message, 'Wi-Fi is off for Pixel 9.');
    assert.match(server.calls(), /^disconnect 192\.168\.1\.50:5555$/m);

    const human = await runCli(['wifi', 'off', DEVICE_NAME], { env: server.env });
    assert.equal(human.code, 0, human.stderr);
    assert.equal(human.stdout.trim(), 'Wi-Fi is off for Pixel 9.');
  });

  await t.test('connect accepts host:port and gives a stable validation error', async () => {
    const ok = await runCli(['connect', '192.168.1.50:5555', '--json'], { env: server.env });
    assert.equal(ok.code, 0, ok.stderr);
    assert.equal(parseJson(ok.stdout).message, 'Connected to 192.168.1.50:5555.');

    const bad = await runCli(['connect', 'not-an-address', '--json'], { env: server.env });
    assert.equal(bad.code, 1);
    assert.deepEqual(parseJson(bad.stdout), { ok: false, error: 'Enter an address like 192.168.1.4:5555' });

    const badHuman = await runCli(['connect', 'not-an-address'], { env: server.env });
    assert.equal(badHuman.code, 1);
    assert.equal(badHuman.stderr.trim(), 'Error: Enter an address like 192.168.1.4:5555');
  });

  await t.test('restart-adb restarts the fake adb server', async () => {
    const res = await runCli(['restart-adb', '--json'], { env: server.env });
    assert.equal(res.code, 0, res.stderr);
    const json = parseJson(res.stdout);
    assert.equal(json.ok, true);
    assert.equal(json.message, 'ADB server restarted.');
    assert.match(server.calls(), /^kill-server$/m);
    assert.match(server.calls(), /^start-server$/m);
  });

  await t.test('wait times out with a deterministic error and exit code 1', async () => {
    const started = Date.now();
    const res = await runCli(['wait', '--entity', 'missing-entity', '--timeout', '100', '--json'], { env: server.env });
    const elapsed = Date.now() - started;
    assert.equal(res.code, 1);
    assert.ok(elapsed >= 90, `expected to wait at least 90ms, took ${elapsed}ms`);
    const json = parseJson(res.stdout);
    assert.equal(json.ok, false);
    assert.equal(json.timedOut, true);
    assert.equal(json.error, 'Timed out after 100ms waiting for device-online (missing-entity).');
    assert.equal(json.entityId, 'missing-entity');

    const human = await runCli(['wait', '--entity', 'missing-entity', '--timeout', '50'], { env: server.env });
    assert.equal(human.code, 1);
    assert.equal(human.stderr.trim(), 'Error: Timed out after 50ms waiting for device-online (missing-entity).');
  });

  await t.test('usage errors and an unreachable helper fail predictably', async () => {
    const badTimeout = await runCli(['wait', '--timeout', '999999', '--json'], { env: server.env });
    assert.equal(badTimeout.code, 2);
    assert.deepEqual(parseJson(badTimeout.stdout), { ok: false, error: '--timeout must be a whole number from 0 to 120000.' });

    const unknown = await runCli(['nosuchcommand', '--json'], { env: server.env });
    assert.equal(unknown.code, 2);
    assert.deepEqual(parseJson(unknown.stdout), { ok: false, error: 'Unknown command: nosuchcommand' });

    const port = await resolveFreeTcpPort();
    const base = `http://127.0.0.1:${port}`;
    const offline = await runCli(['status', '--json'], { env: { ...server.env, ADB_ANCHOR_URL: base } });
    assert.equal(offline.code, 1);
    assert.deepEqual(parseJson(offline.stdout), {
      ok: false,
      error: `Could not reach ADB Anchor at ${base}. Is it running?`,
    });
  });
});

test('CLI wait returns when a phone appears', async (t) => {
  const server = await startTestServer({ devices: [], waitForDevice: false });
  t.after(() => server.cleanup());

  const before = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(before.body.entities.length, 0);

  let finished = false;
  const waiting = runCli(['wait', '--until', 'device-online', '--timeout', '6000', '--json'], {
    env: server.env,
    timeoutMs: 12000,
  }).then((res) => {
    finished = true;
    return res;
  });

  await sleep(350);
  assert.equal(finished, false, 'wait should still be pending before the phone appears');
  server.writeDevices([DEVICE_LINE]);

  const res = await waiting;
  assert.equal(res.code, 0, res.stderr);
  const json = parseJson(res.stdout);
  assert.equal(json.ok, true);
  assert.equal(json.matched, true);
  assert.equal(json.timedOut, false);
  assert.equal(json.entity.online, true);
  assert.ok(json.entity.id, 'wait result should include the device that appeared');

  await waitFor(async () => {
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    return snap.body.entities.some((e) => e.id === DEVICE_ID && e.online);
  }, { label: 'fake phone metadata' });
});
