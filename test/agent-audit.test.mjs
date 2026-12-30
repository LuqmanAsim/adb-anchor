import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, runMcp, runCli, apiJson, DEVICE_ID } from './helpers.mjs';

function historyRows(server) {
  const file = path.join(server.dataDir, 'history.jsonl');
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('MCP tool calls are audited with client, redacted args and outcome', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const env = { ...server.env, ADB_ANCHOR_MCP_ALLOW: 'read,device,dangerous' };

  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'Claude Code', version: '2.0' }, capabilities: {} } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'input_text', arguments: { text: 'super-secret-text', device: DEVICE_ID } } },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'key_event', arguments: { key: 'NOT_A_KEY', device: DEVICE_ID } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_status', arguments: {} } },
  ], { env, timeoutMs: 25000 });
  assert.equal(res.code, 0, res.stderr);
  const byId = new Map(res.responses.map((r) => [r.id, r]));
  assert.equal(byId.get(2).result.structuredContent.ok, true);
  assert.equal(byId.get(3).result.isError, true);

  const rows = historyRows(server);
  const agentRows = rows.filter((r) => r.kind === 'agent');
  assert.ok(agentRows.length >= 3);
  const inputAudit = agentRows.find((r) => r.tool === 'input_text');
  assert.equal(inputAudit.client, 'Claude Code');
  assert.equal(inputAudit.ok, true);
  assert.equal(typeof inputAudit.ms, 'number');
  assert.ok(inputAudit.ms >= 0);
  assert.equal(inputAudit.args.text, '[redacted]');
  assert.equal(JSON.stringify(inputAudit).includes('super-secret-text'), false);
  assert.equal(fs.readFileSync(path.join(server.dataDir, 'history.jsonl'), 'utf8').includes('super-secret-text'), false);

  const failed = agentRows.find((r) => r.tool === 'key_event');
  assert.equal(failed.ok, false);
  assert.match(failed.error, /keyevent must be one of/);

  const statusAudit = agentRows.find((r) => r.tool === 'get_status');
  assert.equal(statusAudit.ok, true);
  assert.equal(statusAudit.client, 'Claude Code');

  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  const agentLogs = snap.body.logs.filter((l) => l.level === 'agent');
  assert.ok(agentLogs.some((l) => /Claude Code called input_text/.test(l.text)));
  assert.equal(JSON.stringify(snap.body.logs).includes('super-secret-text'), false);
  assert.ok(agentLogs.every((l) => !l.text.includes('super-secret-text')));

  const agentActivity = await apiJson(server.baseUrl, '/api/activity?agent=1&limit=2');
  assert.equal(agentActivity.status, 200);
  assert.equal(agentActivity.body.ok, true);
  assert.equal(agentActivity.body.agent, true);
  assert.equal(agentActivity.body.activity.length, 2);
  assert.ok(agentActivity.body.activity.every((r) => r.kind === 'agent'));

  const allActivity = await apiJson(server.baseUrl, '/api/activity?limit=5');
  assert.equal(allActivity.body.agent, false);
  assert.ok(Array.isArray(allActivity.body.activity));

  const badLimit = await apiJson(server.baseUrl, '/api/activity?limit=0');
  assert.equal(badLimit.status, 400);

  const cliJson = await runCli(['activity', '--agent', '--json'], { env: server.env });
  assert.equal(cliJson.code, 0, cliJson.stderr);
  const parsed = JSON.parse(cliJson.stdout);
  assert.equal(parsed.agent, true);
  assert.ok(parsed.activity.length >= 3);
  assert.ok(parsed.activity.every((r) => r.kind === 'agent'));

  const cliText = await runCli(['activity', '--agent', '--limit', '2'], { env: server.env });
  assert.equal(cliText.code, 0, cliText.stderr);
  assert.match(cliText.stdout, /agent Claude Code input_text \(ok, \d+ ms\)/);
  assert.equal(cliText.stdout.trim().split('\n').length, 2);
});

test('activity feed renders an agent tag in the browser UI', async () => {
  const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(appJs, /class="log-tag">agent/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.log-tag/);
  assert.match(css, /data-level="agent"/);
});
