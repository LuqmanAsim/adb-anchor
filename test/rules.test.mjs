import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeRules,
  createRuleEngine,
  RULE_PRESETS,
  RULE_TRIGGERS,
  RULE_ACTIONS,
} from '../lib/rules.mjs';
import {
  startTestServer,
  apiJson,
  postAction,
  waitFor,
  sleep,
  DEVICE_LINE,
} from './helpers.mjs';

test('normalizeRules seeds the three presets and validates custom rules', () => {
  assert.deepEqual(RULE_TRIGGERS, ['usb-connected', 'device-dropped', 'device-healed', 'network-changed']);
  assert.ok(RULE_ACTIONS.includes('wireless-on'));
  assert.ok(RULE_ACTIONS.includes('ring-phone'));
  assert.equal(RULE_PRESETS.length, 3);

  const seeded = normalizeRules(null);
  assert.deepEqual(seeded.map((r) => [r.id, r.enabled]), [
    ['usb-wireless', false],
    ['drop-ring', true],
    ['net-reconnect', true],
  ]);
  assert.deepEqual(seeded[0].then, ['wireless-on']);
  assert.deepEqual(seeded[1].then, ['ring-phone', 'notify']);
  assert.equal(seeded.every((r) => r.builtIn === true), true);

  // Existing toggles survive a reload; missing presets are added back.
  const restored = normalizeRules([
    { id: 'usb-wireless', name: 'Ignored preset name?', when: 'usb-connected', then: ['wireless-on'], enabled: true },
    { id: 'my-rule', name: '  Screenshot  on  heal ', when: 'device-healed', then: ['screenshot', 'notify', 'screenshot', 'bogus'], enabled: true },
    { id: 'bad-trigger', name: 'Nope', when: 'phone-exploded', then: ['notify'], enabled: true },
    { id: 'no-actions', name: 'Nope', when: 'device-dropped', then: [], enabled: true },
    { id: 'my-rule', name: 'Duplicate', when: 'device-dropped', then: ['notify'], enabled: false },
  ]);
  assert.deepEqual(restored.map((r) => r.id), ['usb-wireless', 'my-rule', 'drop-ring', 'net-reconnect']);
  const usb = restored.find((r) => r.id === 'usb-wireless');
  assert.equal(usb.enabled, true);
  assert.equal(usb.name, 'USB plugged → turn on wireless');
  const custom = restored.find((r) => r.id === 'my-rule');
  assert.equal(custom.name, 'Screenshot on heal');
  assert.deepEqual(custom.then, ['screenshot', 'notify']);
  assert.equal(custom.builtIn, false);
});

test('rule engine fires enabled matching rules once per event and never loops', async () => {
  const calls = [];
  let engine;
  engine = createRuleEngine({
    execute: async (action, ctx) => {
      calls.push({ action, rule: ctx.rule.id, eventId: ctx.eventId });
      if (action === 'screenshot' && !ctx.entityId) return { ok: false, error: 'no phone' };
      if (action === 'notify') {
        // A rule action that tries to trigger another rule must be ignored.
        const loop = await engine.fire(rules, 'device-dropped', { eventId: 'loop-1' });
        assert.equal(loop.skipped, 'reentrant');
        return { ok: true };
      }
      return { ok: true };
    },
  });
  const rules = [
    { id: 'usb-wireless', name: 'USB -> wireless', when: 'usb-connected', then: ['wireless-on'], enabled: true },
    { id: 'off-rule', name: 'Off', when: 'usb-connected', then: ['notify'], enabled: false },
    { id: 'drop-ring', name: 'Drop', when: 'device-dropped', then: ['ring-phone', 'notify'], enabled: true },
    { id: 'net-reconnect', name: 'Net', when: 'network-changed', then: ['reconnect'], enabled: true },
  ];

  const first = await engine.fire(rules, 'usb-connected', { eventId: 'evt-1' });
  assert.equal(first.fired.length, 1);
  assert.equal(first.fired[0].id, 'usb-wireless');
  assert.equal(first.fired[0].actions[0].ok, true);
  assert.deepEqual(calls.map((c) => `${c.rule}:${c.action}`), ['usb-wireless:wireless-on']);

  // Same event again is ignored (fire-once-per-event).
  const duplicate = await engine.fire(rules, 'usb-connected', { eventId: 'evt-1' });
  assert.deepEqual(duplicate, { fired: [], skipped: 'duplicate' });
  assert.equal(calls.length, 1);

  // A fresh event runs again; a failing action does not stop the next one.
  const second = await engine.fire(rules, 'device-dropped', { eventId: 'evt-2' });
  assert.equal(second.fired.length, 1);
  assert.deepEqual(second.fired[0].actions.map((a) => [a.action, a.ok]), [['ring-phone', true], ['notify', true]]);

  // Network trigger only runs its own rule.
  const net = await engine.fire(rules, 'network-changed', { eventId: 'evt-3' });
  assert.deepEqual(net.fired.map((f) => f.id), ['net-reconnect']);
  const healed = await engine.fire(rules, 'device-healed', { eventId: 'evt-4' });
  assert.deepEqual(healed.fired, []);

  // Without an eventId repeated triggers still fire.
  await engine.fire(rules, 'network-changed', {});
  await engine.fire(rules, 'network-changed', {});
  assert.equal(calls.filter((c) => c.rule === 'net-reconnect').length, 3);
});

test('rule actions isolate throwing executors', async () => {
  const engine = createRuleEngine({
    execute: async (action) => {
      if (action === 'screenshot') throw new Error('adb exploded');
      return { ok: true };
    },
  });
  const out = await engine.fire([
    { id: 'heal-shot', name: 'Shot', when: 'device-healed', then: ['screenshot', 'notify'], enabled: true },
  ], 'device-healed', { eventId: 'e1' });
  assert.equal(out.fired[0].actions.length, 2);
  assert.equal(out.fired[0].actions[0].ok, false);
  assert.match(out.fired[0].actions[0].error, /adb exploded/);
  assert.equal(out.fired[0].actions[1].ok, true);
});

test('rules list, toggle, and usb-connected rule turns on wireless', async (t) => {
  const server = await startTestServer({ devices: [], waitForDevice: false });
  t.after(() => server.cleanup());
  await waitFor(async () => {
    const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
    return snap?.adb?.found && snap.logs.some((l) => /watching for your phone/.test(l.text));
  }, { label: 'server ready' });
  await sleep(1400);

  let snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.deepEqual(snap.rules.map((r) => r.id), ['usb-wireless', 'drop-ring', 'net-reconnect']);
  assert.equal(snap.rules.find((r) => r.id === 'usb-wireless').enabled, false);
  const listed = await postAction(server, { type: 'rules-list' });
  assert.equal(listed.body.ok, true);
  assert.equal(listed.body.rules.length, 3);

  // Toggle the USB rule on; the legacy autoWireless setting mirrors it.
  const toggled = await postAction(server, { type: 'rule-toggle', id: 'usb-wireless', enabled: true });
  assert.equal(toggled.body.ok, true);
  assert.equal(toggled.body.rule.enabled, true);
  assert.equal(toggled.body.settings.autoWireless, true);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.settings.autoWireless, true);

  server.writeDevices([DEVICE_LINE]);
  await waitFor(async () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'config.json'), 'utf8'));
    return Object.values(cfg.endpoints || {}).some((e) => e.enabled && e.host === '192.168.1.50');
  }, { label: 'usb rule turns on wireless' });
  const after = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.ok(after.logs.some((l) => /Rule “USB plugged → turn on wireless” ran for usb-connected/.test(l.text)));
  assert.ok(after.logs.some((l) => /Wi-Fi mode is on/i.test(l.text)));

  // Settings toggle turns the same rule back off.
  const settingOff = await postAction(server, { type: 'settings-set', settings: { autoWireless: false } });
  assert.equal(settingOff.body.ok, true);
  assert.equal(settingOff.body.settings.autoWireless, false);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.rules.find((r) => r.id === 'usb-wireless').enabled, false);

  // Drop rule can be toggled off and back on.
  const off = await postAction(server, { type: 'rule-toggle', id: 'drop-ring' });
  assert.equal(off.body.rule.enabled, false);
  const bad = await postAction(server, { type: 'rule-toggle', id: 'missing-rule' });
  assert.equal(bad.body.ok, false);
  const invalid = await postAction(server, { type: 'rule-toggle', id: 'drop-ring', enabled: 'yes' });
  assert.equal(invalid.body.ok, false);
});
