import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseDevices,
  normalizeSettings,
  normalizeConfig,
  loadConfigFile,
  saveConfigFile,
  parseHistory,
  computeStatsFrom,
  buildEntitiesFrom,
  diagnoseGlobalCore,
  diagnoseDeviceCore,
  compareSemver,
  DAY_MS,
  WEEK_MS,
  isPaused,
  trimHistory,
  historyToCsv,
  parseAllowedConnectionTime,
  pairingInfoFromMs,
  resolveDeviceKey,
  devicePrefsFor,
  redactDiagnosticsConfig,
} from '../lib/core.mjs';

test('compareSemver orders releases and pre-releases', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(compareSemver('1.10.0', '1.9.9'), 1);
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0-beta.1'), 1);
  assert.equal(compareSemver('1.0.0-beta.2', '1.0.0-beta.10'), -1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-beta'), -1);
  assert.equal(compareSemver('1.0.0-1', '1.0.0-alpha'), -1);
  assert.equal(compareSemver('nope', '1.0.0'), null);
  assert.equal(compareSemver('1.0', '1.0.0'), null);
});

test('parseDevices reads device lines and attributes', () => {
  const out = [
    'List of devices attached',
    '* daemon started successfully',
    'fake-serial\tdevice product:fake model:Pixel_9 device:fake transport_id:1',
    '192.168.1.4:5555\toffline',
    'emulator-5554\tunauthorized',
    '',
    'garbage',
  ].join('\n');
  assert.deepEqual(parseDevices(out), [
    {
      serial: 'fake-serial',
      state: 'device',
      attrs: { product: 'fake', model: 'Pixel_9', device: 'fake', transport_id: '1' },
    },
    { serial: '192.168.1.4:5555', state: 'offline', attrs: {} },
    { serial: 'emulator-5554', state: 'unauthorized', attrs: {} },
  ]);
  assert.deepEqual(parseDevices(''), []);
});

test('config normalization and file load/save', () => {
  assert.deepEqual(normalizeSettings(null), {
    keepRunning: false,
    launchAtLogin: false,
    notify: true,
    webhookUrl: '',
    shotsDir: '',
    keepPairing: false,
    autoWireless: false,
    requireToken: false,
    pausedUntil: 0,
    notificationsMutedUntil: 0,
    clipboardSync: false,
    allowRemoteUnlock: false,
    mutedApps: [],
  });
  assert.deepEqual(normalizeSettings({
    keepRunning: 'yes',
    launchAtLogin: true,
    notify: 0,
    webhookUrl: '  https://example.test/hook  ',
    shotsDir: '  ~/Pictures/Shots  ',
    keepPairing: true,
    autoWireless: 1,
    pausedUntil: 1234,
    notificationsMutedUntil: 'bad',
  }), {
    keepRunning: false,
    launchAtLogin: true,
    notify: true,
    webhookUrl: 'https://example.test/hook',
    shotsDir: '~/Pictures/Shots',
    keepPairing: true,
    autoWireless: false,
    requireToken: false,
    pausedUntil: 1234,
    notificationsMutedUntil: 0,
    clipboardSync: false,
    allowRemoteUnlock: false,
    mutedApps: [],
  });

  const defaults = normalizeConfig(null);
  assert.equal(defaults.selectedId, null);
  assert.equal(defaults.mobileCode, null);
  assert.deepEqual(defaults.endpoints, {});
  assert.deepEqual(defaults.healStats, {
    reconnect: { attempts: 0, wins: 0, lastAttemptAt: null, lastWinAt: null },
    restartAdb: { attempts: 0, wins: 0, lastAttemptAt: null, lastWinAt: null },
    refreshMdns: { attempts: 0, wins: 0, lastAttemptAt: null, lastWinAt: null },
    rePairHint: { attempts: 0, wins: 0, lastAttemptAt: null, lastWinAt: null },
    lastFix: null,
    lastCause: null,
    lastFixAt: null,
  });

  const raw = {
    endpoints: { a: { id: 'a', host: '192.168.1.4', port: 5555, enabled: true } },
    selectedId: 'dev:abc',
    epSeq: 2,
    knownUsb: ['fake-serial'],
    mobileCode: 'bad',
    mobileTokens: { token: { name: 'phone' } },
    settings: { notify: false, shotsDir: '~/Shots' },
    healStats: { reconnect: { attempts: 3, wins: 2 }, lastFix: 'reconnect' },
  };
  const normalized = normalizeConfig(raw);
  assert.equal(normalized.mobileCode, null);
  assert.equal(normalized.selectedId, 'dev:abc');
  assert.equal(normalized.settings.notify, false);
  assert.equal(normalized.settings.shotsDir, '~/Shots');
  assert.equal(normalized.healStats.reconnect.attempts, 3);
  assert.equal(normalized.healStats.reconnect.wins, 2);
  assert.equal(normalized.healStats.lastFix, 'reconnect');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adbanchor-core-'));
  try {
    const file = path.join(dir, 'nested', 'config.json');
    assert.deepEqual(loadConfigFile(file), normalizeConfig(null));
    const saved = normalizeConfig({ ...raw, mobileCode: '123456' });
    saveConfigFile(file, saved);
    assert.deepEqual(loadConfigFile(file), saved);
    fs.writeFileSync(file, '{not json');
    assert.deepEqual(loadConfigFile(file), normalizeConfig(null));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildEntitiesFrom merges wired, saved, connected and ad-hoc devices', () => {
  const serialMeta = new Map([
    ['fake-serial', { at: 1, info: { androidId: 'deadbeef00000001', manufacturer: 'Google', brand: 'Google', model: 'Pixel 9', marketName: 'Pixel 9', android: '15', ip: '192.168.1.50' } }],
  ]);
  const endpoints = {
    saved: { id: 'saved', host: '192.168.1.4', port: 5555, enabled: false, androidId: 'saved00000000001', name: 'Saved Pixel' },
    live: { id: 'live', host: '192.168.1.20', port: 5555, enabled: true },
  };
  const rawDevices = [
    { serial: 'fake-serial', state: 'device', attrs: {} },
    { serial: 'emulator-5554', state: 'device', attrs: { model: 'sdk_gphone64_arm64' } },
    { serial: '192.168.1.20:5555', state: 'device', attrs: {} },
    { serial: '10.0.0.9:5555', state: 'device', attrs: {} },
  ];
  const endMeta = new Map([
    ['192.168.1.20:5555', { at: 1, info: { androidId: 'live00000000002', brand: 'Google', model: 'Pixel 8', ip: '192.168.1.20' } }],
    ['10.0.0.9:5555', { at: 1, info: { androidId: 'adhoc0000000003', brand: 'Samsung', model: 'Galaxy S24' } }],
  ]);
  for (const [k, v] of endMeta) serialMeta.set(k, v);
  const busy = new Map([['usb:fake-serial', 'Installing app']]);
  let saves = 0;
  const entities = buildEntitiesFrom({ rawDevices, serialMeta, endpoints, busy, save: () => { saves++; } });

  const wired = entities.find((e) => e.id === 'dev:deadbeef00000001');
  assert.ok(wired);
  assert.equal(wired.name, 'Pixel 9');
  assert.equal(wired.online, true);
  assert.equal(wired.status, 'online');
  assert.equal(wired.busy, 'Installing app');
  assert.equal(wired.canWireless, true);
  assert.equal(wired.wirelessOn, false);
  assert.equal(wired.saved, false);

  const saved = entities.find((e) => e.id === 'dev:saved00000000001');
  assert.ok(saved);
  assert.equal(saved.saved, true);
  assert.equal(saved.online, false);
  assert.equal(saved.canWireless, true);
  assert.equal(saved.name, 'Saved Pixel');

  const live = entities.find((e) => e.id === 'dev:live00000000002');
  assert.ok(live);
  assert.equal(live.name, 'Google Pixel 8');
  assert.equal(live.online, true);
  assert.equal(live.wifiConnected, true);
  assert.equal(live.wirelessOn, true);
  assert.equal(live.endpoint.state, 'device');
  assert.equal(live.endpoint.via, 'direct');
  assert.equal(live.saved, false);

  const emu = entities.find((e) => e.kind === 'emulator');
  assert.ok(emu);
  assert.equal(emu.id, 'emu:emulator-5554');
  assert.equal(emu.name, 'Android emulator');
  assert.equal(emu.online, true);

  const adhoc = entities.find((e) => e.id === 'dev:adhoc0000000003');
  assert.ok(adhoc);
  assert.equal(adhoc.name, 'Samsung Galaxy S24');
  assert.equal(adhoc.network.length, 1);
  assert.equal(adhoc.wirelessOn, true);
  assert.equal(adhoc.endpoint, null);
  assert.equal(adhoc.saved, false);

  // Online sorted first, then wired, phones before emulators.
  assert.equal(entities[0].id, 'dev:deadbeef00000001');
  assert.equal(saves, 1, 'learning the endpoint androidId saves config once');

  // Android ID learned from the live endpoint is remembered in endpoints.
  assert.equal(endpoints.live.androidId, 'live00000000002');
});

test('diagnoseGlobalCore covers missing adb, port conflicts, server down and no devices', () => {
  const mdns = { at: 10, services: [{ type: 'connect', instance: 'x', host: '1.2.3.4', port: 5555 }], error: '' };
  const owner = { at: 20, listeners: [{ command: 'adb', pid: 1 }], error: '' };
  const healthy = diagnoseGlobalCore({
    adbFound: true, adbVersion: '1.0.41', serverOk: true, entities: [{ online: true }], serverOwner: owner, mdns,
  });
  assert.equal(healthy.ok, true);
  assert.deepEqual(healthy.causes, []);
  assert.equal(healthy.adb.version, '1.0.41');
  assert.equal(healthy.adb.ownerCheckedAt, 20);
  assert.equal(healthy.mdns.services.length, 1);

  const missing = diagnoseGlobalCore({ adbFound: false, serverOk: false });
  assert.deepEqual(missing.causes.map((c) => c.code), ['adb-missing']);

  const conflict = diagnoseGlobalCore({
    adbFound: true,
    serverOk: true,
    serverOwner: { at: 1, listeners: [{ command: 'node', pid: 42 }], error: '' },
  });
  assert.ok(conflict.causes.some((c) => c.code === 'adb-port-conflict'));
  assert.match(conflict.causes.find((c) => c.code === 'adb-port-conflict').detail, /node \(PID 42\)/);

  const down = diagnoseGlobalCore({ adbFound: true, serverOk: false, serverError: 'nope' });
  assert.ok(down.causes.some((c) => c.code === 'adb-server-down'));

  const none = diagnoseGlobalCore({ adbFound: true, serverOk: true, entities: [] });
  assert.ok(none.causes.some((c) => c.code === 'no-devices'));
});

function device(overrides = {}) {
  return {
    id: 'dev:1',
    online: false,
    wired: null,
    endpoint: null,
    network: [],
    ...overrides,
  };
}

test('diagnoseDeviceCore covers USB and Wi-Fi failure rules', () => {
  const endpoints = { ep1: { id: 'ep1', host: '192.168.1.4', port: 5555, enabled: true } };
  const codes = (result) => result.causes.map((c) => c.code);

  const unauth = diagnoseDeviceCore(device({ wired: { state: 'unauthorized' } }), [], { endpoints });
  assert.deepEqual(codes(unauth), ['unauthorized']);
  assert.equal(unauth.ok, false);

  const offline = diagnoseDeviceCore(device({ wired: { state: 'offline' } }), [], { endpoints });
  assert.deepEqual(codes(offline), ['device-offline']);

  const notConnected = diagnoseDeviceCore(device(), [], { endpoints });
  assert.deepEqual(codes(notConnected), ['not-connected']);
  assert.match(notConnected.causes[0].detail, /Plug the phone in/);

  const disabled = diagnoseDeviceCore(
    device({ endpoint: { id: 'ep1', host: '192.168.1.4', port: 5555, enabled: false, state: 'disconnected' } }),
    [],
    { endpoints: { ep1: { ...endpoints.ep1, enabled: false } } },
  );
  assert.deepEqual(codes(disabled), ['not-connected']);
  assert.match(disabled.causes[0].detail, /plug it in with USB/i);

  const epDevice = {
    id: 'dev:1',
    online: false,
    ip: '192.168.1.99',
    endpoint: { id: 'ep1', host: '192.168.1.4', port: 5555, enabled: true, state: 'disconnected' },
    network: [],
  };
  const ipChanged = diagnoseDeviceCore(epDevice, [], { endpoints });
  assert.deepEqual(codes(ipChanged), ['ip-changed']);

  const portMdns = [{ type: 'connect', host: '192.168.1.4', port: 44444 }];
  const portChanged = diagnoseDeviceCore({ ...epDevice, ip: '192.168.1.4' }, portMdns, { endpoints });
  assert.deepEqual(codes(portChanged), ['port-changed']);

  const pairingMdns = [{ type: 'pairing', host: '192.168.1.4', port: 37000 }];
  const pairingLost = diagnoseDeviceCore({ ...epDevice, ip: '192.168.1.4' }, pairingMdns, {
    endpoints,
    getReach: () => ({ host: '192.168.1.4', port: 5555, reachable: false, at: 123 }),
  });
  assert.deepEqual(codes(pairingLost), ['pairing-lost']);
  assert.deepEqual(pairingLost.endpoint, { checkedAt: 123, reachable: false });

  const unreachable = diagnoseDeviceCore({ ...epDevice, ip: '192.168.1.4' }, [], {
    endpoints,
    getReach: () => ({ host: '192.168.1.4', port: 5555, reachable: false, at: 123 }),
  });
  assert.deepEqual(codes(unreachable), ['endpoint-unreachable']);

  const connectFailed = diagnoseDeviceCore({ ...epDevice, ip: '192.168.1.4' }, [], {
    endpoints,
    getReach: () => ({ host: '192.168.1.4', port: 5555, reachable: true, at: 123 }),
    failForEndpoint: () => ({ failLogged: true, lastFailAt: 99 }),
    now: () => 1000,
  });
  assert.deepEqual(codes(connectFailed), ['connect-failed']);

  const healthy = diagnoseDeviceCore(
    device({ online: true, wired: { state: 'device' } }),
    [],
    { endpoints },
  );
  assert.deepEqual(healthy, { ok: true, causes: [], endpoint: null });

  const healthyWifi = diagnoseDeviceCore(
    device({
      online: true,
      ip: '192.168.1.4',
      endpoint: { id: 'ep1', host: '192.168.1.4', port: 5555, enabled: true, state: 'device' },
    }),
    [],
    {
      endpoints,
      getReach: () => ({ host: '192.168.1.4', port: 5555, reachable: true, at: 500 }),
    },
  );
  assert.equal(healthyWifi.ok, true);
  assert.deepEqual(healthyWifi.endpoint, { checkedAt: 500, reachable: true });
});

test('history parsing and stats math pair drops, clamp windows and union downtime', () => {
  const text = [
    '{"ts":100,"entity":"dev:a","kind":"drop"}',
    '{"ts":"200","entity":"dev:a","kind":"heal"}',
    '{"ts":150,"entity":"dev:a","kind":"bogus"}',
    '{"ts":160,"entity":"dev:a","kind":"connect"}',
    'not json',
    '{"ts":null,"entity":"dev:a","kind":"drop"}',
  ].join('\n');
  assert.deepEqual(parseHistory(text), [
    { ts: 100, entity: 'dev:a', kind: 'drop' },
    { ts: 200, entity: 'dev:a', kind: 'heal' },
    { ts: 160, entity: 'dev:a', kind: 'connect' },
  ]);
  assert.deepEqual(parseHistory(''), []);

  const at = 1_800_000_000_000;
  const MIN = 60_000;
  const events = [
    // Two overlapping drop intervals: union is 50 minutes.
    { ts: at - 60 * MIN, entity: 'dev:a', kind: 'drop' },
    { ts: at - 50 * MIN, entity: 'dev:b', kind: 'drop' },
    { ts: at - 20 * MIN, entity: 'dev:b', kind: 'heal' },
    { ts: at - 10 * MIN, entity: 'dev:a', kind: 'heal' },
    // Old drop inside 7 days but outside 24 hours.
    { ts: at - 3 * DAY_MS, entity: 'dev:a', kind: 'drop' },
    { ts: at - 3 * DAY_MS + MIN, entity: 'dev:a', kind: 'connect' },
    // Too old for the 7-day window, and one event after "at".
    { ts: at - 8 * DAY_MS, entity: 'dev:a', kind: 'drop' },
    { ts: at + 1, entity: 'dev:a', kind: 'drop' },
  ];
  const stats = computeStatsFrom(events, at);
  const downtime = 50 * MIN + MIN;
  const expectedUptime = Math.round(Math.max(0, Math.min(100, 100 * (1 - downtime / WEEK_MS))) * 100) / 100;
  assert.equal(stats.drops24h, 2);
  assert.equal(stats.drops7d, 3);
  assert.equal(stats.uptimePct7d, expectedUptime);
  assert.equal(stats.lastDrop, at - 50 * MIN);
  assert.equal(stats.lastHeal, at - 10 * MIN);
  assert.deepEqual(stats.series7d, [0, 0, 0, 1, 0, 0, 2]);

  // An unresolved drop stays open until "at"; an event exactly 7 days old falls out.
  const openAt = at;
  const openEvents = [
    { ts: openAt - 2 * DAY_MS, entity: 'dev:c', kind: 'drop' },
    { ts: openAt - WEEK_MS - 1, entity: 'dev:c', kind: 'drop' },
  ];
  const open = computeStatsFrom(openEvents, openAt);
  assert.equal(open.drops7d, 1);
  const openUptime = Math.round((100 * (1 - (2 * DAY_MS) / WEEK_MS)) * 100) / 100;
  assert.equal(open.uptimePct7d, openUptime);
  assert.deepEqual(open.series7d, [0, 0, 0, 0, 1, 0, 0]);
});

test('pause, device keys and pairing maths', () => {
  assert.equal(isPaused({ pausedUntil: 2000 }, 1000), true);
  assert.equal(isPaused({ pausedUntil: 1000 }, 1000), false);
  assert.equal(isPaused({}, 1000), false);
  assert.equal(resolveDeviceKey({ hardwareSerial: 'HW1', adbSerial: 'usb-1' }), 'HW1');
  assert.equal(resolveDeviceKey({ hardwareSerial: '  ', adbSerial: 'usb-1' }), 'usb-1');
  assert.equal(resolveDeviceKey({}), null);
  const prefs = { HW1: { nickname: 'My phone' } };
  assert.equal(devicePrefsFor(prefs, ['usb-1', 'HW1']).nickname, 'My phone');
  assert.equal(devicePrefsFor(prefs, ['nope']), null);

  assert.equal(parseAllowedConnectionTime('604800000\n'), 604800000);
  assert.equal(parseAllowedConnectionTime('0'), 0);
  assert.equal(parseAllowedConnectionTime('abc'), null);
  const week = pairingInfoFromMs(7 * DAY_MS, 1000);
  assert.equal(week.expiresInDays, 7);
  assert.equal(week.expiresAt, 1000 + 7 * DAY_MS);
  assert.equal(week.neverExpires, false);
  const never = pairingInfoFromMs(0, 1000);
  assert.equal(never.neverExpires, true);
  assert.equal(never.expiresAt, null);
});

test('history trimming and CSV escaping', () => {
  const at = 10 * DAY_MS;
  const rows = [
    { ts: at - 30 * DAY_MS, entity: 'old', kind: 'drop' },
    { ts: at - 2 * DAY_MS, entity: 'dev:a', kind: 'drop' },
    { ts: at - 1 * DAY_MS, entity: 'name, "quoted"', kind: 'heal' },
    { ts: at, entity: 'dev:c', kind: 'connect' },
  ];
  const trimmed = trimHistory(rows, { historyDays: 7, at });
  assert.equal(trimmed.length, 3);
  assert.equal(trimmed[0].entity, 'dev:a');
  const capped = trimHistory(rows, { historyDays: 7, at, maxLines: 1 });
  assert.deepEqual(capped.map((r) => r.entity), ['dev:c']);
  const csv = historyToCsv(trimmed);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'time,entity,kind');
  assert.match(lines[1], /^[^,]+,dev:a,drop$/);
  assert.ok(lines[2].includes('"name, ""quoted"""'));
  assert.ok(lines[2].endsWith(',heal'));
  assert.ok(lines[3].endsWith(',connect'));
});

test('diagnostics config redaction hides tokens and webhook secrets', () => {
  const redacted = redactDiagnosticsConfig({
    mobileTokens: { abc: { name: 'phone', createdAt: 1 }, def: { name: 'tablet' } },
    settings: { webhookUrl: 'https://hooks.example.test/secret/path?key=1', notify: true },
    apiKey: 'super-secret',
    nested: { password: 'pw', name: 'keep' },
  });
  assert.equal(redacted.mobileTokens.abc.redacted, true);
  assert.equal(redacted.mobileTokens.abc.name, undefined);
  assert.equal(redacted.settings.webhookUrl, 'https://hooks.example.test/[redacted]');
  assert.equal(redacted.apiKey, '[redacted]');
  assert.equal(redacted.nested.password, '[redacted]');
  assert.equal(redacted.nested.name, 'keep');
  assert.equal(redactDiagnosticsConfig({ apiTokenHash: { salt: 's', hash: 'h' } }).apiTokenHash, '[redacted]');
});

test('token hash helpers and MCP scope parsing', async () => {
  const { createTokenHash, verifyTokenHash, hashOpaqueToken, parseMcpScopes } = await import('../lib/core.mjs');
  const token = 'example-api-token';
  const stored = createTokenHash(token);
  assert.equal(verifyTokenHash(token, stored), true);
  assert.equal(verifyTokenHash('other', stored), false);
  assert.equal(verifyTokenHash(token, null), false);
  assert.equal(JSON.stringify(stored).includes(token), false);
  assert.match(hashOpaqueToken(token), /^[0-9a-f]{64}$/);
  assert.notEqual(hashOpaqueToken(token), hashOpaqueToken('other'));
  assert.deepEqual(parseMcpScopes(undefined), ['read', 'device']);
  assert.deepEqual(parseMcpScopes('read, dangerous, nope'), ['read', 'dangerous']);
  assert.deepEqual(parseMcpScopes(''), []);
  assert.deepEqual(parseMcpScopes(['files', 'read']), ['read', 'files']);
  const { normalizeDeepLink, normalizePackageName } = await import('../lib/core.mjs');
  assert.equal(normalizeDeepLink('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(normalizeDeepLink('myapp://open/item'), 'myapp://open/item');
  assert.equal(normalizeDeepLink('file:///etc/passwd'), null);
  assert.equal(normalizeDeepLink('javascript:alert(1)'), null);
  assert.equal(normalizeDeepLink('ftp://example.com/x'), null);
  assert.equal(normalizeDeepLink('https://example.com/a b'), null);
  assert.equal(normalizePackageName('com.example.notes'), 'com.example.notes');
  assert.equal(normalizePackageName('not a package'), null);
  assert.equal(normalizePackageName('nodot'), null);
});
