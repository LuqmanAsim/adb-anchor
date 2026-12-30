import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startTestServer,
  apiJson,
  postAction,
  waitFor,
  sleep,
  runCli,
  DEVICE_ID,
  DEVICE_LINE,
  USB_SERIAL,
} from './helpers.mjs';

const DAY = 24 * 60 * 60 * 1000;

test('system events, rename, bulk actions, pause, mute and helper presence', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  let res = await postAction(server, { type: 'system-event', event: 'wake' });
  assert.equal(res.body.ok, true);
  await waitFor(async () => {
    const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    return snap.logs.some((l) => l.text.includes('Woke from sleep'));
  }, { label: 'wake log' });
  res = await postAction(server, { type: 'system-event', event: 'network-change' });
  assert.equal(res.body.ok, true);
  // Throttled straight after the first event.
  assert.equal(res.body.throttled, true);

  res = await postAction(server, { type: 'device-rename', entityId: DEVICE_ID, nickname: 'Work phone' });
  assert.equal(res.body.ok, true);
  let snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.entities.find((e) => e.id === DEVICE_ID).nickname, 'Work phone');
  assert.equal(snap.setupDone, true, 'existing config skips first-run checklist');

  assert.equal((await postAction(server, { type: 'reconnect-all' })).body.ok, true);
  assert.equal((await postAction(server, { type: 'connect-saved' })).body.ok, true);

  res = await postAction(server, { type: 'watch-pause', minutes: 30 });
  assert.equal(res.body.ok, true);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.paused, true);
  assert.ok(snap.pausedUntil > Date.now());
  res = await postAction(server, { type: 'watch-resume' });
  assert.equal(res.body.ok, true);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.paused, false);

  res = await postAction(server, { type: 'notify-mute', minutes: 60 });
  assert.equal(res.body.ok, true);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.notificationsMuted, true);
  assert.ok(snap.notificationsMutedUntil > Date.now());

  res = await apiJson(server.baseUrl, '/api/helper-presence', { method: 'POST', body: {} });
  assert.equal(res.body.ok, true);
  await waitFor(async () => (await apiJson(server.baseUrl, '/api/snapshot')).body.helper.present, { label: 'helper presence' });

  res = await postAction(server, { type: 'settings-set', settings: { autoWireless: true, keepPairing: true } });
  assert.equal(res.body.ok, true);
  assert.equal(res.body.settings.autoWireless, true);
  assert.equal(res.body.settings.keepPairing, true);
});

test('pairing expiry warning and keep pairing on a Wi-Fi endpoint', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  // Two days left on the fake phone.
  fs.writeFileSync(path.join(server.fakeDir, 'allowed_connection_time'), String(2 * DAY) + '\n');

  const on = await postAction(server, { type: 'wireless-on', entityId: DEVICE_ID });
  assert.equal(on.body.ok, true, JSON.stringify(on.body));
  const snap = await waitFor(async () => {
    const s = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    return s.pairing && s.pairing.expiresInDays ? s : null;
  }, { label: 'pairing info' });
  assert.equal(snap.pairing.expiresInDays, 2);

  const warn = await waitFor(async () => {
    const s = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    const dev = s.entities.find((e) => e.id === DEVICE_ID);
    const diagDevices = Object.values(s.diagnosis.devices || {});
    return dev?.pairing?.expiresInDays === 2 && diagDevices.some((d) => d.causes?.some((c) => c.code === 'pairing-expiry')) ? s : null;
  }, { label: 'pairing expiry warning' });
  const cause = Object.values(warn.diagnosis.devices).flatMap((d) => d.causes || []).find((c) => c.code === 'pairing-expiry');
  assert.match(cause.detail, /expires in 2 days/i);

  const keep = await postAction(server, { type: 'keep-pairing', entityId: DEVICE_ID });
  assert.equal(keep.body.ok, true, JSON.stringify(keep.body));
  assert.equal(fs.readFileSync(path.join(server.fakeDir, 'allowed_connection_time'), 'utf8').trim(), '0');
  const after = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(after.pairing.neverExpires, true);
  assert.equal(after.settings.keepPairing, true);
});

test('Wi-Fi port churn is followed through mDNS', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const on = await postAction(server, { type: 'wireless-on', entityId: DEVICE_ID });
  assert.equal(on.body.ok, true, JSON.stringify(on.body));

  // Phone restarted wireless debugging on a new port.
  fs.writeFileSync(path.join(server.fakeDir, 'connect-fail'), '192.168.1.50:5555\n');
  fs.writeFileSync(path.join(server.fakeDir, 'bridge-fail'), '1\n');
  fs.writeFileSync(path.join(server.fakeDir, 'mdns'),
    `adb-fake-serial-abc\t_adb-tls-connect._tcp\t192.168.1.50:44444\n`);
  const res = await postAction(server, { type: 'wireless-off', entityId: DEVICE_ID });
  assert.equal(res.body.ok, true);
  const reconnect = await postAction(server, { type: 'wireless-on', entityId: DEVICE_ID });
  assert.equal(reconnect.body.ok, true, JSON.stringify(reconnect.body));
  await waitFor(async () => {
    const s = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    const cfg = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'config.json'), 'utf8'));
    return s.logs.some((l) => l.text.includes('Port changed — reconnected to 192.168.1.50:44444'))
      && Object.values(cfg.endpoints).some((e) => e.port === 44444);
  }, { label: 'port change log and saved endpoint' });
});

test('history CSV route and CLI history, pause and resume', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  // Make a connect event so history is non-empty.
  await postAction(server, { type: 'wireless-on', entityId: DEVICE_ID });
  await waitFor(async () => {
    const s = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    return s.logs.some((l) => /Wi-Fi connected/i.test(l.text));
  }, { label: 'connect history' });

  const csv = await fetch(server.baseUrl + '/api/history.csv?days=7');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment/);
  const text = await csv.text();
  assert.match(text, /^time,entity,kind\n/);
  assert.match(text, /connect/);

  let r = await runCli(['history', '--days', '7', '--csv'], { env: server.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^time,entity,kind/);
  r = await runCli(['history', '--days', '7'], { env: server.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /connect/);
  r = await runCli(['history', '--days', '7', '--json'], { env: server.env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).days, 7);

  r = await runCli(['pause', '30m'], { env: server.env });
  assert.equal(r.code, 0, r.stderr);
  let snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.paused, true);
  r = await runCli(['resume'], { env: server.env });
  assert.equal(r.code, 0, r.stderr);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.paused, false);
});

test('diagnostics bundle, setup checklist for fresh install and doctor CLI', async (t) => {
  const fresh = await startTestServer({ freshConfig: true, waitForDevice: false, devices: [] });
  t.after(() => fresh.cleanup());
  const freshSnap = await waitFor(async () => {
    const s = (await apiJson(fresh.baseUrl, '/api/snapshot')).body;
    return s && s.setupDone === false ? s : null;
  }, { label: 'fresh setupDone false' });
  assert.equal(freshSnap.setupDone, false);
  assert.equal((await postAction(fresh, { type: 'setup-dismiss' })).body.ok, true);
  assert.equal((await apiJson(fresh.baseUrl, '/api/snapshot')).body.setupDone, true);

  const server = await startTestServer();
  t.after(() => server.cleanup());
  const diag = await postAction(server, { type: 'diagnostics' });
  assert.equal(diag.body.ok, true);
  assert.match(diag.body.text, /generatedAt/);
  assert.match(diag.body.text, /logs/);
  assert.equal(diag.body.diagnostics.adb.found, true);

  const r = await runCli(['doctor', '--json'], { env: server.env });
  assert.equal(r.timedOut, false);
  const doctor = JSON.parse(r.stdout);
  assert.ok(Array.isArray(doctor.checks));
  assert.ok(doctor.checks.some((c) => c.name === 'server'));
  assert.equal(r.code, doctor.failed.length > 0 ? 1 : 0);
});

test('auto-wireless runs quietly when a new USB phone appears', async (t) => {
  const server = await startTestServer({ devices: [], waitForDevice: false });
  t.after(() => server.cleanup());
  await waitFor(async () => {
    const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    return snap?.adb?.found && snap.logs.some((l) => /watching for your phone/.test(l.text));
  }, { label: 'server ready' });
  await sleep(1400);
  let res = await postAction(server, { type: 'settings-set', settings: { autoWireless: true } });
  assert.equal(res.body.ok, true);
  server.writeDevices([DEVICE_LINE]);
  await waitFor(async () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'config.json'), 'utf8'));
    return Object.values(cfg.endpoints || {}).some((e) => e.enabled && e.host === '192.168.1.50');
  }, { label: 'auto wireless endpoint' });
  const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  const dev = snap.entities.find((e) => e.id === DEVICE_ID);
  assert.ok(dev);
  assert.equal(dev.wired?.state, 'device', 'USB transport stays connected');
  assert.ok(snap.logs.some((l) => /auto-wireless|Wi-Fi mode is on/i.test(l.text)));
});
