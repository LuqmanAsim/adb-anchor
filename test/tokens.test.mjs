import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startTestServer,
  apiJson,
  postAction,
  runCli,
  runMcp,
  DEVICE_ID,
} from './helpers.mjs';

function rawPost(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('API token is generated, hashed at rest and enforced when requireToken is on', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const tokenFile = path.join(server.dataDir, 'api-token');
  const configFile = path.join(server.dataDir, 'config.json');

  await t.test('creates a mode-600 token file and stores only a salted hash', () => {
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    assert.ok(token.length >= 32);
    assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
    const configText = fs.readFileSync(configFile, 'utf8');
    const cfg = JSON.parse(configText);
    assert.equal(cfg.apiTokenHash.algorithm, 'sha256');
    assert.match(cfg.apiTokenHash.hash, /^[0-9a-f]{64}$/);
    assert.match(cfg.apiTokenHash.salt, /^[0-9a-f]+$/);
    assert.equal(configText.includes(token), false);
    assert.equal(cfg.apiTokenHash.hash.includes(token), false);
  });

  await t.test('requireToken rejects missing/wrong tokens but accepts the token and same-origin UI', async () => {
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    const enabled = await postAction(server, { type: 'settings-set', settings: { requireToken: true } });
    assert.equal(enabled.body.ok, true);
    assert.equal(enabled.body.settings.requireToken, true);

    const noToken = await postAction(server, { type: 'select', id: DEVICE_ID });
    assert.equal(noToken.status, 401);
    const wrong = await rawPost(`${server.baseUrl}/api/action`, { type: 'select', id: DEVICE_ID }, { Authorization: 'Bearer wrong-token' });
    assert.equal(wrong.status, 401);
    const good = await rawPost(`${server.baseUrl}/api/action`, { type: 'select', id: DEVICE_ID }, { Authorization: `Bearer ${token}` });
    assert.equal(good.status, 200);
    assert.equal((await good.json()).ok, true);

    // Browser UI sends a same-origin Origin header and needs no bearer token.
    const ui = await rawPost(`${server.baseUrl}/api/action`, { type: 'select', id: DEVICE_ID }, { Origin: server.baseUrl });
    assert.equal(ui.status, 200);
    assert.equal((await ui.json()).ok, true);

    // CLI reads the token file automatically.
    const cli = await runCli(['reconnect', DEVICE_ID, '--json'], { env: server.env });
    assert.equal(cli.code, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).ok, true);

    // MCP reads the token file automatically for /api/action calls too.
    const mcp = await runMcp([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'reconnect', arguments: { device: DEVICE_ID } } },
    ], { env: server.env });
    assert.equal(mcp.code, 0, mcp.stderr);
    assert.equal(mcp.responses[0].result.structuredContent.ok, true);

    // Read-only snapshot is still available to local clients.
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.status, 200);
  });
});

test('MCP dangerous tools refuse without opt-in and can be enabled by env or --allow', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const denied = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'quick_action', arguments: { action: 'reboot', device: DEVICE_ID } } },
  ], { env: server.env });
  assert.equal(denied.code, 0, denied.stderr);
  const deniedResult = denied.responses[0].result;
  assert.equal(deniedResult.isError, true);
  assert.match(deniedResult.structuredContent.error, /dangerous/);

  const allowedEnv = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'quick_action', arguments: { action: 'reboot', device: DEVICE_ID } } },
  ], { env: { ...server.env, ADB_ANCHOR_MCP_ALLOW: 'read,device,dangerous' } });
  assert.equal(allowedEnv.code, 0, allowedEnv.stderr);
  assert.equal(allowedEnv.responses[0].result.structuredContent.ok, true);

  const allowedFlag = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'quick_action', arguments: { action: 'reboot', device: DEVICE_ID } } },
  ], { env: server.env, args: ['--allow', 'read,device,dangerous'] });
  assert.equal(allowedFlag.code, 0, allowedFlag.stderr);
  assert.equal(allowedFlag.responses[0].result.structuredContent.ok, true);
});

test('phone link tokens are stored as hashes only and still authenticate', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  const code = snap.body.mobile.code;
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;

  const linkRes = await rawPost(`${mobileBase}/m/link`, { code, name: 'Test Phone' });
  assert.equal(linkRes.status, 200);
  const linked = await linkRes.json();
  assert.equal(linked.ok, true);
  assert.ok(linked.token.length >= 24);

  const configText = fs.readFileSync(path.join(server.dataDir, 'config.json'), 'utf8');
  assert.equal(configText.includes(linked.token), false);
  const cfg = JSON.parse(configText);
  const keys = Object.keys(cfg.mobileTokens);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.equal(cfg.mobileTokens[keys[0]].name, 'Test Phone');

  const state = await fetch(`${mobileBase}/m/state`, { headers: { Authorization: `Bearer ${linked.token}` } });
  assert.equal(state.status, 200);
  const stateJson = await state.json();
  assert.equal(stateJson.ok, true);

  const unlink = await rawPost(`${mobileBase}/m/action`, { type: 'unlink' }, { Authorization: `Bearer ${linked.token}` });
  assert.equal(unlink.status, 200);
  assert.equal((await unlink.json()).ok, true);
  const after = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(after.body.mobile.linked, 0);
});
