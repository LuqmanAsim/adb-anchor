import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEVICE_ID,
  DEVICE_NAME,
  resolveFreeTcpPort,
  startTestServer,
  runMcp,
  postAction,
} from './helpers.mjs';

const ALL_TOOLS = [
  'list_devices',
  'get_status',
  'wait_for_device',
  'wifi_on',
  'wifi_off',
  'reconnect',
  'restart_adb',
  'install_apk',
  'screenshot',
  'start_recording',
  'stop_recording',
  'mirror',
  'quick_action',
  'open_url',
  'launch_app',
  'stop_app',
  'list_packages',
  'push_file',
  'pull_file',
  'input_text',
  'key_event',
  'recent_errors',
  'get_activity',
];

async function callTool(server, name, args = {}) {
  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  ], { env: server.env, timeoutMs: 20000 });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.timedOut, false);
  assert.equal(res.responses.length, 1, `stderr: ${res.stderr}\nstdout: ${res.stdout}`);
  const response = res.responses[0];
  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.id, 1);
  assert.ok(response.result, `expected tool result, got ${JSON.stringify(response)}`);
  return response.result;
}

test('scripted MCP JSON-RPC session lists tools and calls them', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const messages = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'adbanchor-test', version: '1.2.0' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'ping' },
    { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_devices', arguments: {} } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_status', arguments: {} } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_activity', arguments: { limit: 2 } } },
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'wait_for_device', arguments: { entityId: 'missing-entity', timeoutMs: 100 } },
    },
    '{not valid json',
    { jsonrpc: '2.0', id: 8, method: 'nope/method' },
    { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'nope_tool', arguments: {} } },
    { jsonrpc: '2.0', id: 10 },
    { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'get_status', arguments: [] } },
    { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { arguments: {} } },
    [{ jsonrpc: '2.0', id: 13, method: 'ping' }, { jsonrpc: '2.0', id: 14, method: 'ping' }],
    { jsonrpc: '2.0', method: 'notifications/unknown' },
  ];

  const res = await runMcp(messages, { env: server.env, timeoutMs: 20000 });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.timedOut, false);

  const plain = res.responses.filter((r) => r && !Array.isArray(r));
  const byId = new Map(plain.map((r) => [r.id, r]));
  const batch = res.responses.find(Array.isArray);

  // Every JSON-RPC message except notifications and the batch produced one response.
  assert.equal(plain.length, 13);
  assert.ok(!res.responses.some((r) => r && r.id === 'notifications/initialized'));
  assert.ok(!plain.some((r) => r.id === 'notifications/unknown'));

  const init = byId.get(1).result;
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.equal(init.serverInfo.name, 'adb-anchor');
  assert.equal(init.serverInfo.version, '1.2.0');
  assert.deepEqual(init.capabilities, {
    tools: { listChanged: false },
    resources: { subscribe: false, listChanged: false },
    prompts: { listChanged: false },
  });
  assert.equal(typeof init.instructions, 'string');
  assert.ok(init.instructions.length > 20);

  assert.deepEqual(byId.get(2).result, {});

  const tools = byId.get(3).result.tools;
  assert.deepEqual(tools.map((tool) => tool.name), ALL_TOOLS);
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(tool.inputSchema.type, 'object');
  }

  const listed = byId.get(4).result;
  assert.equal(listed.content[0].type, 'text');
  assert.deepEqual(JSON.parse(listed.content[0].text), listed.structuredContent);
  assert.equal(listed.structuredContent.ok, true);
  assert.equal(listed.structuredContent.schemaVersion, 1);
  assert.equal(listed.structuredContent.devices.length, 1);
  assert.equal(listed.structuredContent.devices[0].id, DEVICE_ID);
  assert.equal(listed.structuredContent.devices[0].name, DEVICE_NAME);
  assert.equal(listed.structuredContent.devices[0].online, true);

  const status = byId.get(5).result.structuredContent;
  assert.equal(status.ok, true);
  assert.equal(status.version, '1.2.0');
  assert.equal(status.schemaVersion, 1);
  assert.equal(status.adb.found, true);
  assert.equal(status.devices[0].id, DEVICE_ID);

  const activity = byId.get(6).result.structuredContent;
  assert.equal(activity.ok, true);
  assert.ok(Array.isArray(activity.logs));
  assert.equal(activity.count, activity.logs.length);
  assert.ok(activity.logs.length <= 2);

  const timedOut = byId.get(7).result;
  assert.equal(timedOut.isError, true);
  assert.equal(timedOut.structuredContent.ok, false);
  assert.equal(timedOut.structuredContent.timedOut, true);
  assert.equal(timedOut.structuredContent.until, 'device-online');
  assert.equal(timedOut.structuredContent.entityId, 'missing-entity');
  assert.equal(timedOut.structuredContent.timeoutMs, 100);
  assert.equal(timedOut.structuredContent.error, 'Timed out after 100ms waiting for device-online (missing-entity).');

  const parseError = plain.find((r) => r.id === null);
  assert.equal(parseError.error.code, -32700);
  assert.equal(parseError.error.message, 'Parse error');

  assert.equal(byId.get(8).error.code, -32601);
  assert.equal(byId.get(8).error.message, 'Method not found: nope/method');

  assert.equal(byId.get(9).error.code, -32602);
  assert.equal(byId.get(9).error.message, 'Unknown tool: nope_tool');

  assert.equal(byId.get(10).error.code, -32600);
  assert.equal(byId.get(10).error.message, 'Invalid Request');

  assert.equal(byId.get(11).result.isError, true);
  assert.deepEqual(byId.get(11).result.structuredContent, {
    ok: false,
    error: 'Tool arguments must be a JSON object.',
  });

  assert.equal(byId.get(12).error.code, -32602);
  assert.equal(byId.get(12).error.message, 'tools/call requires a tool name.');

  assert.ok(Array.isArray(batch));
  assert.equal(batch.length, 2);
  assert.deepEqual(batch.map((r) => r.id), [13, 14]);
  assert.deepEqual(batch.map((r) => r.result), [{}, {}]);
});

test('MCP notifications-only batch produces no response', async () => {
  const res = await runMcp([
    [{ jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', method: 'notifications/unknown' }],
  ], { env: process.env });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.responses.length, 0);
  assert.equal(res.stdout.trim(), '');
});

test('MCP tools drive devices, files, logs and deterministic errors', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const shotsDir = path.join(server.home, 'mcp-shots');
  const set = await postAction(server, { type: 'settings-set', settings: { shotsDir } });
  assert.equal(set.body.ok, true);
  const apkPath = path.join(server.home, 'mcp-sample.apk');
  fs.writeFileSync(apkPath, 'fake apk');

  const on = await callTool(server, 'wifi_on', { device: DEVICE_NAME });
  assert.equal(on.isError, undefined);
  assert.equal(on.structuredContent.ok, true);
  assert.match(on.structuredContent.message, /Wi-Fi is on for Pixel 9/);

  const off = await callTool(server, 'wifi_off', { device: DEVICE_ID });
  assert.equal(off.structuredContent.ok, true);
  assert.equal(off.structuredContent.message, 'Wi-Fi is off for Pixel 9.');

  const reconnect = await callTool(server, 'reconnect', { device: DEVICE_NAME });
  assert.equal(reconnect.structuredContent.ok, true);

  const restarted = await callTool(server, 'restart_adb');
  assert.equal(restarted.structuredContent.ok, true);
  assert.equal(restarted.structuredContent.message, 'ADB server restarted.');

  const installed = await callTool(server, 'install_apk', { device: DEVICE_NAME, path: apkPath });
  assert.equal(installed.isError, undefined);
  assert.equal(installed.structuredContent.ok, true);
  assert.equal(installed.structuredContent.message, 'Installed mcp-sample.apk on Pixel 9.');
  assert.equal(installed.structuredContent.path, apkPath);

  const missingApk = await callTool(server, 'install_apk', {
    device: DEVICE_NAME,
    path: path.join(server.home, 'missing.apk'),
  });
  assert.equal(missingApk.isError, true);
  assert.deepEqual(missingApk.structuredContent, {
    ok: false,
    error: `APK file not found: ${path.join(server.home, 'missing.apk')}`,
  });

  server.sentinel('install-fail', 'INSTALL_FAILED_UPDATE_INCOMPATIBLE');
  const installFailed = await callTool(server, 'install_apk', { device: DEVICE_NAME, path: apkPath });
  server.clearSentinel('install-fail');
  assert.equal(installFailed.isError, true);
  assert.deepEqual(installFailed.structuredContent, {
    ok: false,
    error: "The phone didn't accept the app (update incompatible). Unlock the phone and try again.",
  });

  const shot = await callTool(server, 'screenshot', { device: DEVICE_NAME });
  assert.equal(shot.isError, undefined);
  assert.equal(shot.structuredContent.ok, true);
  assert.equal(shot.structuredContent.message, `Screenshot saved to ${shot.structuredContent.path}`);
  assert.ok(shot.structuredContent.path.startsWith(shotsDir + path.sep));
  assert.ok(fs.existsSync(shot.structuredContent.path));

  server.sentinel('screenshot-fail', '');
  const shotFailed = await callTool(server, 'screenshot', { device: DEVICE_ID });
  server.clearSentinel('screenshot-fail');
  assert.equal(shotFailed.isError, true);
  assert.deepEqual(shotFailed.structuredContent, {
    ok: false,
    error: "Couldn't capture the screen from the phone. Unlock it and try again.",
  });

  const quick = await callTool(server, 'quick_action', { action: 'wireless-debugging', device: DEVICE_NAME });
  assert.equal(quick.isError, undefined);
  assert.deepEqual(quick.structuredContent, { ok: true, message: 'Opened Wireless debugging on the phone.' });
  assert.match(server.calls(), /-s fake-serial shell am start -a android\.settings\.WIRELESS_DEBUGGING_SETTINGS/);

  const badQuick = await callTool(server, 'quick_action', { action: 'dance' });
  assert.equal(badQuick.isError, true);
  assert.match(badQuick.structuredContent.error, /action must be one of/);

  const mirror = await callTool(server, 'mirror', { device: DEVICE_NAME });
  assert.equal(mirror.isError, true);
  assert.deepEqual(mirror.structuredContent, {
    ok: false,
    error: 'scrcpy isn’t installed. Install it with: brew install scrcpy',
  });

  const recStart = await callTool(server, 'start_recording', { device: DEVICE_NAME });
  assert.equal(recStart.isError, undefined);
  assert.equal(recStart.structuredContent.ok, true);
  const recStop = await callTool(server, 'stop_recording', { device: DEVICE_ID });
  assert.equal(recStop.isError, undefined);
  assert.equal(recStop.structuredContent.ok, true);
  assert.ok(recStop.structuredContent.path.startsWith(shotsDir + path.sep));
  assert.equal(fs.readFileSync(recStop.structuredContent.path, 'utf8'), 'FAKEMP4');

  const waitOnline = await callTool(server, 'wait_for_device', { entityId: DEVICE_ID, timeoutMs: 1000 });
  assert.equal(waitOnline.isError, undefined);
  assert.equal(waitOnline.structuredContent.ok, true);
  assert.equal(waitOnline.structuredContent.matched, true);
  assert.equal(waitOnline.structuredContent.timedOut, false);
  assert.equal(waitOnline.structuredContent.entity.id, DEVICE_ID);
  assert.equal(waitOnline.structuredContent.entity.online, true);

  const waitOffline = await callTool(server, 'wait_for_device', {
    until: 'device-offline',
    entityId: 'missing-entity',
    timeoutMs: 0,
  });
  assert.equal(waitOffline.isError, undefined);
  assert.equal(waitOffline.structuredContent.matched, true);
  assert.equal(waitOffline.structuredContent.timedOut, false);
  assert.equal(waitOffline.structuredContent.entity, null);

  const activity = await callTool(server, 'get_activity', { limit: 1 });
  assert.equal(activity.isError, undefined);
  assert.equal(activity.structuredContent.ok, true);
  assert.equal(activity.structuredContent.count, 1);
  assert.equal(activity.structuredContent.logs.length, 1);

  const unknownDevice = await callTool(server, 'wifi_off', { device: 'missing-device' });
  assert.equal(unknownDevice.isError, true);
  assert.deepEqual(unknownDevice.structuredContent, { ok: false, error: 'No device matches "missing-device".' });

  const badTimeout = await callTool(server, 'wait_for_device', { timeoutMs: 200000 });
  assert.equal(badTimeout.isError, true);
  assert.deepEqual(badTimeout.structuredContent, {
    ok: false,
    error: 'timeoutMs must be a whole number from 0 to 120000.',
  });

  const badUntil = await callTool(server, 'wait_for_device', { until: 'someday' });
  assert.equal(badUntil.isError, true);
  assert.deepEqual(badUntil.structuredContent, {
    ok: false,
    error: 'until must be device-online or device-offline.',
  });

  const badLimit = await callTool(server, 'get_activity', { limit: 0 });
  assert.equal(badLimit.isError, true);
  assert.deepEqual(badLimit.structuredContent, {
    ok: false,
    error: 'limit must be a whole number from 1 to 120.',
  });
});

test('MCP reports an unreachable helper as a tool error and still initializes', async () => {
  const port = await resolveFreeTcpPort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, ADB_ANCHOR_URL: base };
  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_status', arguments: {} } },
  ], { env });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.responses.length, 2);
  assert.equal(res.responses[0].result.serverInfo.name, 'adb-anchor');
  const status = res.responses[1].result;
  assert.equal(status.isError, true);
  assert.deepEqual(status.structuredContent, {
    ok: false,
    error: `Could not reach ADB Anchor at ${base}. Is it running?`,
  });
});
